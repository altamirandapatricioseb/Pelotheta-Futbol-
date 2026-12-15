"""API-Football (api-sports.io v3): estadísticas por jugador y partido de 2022 a 2024.

El plan gratis (cuenta del dueño, clave `API_FOOTBALL_KEY`, sin tarjeta) da 100 consultas por día, 10 por
minuto, y solo las temporadas 2022–2024 (probado en la etapa 1). Se usa para las ligas que Bzzoiro no tiene.
Sus términos no dan licencia para publicar: el crudo va solo al dataset privado y al público van los perfiles
propios.

Una consulta lista los partidos de la liga y temporada (`/fixtures`) y otra trae los jugadores de cada
partido (`/fixtures/players`). Las respuestas quedan en la caché de `PoliteClient`
(`data/raw/cache/api_football/`), que el workflow guarda entre corridas: así una temporada de ~250 partidos
se completa en varios días sin pedir nada dos veces. Los errores no se guardan: se vuelven a pedir.
"""

from __future__ import annotations

import json
from typing import Any

from sources.http_client import DeadlineError, FetchResult, PoliteClient, RateLimitedFetchError

SOURCE = "api_football"
BASE_URL = "https://v3.football.api-sports.io"
SEASONS = range(2022, 2025)
DAILY_BUDGET = 95  # de 100 por día: margen para un reintento
# 10 consultas por minuto en el plan gratis (docs de API-Football, dic-2026): 6,5 s entre consultas dan ~9.
MIN_DELAY = 6.5
# Ligas sin Bzzoiro. Ids de API-Football. Paraguay (250 Apertura, 252 Clausura) confirmados en un ejemplo
# oficial de la API; Uruguay, Bolivia y Venezuela sin verificar: `fixtures` rechaza cualquier liga cuyo país
# o nombre no coincidan, así que un id equivocado corta en rojo en vez de publicar otra liga.
LEAGUES: dict[str, list[int]] = {
    "uru-primera": [268, 270],  # Apertura y Clausura
    "par-primera": [250, 252],  # Apertura y Clausura
    "bol-primera": [344],
    "ven-primera": [299],
}
COUNTRY = {
    "uru-primera": "Uruguay",
    "par-primera": "Paraguay",
    "bol-primera": "Bolivia",
    "ven-primera": "Venezuela",
}
FINISHED = {"FT", "AET", "PEN"}
# Claves de `errors` que la API usa para el tope por minuto y por día (con HTTP 200).
QUOTA_KEYS = {"rateLimit", "requests"}


class ApiFootballError(RuntimeError):
    """Error real (clave, plan, id de liga, formato): va al log en rojo."""


class ApiFootballQuotaError(RuntimeError):
    """Tope de consultas (día o minuto) o tope de tiempo de la corrida: se corta sin error."""


def _errores(body: bytes) -> Any:
    """Lo que la API manda en `errors` (con HTTP 200 también); None si la respuesta está limpia."""
    try:
        data = json.loads(body)
    except ValueError:
        return "respuesta que no es JSON"
    if not isinstance(data, dict):
        return "formato inesperado"
    return data.get("errors") or None


def _limpia(result: FetchResult) -> bool:
    return result.status == 200 and _errores(result.body) is None


def _get(client: PoliteClient, key: str, path: str, **params: Any) -> dict[str, Any]:
    try:
        result = client.get(
            BASE_URL + path,
            params={k: str(v) for k, v in params.items()},
            headers={"x-apisports-key": key},
            check_robots=False,  # API con clave: la decisión de la etapa 1 (sonda) fue no pedir robots.txt
            cache_if=_limpia,  # un error no queda en caché: mañana se vuelve a pedir
        )
    except (RateLimitedFetchError, DeadlineError) as exc:
        raise ApiFootballQuotaError(str(exc)) from exc
    errors = _errores(result.body)
    if result.status == 200 and errors is None:
        data: dict[str, Any] = json.loads(result.body)
        return data
    if isinstance(errors, dict) and QUOTA_KEYS & errors.keys():
        raise ApiFootballQuotaError(f"cuota de la API en {path}: {errors}")
    raise ApiFootballError(f"{path} respondió HTTP {result.status}: {errors or 'sin detalle'}")


def is_cached(client: PoliteClient, path: str, **params: Any) -> bool:
    from httpx import URL

    return client.is_cached(str(URL(BASE_URL + path, params={k: str(v) for k, v in params.items()})))


def fixtures(
    client: PoliteClient, key: str, league_id: int, season: int, country: str
) -> list[dict[str, Any]]:
    """Partidos terminados: id, fecha y clubes. Falla si la liga no es la Primera División del país."""
    data = _get(client, key, "/fixtures", league=league_id, season=season)
    out = []
    for f in data.get("response", []):
        league = f["league"]
        # Paraguay figura como «Primera Division» o «Division Profesional», según la época.
        if league.get("country") != country or not any(
            n in league.get("name", "") for n in ("Primera", "Profesional")
        ):
            raise ApiFootballError(
                f"el id {league_id} es «{league.get('name')}» de {league.get('country')}, "
                f"se esperaba la Primera División de {country}"
            )
        if f["fixture"]["status"]["short"] in FINISHED:
            out.append(
                {
                    "fixture_id": f["fixture"]["id"],
                    "match_date": f["fixture"]["date"][:10],
                    "league_name": league["name"],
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
    quedan en caché para mañana); y las consultas nuevas gastadas. Si se acaba la cuota o el tiempo a mitad
    de camino lanza `ApiFootballQuotaError`; lo bajado ya quedó en caché."""
    used = 0
    games: list[dict[str, Any]] = []
    for league_id in LEAGUES[uid]:
        if not is_cached(client, "/fixtures", league=league_id, season=season):
            if used >= budget:
                return None, used
            used += 1
        found = fixtures(client, key, league_id, season, COUNTRY[uid])
        if found:
            print(f"API-Football {league_id} {season}: «{found[0]['league_name']}», {len(found)} partidos.")
        # Con un solo torneo del año, media temporada se publicaría como entera.
        if (
            found
            and len(LEAGUES[uid]) == 1
            and any(n in found[0]["league_name"] for n in ("Apertura", "Clausura"))
        ):
            raise ApiFootballError(f"{uid}: «{found[0]['league_name']}» es medio año; falta el otro id")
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
