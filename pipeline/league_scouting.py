"""Estadísticas por jugador de toda una liga desde ScoutingStats (etapa 5j-3).

Para las ligas del sistema que Bzzoiro no cubre (Primera Nacional, Uruguay, Venezuela). El listado de
partidos de cada fecha lo carga una API que robots.txt bloquea, y desde nov-2026 las páginas de partidos
de cada club y el atajo `/match/<id>` piden un desafío de Cloudflare (no se evade). Se recorre lo que
sigue abierto: página de partidos de la liga → cada fecha → página canónica de cada partido (la de su
`rel=canonical`, en caché una vez terminado). Las filas usan los nombres de campo de Bzzoiro: sirven los
mismos perfiles. Licencia: crudo solo al dataset privado; los perfiles (cálculo propio) al público.
"""

from __future__ import annotations

import re
import unicodedata
import urllib.parse
from typing import Any

from sources import bzzoiro as bz
from sources import scoutingstats as ss
from sources.http_client import FetchError, PoliteClient, RetryableFetchError

# Ligas donde ScoutingStats es la única fuente de incidencias y contexto (Promiedos cubre las otras dos).
NO_OPEN_EVENTS = {"ven-primera"}
# Las últimas fechas se vuelven a pedir: pueden traer partidos que se jugaron después.
FRESH_ROUNDS = 2


def slug_of(url: str) -> str:
    """Primer tramo de la URL del partido («/primera-divisi%C3%B3n/…» → «primera-division»)."""
    first = urllib.parse.unquote(urllib.parse.urlparse(url).path).strip("/").split("/")[0]
    plain = unicodedata.normalize("NFKD", first).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def _matches(client: PoliteClient, league_path: str) -> list[tuple[int, str, str, bool]]:
    """Partidos de todas las fechas jugadas de la temporada, sin repetir."""
    first = client.get(ss.BASE_URL + league_path + "/matches", use_cache=False).text()
    rounds = ss.league_rounds(first)
    found = ss.round_matches(first)
    for i, round_id in enumerate(rounds):
        url = f"{ss.BASE_URL}{league_path}/matches?round_id={round_id}"
        try:
            page = client.get(url, use_cache=i < len(rounds) - FRESH_ROUNDS)
            listed = ss.round_matches(page.text())
            if page.from_cache and not all(done for *_, done in listed):
                listed = ss.round_matches(client.get(url, use_cache=False).text())
        except (FetchError, RetryableFetchError):
            continue
        found += listed
    return list({m[0]: m for m in found}.values())


def _extras(parsed: dict[str, Any], match_id: int, league_uid: str) -> dict[str, list[dict[str, Any]]]:
    """Tablas privadas de la misma página: estadísticas de equipo (claves de Boca y `_against`), momentum y,
    donde no hay Promiedos, contexto e incidencias."""
    home, away = parsed["home"], parsed["away"]
    local = bz.local_kickoff(parsed["kickoff"], league_uid)
    base = {"match_date": local.date().isoformat(), "home_team": home, "away_team": away, "source": ss.SOURCE}
    team = []
    for is_home, club, rival in ((True, home, away), (False, away, home)):
        for key, (h, a) in parsed["team_stats"].items():
            own, other = (h, a) if is_home else (a, h)
            team += [
                {"match_date": base["match_date"], "team": club, "opponent": rival, "home": is_home,
                 "stat_key": k, "value": v, "source": ss.SOURCE}
                for k, v in ((key, own), (f"{key}_against", other))
            ]  # fmt: skip
    out: dict[str, list[dict[str, Any]]] = {
        "league_team_match_adv": team,
        # Barra de 0 a 1 del lado que dominó → -100..100, positivo = domina el local.
        "league_match_momentum": [
            {**base, "minute": minute, "value": round(value * (100 if side == "home" else -100), 1)}
            for minute, side, value in parsed["momentum"]
        ],
    }
    if league_uid not in NO_OPEN_EVENTS:
        return out
    from sources.promiedos import player_key

    ht, formations = parsed.get("half_time"), parsed.get("formations")
    out["league_match_info"] = [
        {
            "ext_id": f"ss{match_id}",
            **{k: base[k] for k in ("match_date", "home_team", "away_team")},
            "kickoff": local.strftime("%H:%M"),
            "stadium": parsed.get("venue"),
            "capacity": None,
            "city": None,
            "referee": None,
            "home_coach": None,
            "away_coach": None,
            "home_formation": formations[0] if formations else None,
            "away_formation": formations[1] if formations else None,
            "ht_home_goals": ht[0] if ht else None,
            "ht_away_goals": ht[1] if ht else None,
            "extra_time": None,
            "pen_home": None,
            "pen_away": None,
            "temperature_c": None,
            "rain_mm": None,
            "source": ss.SOURCE,
        }
    ]
    out["league_match_event"] = [
        {
            "ext_id": f"ss{match_id}",
            **{k: base[k] for k in ("match_date", "home_team", "away_team")},
            "team": home if e["side"] == "h" else away,
            "minute": e["minute"],
            "added_minute": e["added_minute"],
            "period": 1 if e["minute"] <= 45 else 2 if e["minute"] <= 90 else 3 if e["minute"] <= 105 else 4,
            "kind": e["kind"],
            "player_name": e["player_name"],
            "player_key": player_key(e["player_name"]),
            "other_name": e["other_name"],
            "other_key": player_key(e["other_name"]) if e["other_name"] else None,
            "source": ss.SOURCE,
        }
        for e in parsed["events"]
    ]
    return out


def collect(
    client: PoliteClient,
    league_path: str,
    competition_slug: str,
    season_year: int,
    max_new: int | None = None,
    report: dict[str, int] | None = None,
    extras: dict[str, list[dict[str, Any]]] | None = None,
    league_uid: str = "",
) -> list[dict[str, Any]]:
    """Filas jugador × partido de la temporada. `max_new`: tope de páginas nuevas en esta corrida. Con
    `extras` suma ahí las tablas privadas de cada partido (cero pedidos más: es la misma página)."""
    new = pending = 0
    rows: list[dict[str, Any]] = []
    seen: set[int] = set()
    for match_id, home, away, done in _matches(client, league_path):
        if not done:
            continue
        url = ss.match_url(competition_slug, home, away, match_id)
        cached = client.is_cached(url)
        if (
            max_new is not None and new >= max_new and not cached
        ):  # el tope frena solo lo que no está en caché
            pending += 1
            continue
        new += 0 if cached else 1  # cuenta el intento: una página que falla también gasta tiempo
        try:
            result = client.get(url)
        except (FetchError, RetryableFetchError):
            continue
        if result.status != 200 or slug_of(result.url) != competition_slug:
            continue  # un 404 (nombre con otra grafía) o un desafío: no es una página de partido
        try:
            parsed = ss.parse_league_match(result.text())
        except (ValueError, KeyError, TypeError, AttributeError):
            continue  # una página rara se saltea; no corta la liga ni la corrida
        if parsed is None or parsed["kickoff"].year != season_year:
            continue
        seen.add(match_id)
        date = parsed["kickoff"].date().isoformat()
        rows += [
            {"event_id": match_id, "match_date": date, "season_year": season_year, **p}
            for p in parsed["players"]
        ]
        if extras is not None:
            for view, found in _extras(parsed, match_id, league_uid).items():
                extras.setdefault(view, []).extend(found)
    if report is not None:
        report.update({"partidos": len(seen), "pendientes": pending, "consultas_nuevas": new})
    return rows
