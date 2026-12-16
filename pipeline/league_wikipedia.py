"""Ligas que solo publica Wikipedia (etapa 5j-7): resultados, tabla calculada y situaciones.

Hoy Bolivia y Ecuador. La tabla es cálculo propio sobre los resultados y suma todas las fases del
torneo (3 puntos por victoria; desempate por puntos, victorias, diferencia y goles): si la liga
descuenta puntos por sanción, no se refleja.
De las mismas páginas salen la ficha de cada partido (`league_match_info`: estadio, hora, árbitro donde
lo publica, ciudad y capacidad del estadio del club, y el clima de Open-Meteo), los próximos partidos y
los goleadores y asistidores. Wikipedia es CC BY-SA: todo esto es público con la cita.
"""

from __future__ import annotations

import contextlib
import json
import re
import sys
from collections import Counter, defaultdict
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta, timezone
from difflib import SequenceMatcher
from typing import Any
from urllib.parse import quote

from pipeline import league_situations
from pipeline.models import LeagueResultRecord, StandingRecord
from sources import openmeteo as om
from sources import sportspress as sp
from sources import wikipedia_league as wl
from sources import wikipedia_matches as wm
from sources.http_client import FetchError, PoliteClient, RetryableFetchError
from sources.promiedos import stadium_words

# Liga del sistema → artículos de cada temporada en Wikipedia en español (fase, título). Perú tiene
# un artículo por torneo (6b); su tabla oficial sale de EN_TABLES y acá no se calcula.
LEAGUES: dict[str, list[tuple[str | None, str]]] = {
    "bra-serie-b": [(None, "Campeonato Brasileño de Fútbol Serie B {year}")],
    "bol-primera": [(None, "Primera División de Bolivia {year}")],
    "ecu-serie-a": [
        (None, "Serie A de Ecuador {year}")
    ],  # Bzzoiro tiene sus jugadores, pero no hay tabla abierta
    "per-liga-1": [
        ("Apertura", "Torneo Apertura {year} (Perú)"),
        ("Clausura", "Torneo Clausura {year} (Perú)"),
    ],
    # Segundas divisiones (y la tercera de Brasil): resultados y tabla calculada.
    "bra-serie-c": [(None, "Campeonato Brasileño de Fútbol Serie C {year}")],
    "chi-primera-b": [(None, "Primera B de Chile {year}")],
    "col-primera-b": [(None, "Primera B {year} (Colombia)")],
    "ecu-serie-b": [(None, "Serie B de Ecuador {year}")],
    "par-intermedia": [(None, "División Intermedia {year}")],
    "per-liga-2": [(None, "Liga2 {year} (Perú)")],
    "uru-segunda": [(None, "Campeonato Uruguayo de Segunda División {year}")],
    "ven-segunda": [(None, "Segunda División de Venezuela {year}")],
}
# Ligas sin tabla abierta en otra fuente: la tabla oficial del artículo en inglés (5j-12). Sus
# resultados por partido son de Bzzoiro o ScoutingStats y siguen privados.
EN_TABLES = {
    "per-liga-1": "{year} Liga 1 (Peru)",
    "ven-primera": "{year} Liga FUTVE",
    "bra-serie-b": "{year} Campeonato Brasileiro Série B",
}
ERRORS = (FetchError, RetryableFetchError, ValueError)
# Hora de cada país (ninguno cambia la hora en verano) y su código ISO para ubicar la ciudad.
UTC_OFFSETS = {"bol": -4, "ecu": -5, "per": -5, "ven": -4, "bra": -3, "col": -5, "par": -3, "uru": -3}
ISO = {"bol": "BO", "ecu": "EC", "per": "PE", "ven": "VE", "bra": "BR", "col": "CO", "par": "PY", "uru": "UY"}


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


# Clubes que cambiaron de nombre en medio de una temporada (o que un artículo nombra cortado).
RENAMED = {
    "River Ecuador": "Guayaquil City",
    "Montevideo City": "Montevideo City Torque",
    "UTC": "Univ. Técnica de Cajamarca",
}


def merge_typos(games: list[wl.WikiGame]) -> list[wl.WikiGame]:
    """Une las grafías de un mismo club que `canonical_names` no ve («Liverpol», «Wanderers» y «Montevideo
    Wanderers»): nombres parecidos que nunca se enfrentaron y que solo juntos llegan a los partidos que
    jugaron los demás."""
    names = {n: RENAMED.get(c, c) for n, c in canonical_names(games).items()}
    games = [replace(g, home_team=names[g.home_team], away_team=names[g.away_team]) for g in games]
    played = Counter(t for g in games for t in (g.home_team, g.away_team))
    met = {frozenset((g.home_team, g.away_team)) for g in games}
    full = max(played.values(), default=0)
    alias: dict[str, str] = {}
    for few in sorted(played, key=lambda t: played[t]):
        options = [
            (max(SequenceMatcher(None, _key(few), _key(t)).ratio(), 0.9 * _same_words(few, t)), t)
            for t in played
            if t != few
            and t not in alias
            and played[few] <= played[t] < full
            and played[few] + played[t] <= full
            and frozenset((few, t)) not in met
        ]
        if options and max(options)[0] >= 0.8:
            alias[few] = max(options)[1]
    return [
        replace(
            g, home_team=alias.get(g.home_team, g.home_team), away_team=alias.get(g.away_team, g.away_team)
        )
        for g in games
    ]


def _same_words(a: str, b: str) -> bool:
    """Las palabras propias de un nombre están todas en el otro («A.C.D. Lara» y «Deportivo Lara»)."""
    x, y = ({w for w in _key(n).split("-") if len(w) > 3 and w != "deportivo"} for n in (a, b))
    return bool(x and y) and (x <= y or y <= x)


def is_whole(games: list[wl.WikiGame], min_games: int) -> bool:
    """El torneo se leyó entero: todos los clubes jugaron casi lo mismo que los que más jugaron (las zonas
    de distinto tamaño dan 0,93). Los dos de una final, que juegan uno más, no cuentan como tope."""
    played = Counter(t for g in games for t in (g.home_team, g.away_team))
    if len(games) < min_games:
        return False
    if sum(played.values()) >= 0.93 * sorted(played.values())[-3] * len(played):
        return True
    # Una rueda y después siguieron algunos (Venezuela 2025): los eliminados jugaron contra todos.
    out = sum(n == len(played) - 1 for n in played.values())
    return min(played.values()) == len(played) - 1 and out >= len(played) / 3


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


def _club_of(venue: str | None, home: str, clubs: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    """El club de la tabla de equipos dueño del estadio donde se jugó (o el local si no dice dónde)."""
    want = stadium_words(venue)
    for club in clubs.values():
        have = stadium_words(club.get("stadium"))
        if want and have and (want <= have or have <= want):
            return club
    if want:
        return None  # se jugó en una cancha que la tabla no tiene: sin ciudad antes que una falsa
    words = set(_key(home).split("-"))
    found = [c for name, c in clubs.items() if words & set(_key(name).split("-"))]
    return found[0] if len(found) == 1 else None


def _kickoff_utc(day: date, hour: str | None, uid: str) -> datetime | None:
    if hour is None or uid[:3] not in UTC_OFFSETS:
        return None
    local = datetime.fromisoformat(f"{day.isoformat()}T{hour}").replace(
        tzinfo=timezone(timedelta(hours=UTC_OFFSETS[uid[:3]]))
    )
    return local.astimezone(UTC)


def match_info(
    g: wl.WikiGame,
    record: LeagueResultRecord,
    clubs: dict[str, dict[str, Any]],
    uid: str,
    weather: om.OpenMeteoClient | None,
) -> dict[str, Any]:
    """Ficha del partido con lo que publica la página; lo demás queda None (Wikipedia no da DT por
    partido, formaciones ni marcador al descanso)."""
    club = _club_of(g.venue, g.home_team, clubs)
    row: dict[str, Any] = {
        "ext_id": record.ext_id,
        "match_date": record.match_date.isoformat(),
        "home_team": record.home_team,
        "away_team": record.away_team,
        "kickoff": g.kickoff,
        "stadium": g.venue or (club or {}).get("stadium"),
        "capacity": (club or {}).get("capacity"),
        "city": (club or {}).get("city"),
        "referee": g.referee,
        **dict.fromkeys(("home_coach", "away_coach", "home_formation", "away_formation")),
        **dict.fromkeys(("ht_home_goals", "ht_away_goals", "extra_time", "pen_home", "pen_away")),
        "temperature_c": None,
        "rain_mm": None,
        "source": record.source,
    }
    when = _kickoff_utc(g.match_date, g.kickoff, uid)
    if weather is not None and when is not None and row["city"]:
        # Sin tiempo o sin red el cliente solo sirve la caché: la ficha sale sin clima.
        with contextlib.suppress(om.OpenMeteoError):
            place = weather.place(row["city"], ISO.get(uid[:3]))
            values = weather.weather(*place, when) if place else {}
            row["temperature_c"] = values.get("temperature_c")
            row["rain_mm"] = values.get("precipitation_mm")
    return row


def fixture_rows(
    fixtures: list[wl.WikiFixture], names: dict[str, str], uid: str, season_year: int, source: str
) -> list[dict[str, Any]]:
    """Próximos partidos con la forma de los de Promiedos (`league_fixture`)."""
    offset = UTC_OFFSETS.get(uid[:3], -3)
    sign = "-" if offset < 0 else "+"
    return [
        {
            "source": source,
            "ext_id": f"{source[:2]}-{uid}-{season_year}-{f.round}-{_key(f.home_team)}-{_key(f.away_team)}",
            "kickoff_at": f"{f.match_date.isoformat()}T{f.kickoff or '00:00'}:00{sign}{abs(offset):02d}:00",
            "match_date": f.match_date.isoformat(),
            "stage": f"Fecha {f.round}" if f.round else None,
            "home_team": names.get(f.home_team, f.home_team),
            "away_team": names.get(f.away_team, f.away_team),
        }
        for f in fixtures
    ]


def leader_rows(
    leaders: list[tuple[str, int, str, str, int]], names: dict[str, str], season_year: int
) -> list[dict[str, Any]]:
    return [
        {
            "source": wl.SOURCE,
            "season": season_year,
            "stat": stat,
            "rank": rank,
            "player_name": player,
            "team_name": names.get(team, team),
            "value": float(value),
        }
        for stat, rank, player, team, value in leaders
    ]


def tables(
    games: list[wl.WikiGame],
    league_uid: str,
    season_year: int,
    phases: list[str | None] | None = None,
    source: str = wl.SOURCE,
    clubs: dict[str, dict[str, Any]] | None = None,
    weather: om.OpenMeteoClient | None = None,
) -> dict[str, list[dict[str, Any]]]:
    """`phases`: el torneo de cada partido (Apertura, Clausura), alineado con `games`. `clubs`: ciudad,
    estadio y capacidad de cada club (tabla de equipos participantes) para la ficha y el clima."""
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
            referee=g.referee,
        )
        for g, ph in zip(games, tags, strict=True)
    ]
    # Dos etapas con las mismas fechas (Ecuador): el mismo cruce se repite y lo distingue el día.
    repeated = {k for k, n in Counter(r.ext_id for r in records).items() if n > 1}
    records = [
        r.model_copy(update={"ext_id": f"{r.ext_id}-{r.match_date}"}) if r.ext_id in repeated else r
        for r in records
    ]
    official = league_uid in EN_TABLES  # con tabla oficial no se calcula otra
    return {
        "league_result": [r.model_dump(mode="json") for r in records],
        "league_standing": []
        if official
        else [r.model_dump(mode="json") for r in standings(records, season_year, "Tabla acumulada")],
        "league_situation": league_situations.situations(records, season_year, minutes_known=False),
        "league_match_info": [
            match_info(g, r, clubs or {}, league_uid, weather) for g, r in zip(games, records, strict=True)
        ],
    }


def collect(
    client: PoliteClient,
    league_uid: str,
    season_year: int,
    weather: om.OpenMeteoClient | None = None,
    today: date | None = None,
    titles: list[tuple[str | None, str]] | None = None,
    min_games: int = 0,
) -> dict[str, list[dict[str, Any]]]:
    """`titles` reemplaza a los artículos de `LEAGUES` (temporadas pasadas con otro nombre). Con
    `min_games` es todo o nada: si un artículo no existe o se leyó a medias, la temporada queda vacía
    (medio año no se publica como entero)."""
    games: list[wl.WikiGame] = []
    phases: list[str | None] = []
    fixtures: list[wl.WikiFixture] = []
    clubs: dict[str, dict[str, Any]] = {}
    leaders: list[tuple[str, int, str, str, int]] = []
    for phase, title in titles or LEAGUES[league_uid]:
        path = title.format(year=season_year).replace(" ", "_")
        text = client.get(f"{wl.BASE_URL}/wiki/{quote(path)}?action=raw", use_cache=False).text()
        if target := wm.redirect_target(text):  # `action=raw` no sigue la redirección
            url = f"{wl.BASE_URL}/wiki/{quote(target.replace(' ', '_'))}?action=raw"
            text = client.get(url, use_cache=False).text()
        if min_games:
            after = max((g.match_date for g in games), default=date(season_year, 1, 1))
            found = merge_typos(wl.parse_games(text, season_year, after))
            if not is_whole(found, min_games):
                print(f"Aviso: «{path}» está incompleto ({len(found)} partidos); no se usa.", file=sys.stderr)
                return {}
        else:
            found = wl.parse_games(text, season_year)
        games += found
        phases += [phase] * len(found)
        fixtures += wl.parse_fixtures(text, season_year, today or date.today())
        clubs = {**clubs, **wl.parse_clubs(text)}
        # Con un artículo por torneo (Perú) vale el último que publica goleadores: el torneo en curso.
        leaders = wl.parse_leaders(text) or leaders
    # Con la temporada en curso recién se sabe quién no se enfrentó cuando ya hay bastantes partidos.
    if min_games or len(games) >= 100:
        games = merge_typos(games)  # «Melgar» en un torneo y «FBC Melgar» en el otro
    out = tables(games, league_uid, season_year, phases, clubs=clubs, weather=weather)
    names = canonical_names(games)
    out["league_fixture"] = fixture_rows(fixtures, names, league_uid, season_year, wl.SOURCE)
    out["league_leader"] = leader_rows(leaders, names, season_year)
    return out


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


def sportspress_pages(client: PoliteClient, base: str, path: str, **params: Any) -> list[dict[str, Any]]:
    """Todas las páginas de un listado de la API REST de SportsPress (de a 100)."""
    out: list[dict[str, Any]] = []
    for page in range(1, 50):
        query = {"per_page": 100, "page": page, **params}
        chunk = json.loads(
            client.get(f"{base}/{path}", params={k: str(v) for k, v in query.items()}, use_cache=False).text()
        )
        if not isinstance(chunk, list):  # el JSON de error de WordPress: un dict, no una lista
            if page > 1 and isinstance(chunk, dict) and chunk.get("code") == "rest_post_invalid_page_number":
                break  # pedimos una página de más porque el total es múltiplo de 100
            raise ValueError(f"SportsPress {path}: {str(chunk)[:80]}")
        out += chunk
        if len(chunk) < 100:
            break
    return out


def collect_sportspress(
    client: PoliteClient, league_uid: str, season_year: int, weather: om.OpenMeteoClient | None = None
) -> dict[str, list[dict[str, Any]]]:
    base = SPORTSPRESS[league_uid]

    def pages(path: str, **params: Any) -> list[dict[str, Any]]:
        return sportspress_pages(client, base, path, **params)

    season = next((s["id"] for s in pages("seasons") if s.get("name") == str(season_year)), None)
    if season is None:
        raise ValueError(f"SportsPress sin la temporada {season_year}")
    leagues = sp.phase_leagues(pages("leagues"), season_year)
    teams = {int(t["id"]): wl.clean(t["title"]["rendered"]) for t in pages("teams")}
    venues = {int(v["id"]): wl.clean(str(v.get("name") or "")) for v in pages("venues")}
    found = sp.parse_events(pages("events", seasons=season), teams, leagues, venues)
    # Ciudad y estadio de cada club: el artículo en inglés de la temporada, ya bajado para la tabla oficial.
    clubs: dict[str, dict[str, Any]] = {}
    if league_uid in EN_TABLES:
        title = EN_TABLES[league_uid].format(year=season_year).replace(" ", "_")
        with contextlib.suppress(*ERRORS):
            clubs = wl.parse_clubs(client.get(f"{wl.EN_BASE_URL}/wiki/{quote(title)}?action=raw").text())
    return tables(
        [g for _, g in found],
        league_uid,
        season_year,
        [ph for ph, _ in found],
        source=sp.SOURCE,
        clubs=clubs,
        weather=weather,
    )
