"""Promiedos para cualquier liga que publique (etapa 5j-4): resultados con minutos de gol, tablas,
líderes, próximos partidos, situaciones y estadísticas de equipo por partido (5k-1) de cada club.

Mismo recorrido que la Liga Profesional en `pipeline.run.crawl`: página de la liga (tabla, ids y
nombres) → página de cada equipo (sus últimos partidos y los próximos) → página de cada partido, y el
«historial» de cada partido suma los anteriores entre los mismos equipos hasta completar la temporada.
Promiedos permite compartir sus datos citando la fuente: todo esto es público.
"""

from __future__ import annotations

from collections import deque
from typing import Any

from pipeline import league_situations
from pipeline.league_team_match import team_match_rows
from sources import promiedos as pd
from sources.http_client import FetchError, PoliteClient, RetryableFetchError

# Ligas del sistema que publica Promiedos (la Liga Profesional sale de la corrida diaria por Supabase).
# En orden de prioridad: el exportador las recorre así y, si se acaba el tiempo, quedan afuera las últimas.
LEAGUES = {
    # La Liga Profesional ya trae resultados y tablas desde Supabase: de acá salen `league_team_match` y
    # `league_player_line` (de los 30 clubes; la base los guarda solo de Boca) y los minutos de gol de sus
    # resultados (export_parquet.merge_results).
    "arg-liga-profesional-argentina": ("/league/liga-profesional/hc", "hc"),
    "bra-serie-a": ("/league/brasileirao-serie-a/bbd", "bbd"),
    # Copas continentales (5k-5): los clubes salen de las tablas de grupos.
    "csa-copa-libertadores": ("/league/libertadores/bac", "bac"),
    "uru-primera": ("/league/uruguayan-championship/gbh", "gbh"),
    "chi-primera": ("/league/campeonato-nacional/bdf", "bdf"),
    "col-primera-a": ("/league/liga-betplay/gca", "gca"),
    "par-primera": ("/league/copa-de-primera/gcb", "gcb"),
    "csa-copa-sudamericana": ("/league/conmebol-sudamericana/dij", "dij"),
    "arg-primera-nacional": ("/league/primera-nacional/ebj", "ebj"),
    "arg-primera-b": ("/league/primera-b-metropolitana/fahh", "fahh"),
    "arg-federal-a": ("/league/federal-a/fahi", "fahi"),
    # Copas nacionales por eliminación (sin tabla de grupos): los clubes salen de las ligas del país.
    "arg-copa-argentina": ("/league/copa-argentina/gea", "gea"),
    "bra-copa-do-brasil": ("/league/copa-do-brasil/bbf", "bbf"),
}
FEEDERS = {
    "arg-copa-argentina": [
        "arg-liga-profesional-argentina",
        "arg-primera-nacional",
        "arg-primera-b",
        "arg-federal-a",
    ],
    "bra-copa-do-brasil": ["bra-serie-a"],
}
# De las copas no van situaciones ni líderes: en la ficha se mezclarían con los de la liga.
CUPS = {"csa-copa-libertadores", "csa-copa-sudamericana", *FEEDERS}
CUP_SKIP = {"league_situation", "league_leader"}
ERRORS = (FetchError, RetryableFetchError, ValueError, KeyError)


def _teams(league: dict[str, Any]) -> list[dict[str, Any]]:
    teams = []
    for group in league.get("tables_groups") or []:
        for table in group.get("tables") or []:
            for row in table.get("table", {}).get("rows", []) or table.get("rows", []) or []:
                obj = (row.get("entity") or {}).get("object") or {}
                if obj.get("id"):
                    teams.append(obj)
    return teams


def collect(
    client: PoliteClient,
    path: str,
    league_id: str,
    season_year: int,
    max_new: int | None = None,
    report: dict[str, int] | None = None,
    feeders: tuple[str, ...] = (),  # páginas de las ligas que alimentan una copa por eliminación
    fresh: set[str] | None = None,  # páginas de equipo ya bajadas en esta corrida: no se piden otra vez
) -> dict[str, list[dict[str, Any]]]:
    """Tablas de la liga para la temporada. `max_new`: tope de páginas de partido nuevas por corrida."""
    league = pd.next_data(client.get(pd.BASE_URL + path, use_cache=False).text())["data"]
    teams = _teams(league)
    knockout = not teams and bool(feeders)
    for feeder in feeders if knockout else ():
        teams += _teams(pd.next_data(client.get(pd.BASE_URL + feeder).text())["data"])
    names = {t["id"]: t["name"] for t in teams if t.get("name")}
    ids = set(names)
    refs: dict[str, pd.GameRef] = {}
    fixtures: dict[str, dict[str, Any]] = {}
    for t in {t["id"]: t for t in teams if t.get("url_name")}.values():
        try:
            url = f"{pd.BASE_URL}/team/{t['url_name']}/{t['id']}"
            data = pd.next_data(client.get(url, use_cache=fresh is not None and url in fresh).text())["data"]
            if fresh is not None:
                fresh.add(url)
        except ERRORS:
            continue
        refs.update(
            {r.game_id: r for r in pd.league_game_refs(data, season_year, ids, require_both=not knockout)}
        )
        fixtures.update({g["ext_id"]: g for g in pd.upcoming_league_games(data, names)})
    queue, seen, games = deque(refs.values()), set(), []
    team_stats: dict[str, dict[str, dict[str, float]]] = {}
    lines: list[dict[str, Any]] = []
    new = pending = 0
    while queue:
        ref = queue.popleft()
        if ref.game_id in seen:
            continue
        seen.add(ref.game_id)
        url = pd.BASE_URL + ref.path
        cached = client.is_cached(url)
        if max_new is not None and new >= max_new and not cached:
            pending += 1
            continue
        new += 0 if cached else 1  # cuenta el intento: una página que falla también gasta tiempo
        try:
            raw = pd.next_data(client.get(url).text())["initialData"]["game"]
            more = pd.league_head_to_head_refs(raw, season_year, league_id)
            game = pd.parse_league_game(raw, season_year, names, league_id)
            stats = pd.parse_team_stats(raw) if game is not None else {}
            players = pd.parse_player_lines(raw) if game is not None else []
        except (*ERRORS, TypeError, AttributeError, IndexError):
            continue  # una página rara se saltea; no corta la liga
        queue.extend(more)
        if game is not None:
            games.append(game)
            team_stats[game.ext_id] = {names[t]: v for t, v in stats.items() if t in names}
            pair = {game.home_team: game.away_team, game.away_team: game.home_team}
            for line in players:
                team = names.get(line.pop("team_id"))
                if team in pair:
                    base = {
                        "source": pd.SOURCE,
                        "ext_id": game.ext_id,
                        "match_date": game.match_date.isoformat(),
                    }
                    lines.append({**base, "team_name": team, "opponent": pair[team], **line})
    if report is not None:
        report.update({"partidos": len(games), "pendientes": pending, "consultas_nuevas": new})
    return {
        "league_result": [g.model_dump(mode="json") for g in games],
        "league_standing": [r.model_dump(mode="json") for r in pd.parse_standings(league, season_year)],
        "league_leader": [
            r.model_dump(mode="json") for r in pd.parse_league_leaders(league, season_year, names)
        ],
        "league_fixture": sorted(fixtures.values(), key=lambda g: g["kickoff_at"]),
        "league_situation": league_situations.situations(games, season_year),
        "league_team_match": team_match_rows(games, team_stats),
        "league_player_line": lines,
    }
