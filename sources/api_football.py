"""API-Football (api-sports.io v3): estadísticas por jugador y partido de 2022 a 2024.

El plan gratis (cuenta del dueño, clave `API_FOOTBALL_KEY`, sin tarjeta) da 100 consultas por día y solo
las temporadas 2022–2024 (probado en la etapa 1). Se usa para las ligas que Bzzoiro no tiene. Sus términos
no dan licencia para publicar: el crudo va solo al dataset privado y al público van los perfiles propios.

Una consulta lista los partidos de la liga y temporada (`/fixtures`) y otra trae los jugadores de cada
partido (`/fixtures/players`). Las respuestas quedan en la caché de `PoliteClient`
(`data/raw/cache/api_football/`), que el workflow guarda entre corridas: así una temporada de ~250 partidos
se completa en varios días sin pedir nada dos veces.
"""

from __future__ import annotations

import json
from typing import Any

from sources.http_client import PoliteClient

SOURCE = "api_football"
BASE_URL = "https://v3.football.api-sports.io"
SEASONS = range(2022, 2025)
DAILY_BUDGET = 95  # de 100 por día: margen para un reintento
# Ligas sin Bzzoiro. Ids de API-Football (shortcut: sin verificar con la clave; la primera corrida
# imprime el nombre que devuelve la API para cada id; si no coincide, se corrige acá).
LEAGUES: dict[str, list[int]] = {
    "uru-primera": [268],
    "par-primera": [250, 252],  # Apertura y Clausura
    "bol-primera": [344],
    "ven-primera": [299],
}
FINISHED = {"FT", "AET", "PEN"}


class ApiFootballError(RuntimeError):
    pass


def _get(client: PoliteClient, key: str, path: str, **params: Any) -> dict[str, Any]:
    result = client.get(
        BASE_URL + path,
        params={k: str(v) for k, v in params.items()},
        headers={"x-apisports-key": key},
        check_robots=False,  # API con clave: la decisión de la etapa 1 (sonda) fue no pedir robots.txt
    )
    data: dict[str, Any] = json.loads(result.text())
    if data.get("errors"):  # los errores llegan con HTTP 200 (plan, cuota, clave)
        raise ApiFootballError(str(data["errors"]))
    return data


def is_cached(client: PoliteClient, path: str, **params: Any) -> bool:
    from httpx import URL

    return client.is_cached(str(URL(BASE_URL + path, params={k: str(v) for k, v in params.items()})))


def fixtures(client: PoliteClient, key: str, league_id: int, season: int) -> list[dict[str, Any]]:
    """Partidos terminados: id, fecha y clubes."""
    data = _get(client, key, "/fixtures", league=league_id, season=season)
    out = []
    for f in data.get("response", []):
        if f["fixture"]["status"]["short"] in FINISHED:
            out.append(
                {
                    "fixture_id": f["fixture"]["id"],
                    "match_date": f["fixture"]["date"][:10],
                    "league_name": f["league"]["name"],
                }
            )
    return out


def _num(value: Any) -> float | None:
    if value in (None, ""):
        return None
    try:
        return float(str(value).rstrip("%"))
    except ValueError:
        return None


def player_rows(data: dict[str, Any], fixture: dict[str, Any]) -> list[dict[str, Any]]:
    """Filas jugador × partido con los nombres de campo de Bzzoiro que usa `league_players.profiles`."""
    rows = []
    for team in data.get("response", []):
        for p in team.get("players", []):
            s = (p.get("statistics") or [{}])[0]
            games, goals, shots = s.get("games", {}), s.get("goals", {}), s.get("shots", {})
            passes, tackles, duels = s.get("passes", {}), s.get("tackles", {}), s.get("duels", {})
            dribbles, fouls, cards = s.get("dribbles", {}), s.get("fouls", {}), s.get("cards", {})
            minutes = _num(games.get("minutes"))
            if not minutes:
                continue  # no entró
            duel_total, duel_won = _num(duels.get("total")), _num(duels.get("won"))
            rows.append(
                {
                    "source": SOURCE,
                    "player_id": f"af-{p['player']['id']}",
                    "player_name": p["player"]["name"],
                    "team_name": team["team"]["name"],
                    "event_id": f"af-{fixture['fixture_id']}",
                    "match_date": fixture["match_date"],
                    "position": games.get("position"),
                    "minutes_played": minutes,
                    "rating": _num(games.get("rating")),
                    "goals": _num(goals.get("total")) or 0.0,
                    "goal_assist": _num(goals.get("assists")) or 0.0,
                    "goals_conceded": _num(goals.get("conceded")),
                    "saves": _num(goals.get("saves")),
                    "total_shots": _num(shots.get("total")),
                    "shots_on_target": _num(shots.get("on")),
                    "total_pass": _num(passes.get("total")),
                    "key_pass": _num(passes.get("key")),
                    "accurate_pass": _num(passes.get("accuracy")),  # en /fixtures/players es una cantidad
                    "won_tackle": _num(tackles.get("total")),
                    "blocked_scoring_attempt": _num(tackles.get("blocks")),
                    "interception": _num(tackles.get("interceptions")),
                    "duel_won": duel_won,
                    "duel_lost": duel_total - duel_won
                    if duel_total is not None and duel_won is not None
                    else None,
                    "won_contest": _num(dribbles.get("success")),
                    "fouls": _num(fouls.get("committed")),
                    "was_fouled": _num(fouls.get("drawn")),
                    "yellow_card": _num(cards.get("yellow")),
                    "red_card": _num(cards.get("red")),
                }
            )
    return rows


def season_rows(
    client: PoliteClient, key: str, uid: str, season: int, budget: int
) -> tuple[list[dict[str, Any]] | None, int]:
    """Filas de toda la liga y temporada, o None si faltan partidos (los que entran en `budget` se piden y
    quedan en caché para mañana); y las consultas nuevas gastadas."""
    used = 0
    games: list[dict[str, Any]] = []
    for league_id in LEAGUES[uid]:
        if not is_cached(client, "/fixtures", league=league_id, season=season):
            if used >= budget:
                return None, used
            used += 1
        found = fixtures(client, key, league_id, season)
        if found:
            print(f"API-Football {league_id} {season}: «{found[0]['league_name']}», {len(found)} partidos.")
        games += found
    rows: list[dict[str, Any]] = []
    complete = True
    for f in games:
        if not is_cached(client, "/fixtures/players", fixture=f["fixture_id"]):
            if used >= budget:
                complete = False
                continue
            used += 1
        rows += player_rows(_get(client, key, "/fixtures/players", fixture=f["fixture_id"]), f)
    return (rows if complete and games else None), used
