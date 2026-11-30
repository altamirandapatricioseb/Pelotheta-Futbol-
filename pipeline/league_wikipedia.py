"""Ligas que solo publica Wikipedia (etapa 5j-7): resultados, tabla calculada y situaciones.

Hoy Bolivia y Ecuador. La tabla es cálculo propio sobre los resultados y suma todas las fases del
torneo (3 puntos por victoria; desempate por puntos, victorias, diferencia y goles): si la liga
descuenta puntos por sanción, no se refleja.
Wikipedia es CC BY-SA: todo esto es público con la cita.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from typing import Any
from urllib.parse import quote

from pipeline import league_situations
from pipeline.models import LeagueResultRecord, StandingRecord
from sources import sportspress as sp
from sources import wikipedia_league as wl
from sources.http_client import FetchError, PoliteClient, RetryableFetchError

# Liga del sistema → artículos de cada temporada en Wikipedia en español (fase, título). Perú tiene
# un artículo por torneo (6b); su tabla oficial sale de EN_TABLES y acá no se calcula.
LEAGUES: dict[str, list[tuple[str | None, str]]] = {
    "bol-primera": [(None, "Primera División de Bolivia {year}")],
    "ecu-serie-a": [
        (None, "Serie A de Ecuador {year}")
    ],  # Bzzoiro tiene sus jugadores, pero no hay tabla abierta
    "per-liga-1": [
        ("Apertura", "Torneo Apertura {year} (Perú)"),
        ("Clausura", "Torneo Clausura {year} (Perú)"),
    ],
}
# Ligas sin tabla abierta en otra fuente: la tabla oficial del artículo en inglés (5j-12). Sus
# resultados por partido son de Bzzoiro o ScoutingStats y siguen privados.
EN_TABLES = {
    "per-liga-1": "{year} Liga 1 (Peru)",
    "ven-primera": "{year} Liga FUTVE",
    "bra-serie-b": "{year} Campeonato Brasileiro Série B",
}
ERRORS = (FetchError, RetryableFetchError, ValueError)


def _key(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", wl._norm(name)).strip("-")


def canonical_names(games: list[wl.WikiGame]) -> dict[str, str]:
    """Grafía más usada de cada club («Bolivar» y «Bolívar» son el mismo)."""
    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for g in games:
        for name in (g.home_team, g.away_team):
            counts[_key(name)][name] += 1
    # «Juan Pablo II» y «Juan Pablo II College»: si un nombre es el comienzo de otro y nunca se
    # enfrentaron, son el mismo club (dos clubes de una liga siempre juegan entre sí).
    met = {frozenset((_key(g.home_team), _key(g.away_team))) for g in games}
    for short in sorted(counts, key=len):
        longer = [
            k for k in counts if k != short and k.startswith(short + "-") and frozenset((short, k)) not in met
        ]
        if len(longer) == 1 and short in counts:
            counts[longer[0]].update(counts.pop(short))
    return {name: c.most_common(1)[0][0] for c in counts.values() for name in c}


def standings(games: list[LeagueResultRecord], season_year: int, table_name: str) -> list[StandingRecord]:
    rows: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0, 0, 0])  # G, E, P, GF, GC
    for g in games:
        for team, gf, ga in (
            (g.home_team, g.home_goals, g.away_goals),
            (g.away_team, g.away_goals, g.home_goals),
        ):
            r = rows[team]
            r[0 if gf > ga else 1 if gf == ga else 2] += 1
            r[3], r[4] = r[3] + gf, r[4] + ga
    order = sorted(
        rows.items(), key=lambda kv: (-(3 * kv[1][0] + kv[1][1]), -kv[1][0], kv[1][4] - kv[1][3], -kv[1][3])
    )
    return [
        StandingRecord(
            source=wl.SOURCE,
            season=season_year,
            table_name=table_name,
            rank=rank,
            team_name=team,
            played=w + d + lo,
            won=w,
            drawn=d,
            lost=lo,
            goals_for=gf,
            goals_against=ga,
            points=3 * w + d,
        )
        for rank, (team, (w, d, lo, gf, ga)) in enumerate(order, start=1)
    ]


def tables(
    games: list[wl.WikiGame],
    league_uid: str,
    season_year: int,
    phases: list[str | None] | None = None,
    source: str = wl.SOURCE,
) -> dict[str, list[dict[str, Any]]]:
    """`phases`: el torneo de cada partido (Apertura, Clausura), alineado con `games`."""
    names = canonical_names(games)
    tags = phases or [None] * len(games)
    records = [
        LeagueResultRecord(
            source=source,
            ext_id=f"{source[:2]}-{league_uid}-{season_year}-{(ph or '').lower()}{g.round}-"
            f"{_key(g.home_team)}-{_key(g.away_team)}",
            season=season_year,
            stage=" · ".join(x for x in (ph, f"Fecha {g.round}" if g.round else None) if x) or None,
            match_date=g.match_date,
            home_team=names[g.home_team],
            away_team=names[g.away_team],
            home_goals=g.home_goals,
            away_goals=g.away_goals,
        )
        for g, ph in zip(games, tags, strict=True)
    ]
    official = league_uid in EN_TABLES  # con tabla oficial no se calcula otra
    return {
        "league_result": [r.model_dump(mode="json") for r in records],
        "league_standing": []
        if official
        else [r.model_dump(mode="json") for r in standings(records, season_year, "Tabla acumulada")],
        "league_situation": league_situations.situations(records, season_year, minutes_known=False),
    }


def collect(client: PoliteClient, league_uid: str, season_year: int) -> dict[str, list[dict[str, Any]]]:
    games: list[wl.WikiGame] = []
    phases: list[str | None] = []
    for phase, title in LEAGUES[league_uid]:
        path = title.format(year=season_year).replace(" ", "_")
        found = wl.parse_games(
            client.get(f"{wl.BASE_URL}/wiki/{quote(path)}?action=raw", use_cache=False).text(), season_year
        )
        games += found
        phases += [phase] * len(found)
    return tables(games, league_uid, season_year, phases)


def collect_tables(
    client: PoliteClient, league_uid: str, season_year: int
) -> dict[str, list[dict[str, Any]]]:
    title = EN_TABLES[league_uid].format(year=season_year).replace(" ", "_")
    text = client.get(f"{wl.EN_BASE_URL}/wiki/{quote(title)}?action=raw", use_cache=False).text()
    rows = [
        StandingRecord(
            source=wl.SOURCE,
            season=season_year,
            table_name=r.table_name,
            rank=r.rank,
            team_name=r.team_name,
            played=r.won + r.drawn + r.lost,
            won=r.won,
            drawn=r.drawn,
            lost=r.lost,
            goals_for=r.goals_for,
            goals_against=r.goals_against,
            points=r.points,
        )
        for r in wl.parse_sports_tables(text)
    ]
    return {"league_standing": [r.model_dump(mode="json") for r in rows]}


# Ligas con resultados en un sitio SportsPress (6c): Venezuela, desde comunidadfutve.com.
SPORTSPRESS = {"ven-primera": sp.BASE_URL}


def collect_sportspress(
    client: PoliteClient, league_uid: str, season_year: int
) -> dict[str, list[dict[str, Any]]]:
    base = SPORTSPRESS[league_uid]

    def pages(path: str, **params: Any) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for page in range(1, 50):
            query = {"per_page": 100, "page": page, **params}
            chunk = json.loads(
                client.get(
                    f"{base}/{path}", params={k: str(v) for k, v in query.items()}, use_cache=False
                ).text()
            )
            if not isinstance(chunk, list):  # el JSON de error de WordPress: un dict, no una lista
                if (
                    page > 1
                    and isinstance(chunk, dict)
                    and chunk.get("code") == "rest_post_invalid_page_number"
                ):
                    break  # pedimos una página de más porque el total es múltiplo de 100
                raise ValueError(f"SportsPress {path}: {str(chunk)[:80]}")
            out += chunk
            if len(chunk) < 100:
                break
        return out

    season = next((s["id"] for s in pages("seasons") if s.get("name") == str(season_year)), None)
    if season is None:
        raise ValueError(f"SportsPress sin la temporada {season_year}")
    leagues = sp.phase_leagues(pages("leagues"), season_year)
    teams = {int(t["id"]): wl.clean(t["title"]["rendered"]) for t in pages("teams")}
    found = sp.parse_events(pages("events", seasons=season), teams, leagues)
    return tables([g for _, g in found], league_uid, season_year, [ph for ph, _ in found], source=sp.SOURCE)
