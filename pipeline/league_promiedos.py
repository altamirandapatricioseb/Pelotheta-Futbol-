"""Promiedos para cualquier liga que publique (etapa 5j-4): resultados con minutos de gol, tablas,
líderes, próximos partidos, situaciones y estadísticas de equipo por partido (5k-1) de cada club.
Desde la ronda de paridad con Boca (dic-2026) también la ficha de cada partido (`league_match_info`,
con el clima de Open-Meteo), sus incidencias (`league_match_event`), las bajas (`league_match_absence`)
y el plantel de cada club (`league_squad`), todo de las mismas páginas: sin pedidos nuevos a Promiedos.

Mismo recorrido que la Liga Profesional en `pipeline.run.crawl`: página de la liga (tabla, ids y
nombres) → página de cada equipo (sus últimos partidos y los próximos) → página de cada partido, y el
«historial» de cada partido suma los anteriores entre los mismos equipos hasta completar la temporada.
Promiedos permite compartir sus datos citando la fuente: todo esto es público.
"""

from __future__ import annotations

import contextlib
import functools
import json
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from pipeline import league_situations
from pipeline.league_team_match import team_match_rows
from sources import openmeteo as om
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
# De las copas no van situaciones, líderes ni planteles: en la ficha se mezclarían con los de la liga.
CUPS = {"csa-copa-libertadores", "csa-copa-sudamericana", *FEEDERS}
CUP_SKIP = {"league_situation", "league_leader", "league_squad"}
ERRORS = (FetchError, RetryableFetchError, ValueError, KeyError)
# Rankings propios desde las planillas (`league_player_line`): clave del ranking de Promiedos → columna.
LEADER_STATS = {
    "goles": "goals",
    "asistencias": "goal_assist",
    "tarjetas_amarillas": "yellow_card",
    "tarjetas_rojas": "red_card",
}
LEADER_ROWS = 20


def _teams(league: dict[str, Any]) -> list[dict[str, Any]]:
    teams = []
    for group in league.get("tables_groups") or []:
        for table in group.get("tables") or []:
            for row in table.get("table", {}).get("rows", []) or table.get("rows", []) or []:
                obj = (row.get("entity") or {}).get("object") or {}
                if obj.get("id"):
                    teams.append(obj)
    return teams


@functools.cache
def cached_games(folder: Path) -> dict[str, list[tuple[str, str, str]]]:
    """Páginas de partido ya bajadas, por liga: (id, url_name, inicio). Una vez por corrida (~3 ms por
    página). Así un partido que se cayó de las listas de los equipos (la fase de grupos de una copa, el
    comienzo de la temporada) sigue entrando: su página está en caché y no se vuelve a pedir."""
    out: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
    for meta in folder.glob("*.meta.json"):
        try:
            if "/game/" not in json.loads(meta.read_text(encoding="utf-8")).get("url", ""):
                continue
            body = meta.with_name(meta.name.removesuffix(".meta.json") + ".body")
            game = pd.next_data(body.read_text(encoding="utf-8"))["initialData"]["game"]
            out[str((game.get("league") or {}).get("id"))].append(
                (str(game["id"]), str(game["url_name"]), str(game.get("start_time", "")))
            )
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue  # una página cortada o de otro formato no frena a las demás
    return dict(out)


def known_refs(client: Any, league_id: str, season_year: int) -> list[pd.GameRef]:
    folder = getattr(client, "cache_dir", None)
    if folder is None:  # clientes de prueba sin caché
        return []
    games = cached_games(Path(folder) / getattr(client, "source", pd.SOURCE)).get(league_id, [])
    return [pd.GameRef(game_id=i, url_name=u) for i, u, start in games if start[6:10] == str(season_year)]


# Hora local de cada país de Promiedos (`country_id`). Promiedos publica la hora de Argentina para todas
# las ligas. shortcut: Brasil va con la hora de Brasilia (Manaus y Cuiabá quedan una hora corridas).
OFFSETS = {"ba": -3, "cb": -3, "bbb": -3, "bai": -3, "baj": -5, "fb": -5}
LEAGUE_COUNTRY = {"arg": "ba", "bra": "cb", "uru": "bbb", "par": "bai", "col": "baj", "chi": "ci"}


def utc_offset(country_id: str | None, when: datetime) -> int | None:
    """Horas de diferencia con UTC en ese país y esa fecha; None si no se sabe."""
    if country_id == "ci":
        # Chile: horario de verano del primer domingo de septiembre al primer domingo de abril.
        # shortcut: regla fija; si Chile cambia la fecha del cambio de hora, ajustar acá.
        def first_sunday(month: int) -> datetime:
            day = datetime(when.year, month, 1, tzinfo=when.tzinfo)
            return day + timedelta(days=(6 - day.weekday()) % 7)

        return -4 if first_sunday(4) <= when < first_sunday(9) else -3
    return OFFSETS.get(country_id or "")


def local_kickoff(raw: dict[str, Any], league_uid: str) -> str | None:
    """«HH:MM» en la hora del país del local (en las ligas, la del país de la liga)."""
    kickoff = pd.kickoff_of(raw)
    home = ((raw.get("teams") or [{}])[0] or {}).get("country_id")
    country = home if league_uid.startswith("csa") else LEAGUE_COUNTRY.get(league_uid[:3], home)
    offset = utc_offset(country, kickoff)
    if offset is None:
        return None
    return kickoff.astimezone(timezone(timedelta(hours=offset))).strftime("%H:%M")


def event_stats(events: list[dict[str, Any]]) -> dict[int, dict[str, float]]:
    """Claves de `api.team_match_value` de Boca que salen de las incidencias, por lado (1 local)."""
    out: dict[int, dict[str, float]] = {
        side: dict.fromkeys(
            ("penalties_scored", "woodwork", "var_disallowed_for", "var_disallowed_against", "own_goals_for"),
            0,
        )
        for side in (1, 2)
    }
    for e in events:
        if e["period"] == 5:
            continue  # la tanda no cuenta como penal del partido
        own, rival = out[e["side"]], out[3 - e["side"]]
        if e["kind"] == "penal":
            own["penalties_scored"] += 1
        elif e["kind"] == "palo":
            own["woodwork"] += 1
        elif e["kind"] == "var_anulado":
            own["var_disallowed_for"] += 1
            rival["var_disallowed_against"] += 1
        elif e["kind"] == "gol_en_contra":
            rival["own_goals_for"] += 1  # el gol en contra suma para el otro equipo
    for side in (1, 2):
        rival = out[3 - side]
        out[side].update(
            penalties_scored_against=rival["penalties_scored"], woodwork_against=rival["woodwork"]
        )
    return out


def own_leaders(lines: list[dict[str, Any]], season_year: int) -> dict[str, list[dict[str, Any]]]:
    """Rankings de la temporada sumando las planillas de cada partido (cálculo propio)."""
    out: dict[str, list[dict[str, Any]]] = {}
    for stat, col in LEADER_STATS.items():
        total: dict[tuple[str, str], int] = defaultdict(int)
        for line in lines:
            if line.get(col):
                total[(line["player_name"], line["team_name"])] += int(line[col])
        ranked = sorted(total.items(), key=lambda kv: (-kv[1], kv[0]))[:LEADER_ROWS]
        out[stat] = [
            {
                "source": "pelotheta",
                "season": season_year,
                "stat": stat,
                # Mismo valor, mismo puesto (1, 2, 2, 4).
                "rank": 1 + sum(1 for _, v in ranked if v > value),
                "player_name": player,
                "team_name": team,
                "value": float(value),
            }
            for (player, team), value in ranked
        ]
    return out


def best_leaders(
    published: list[dict[str, Any]], own: dict[str, list[dict[str, Any]]]
) -> list[dict[str, Any]]:
    """El ranking de Promiedos salvo que esté atrasado (su primero tiene menos que la suma de las
    planillas, como el de Uruguay): ahí va el propio."""
    by_stat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in published:
        by_stat[r["stat"]].append(r)
    for stat, rows in own.items():
        top = max((r["value"] for r in by_stat.get(stat, [])), default=0)
        if rows and rows[0]["value"] > top:
            by_stat[stat] = rows
    return [r for rows in by_stat.values() for r in rows]


def collect(
    client: PoliteClient,
    path: str,
    league_id: str,
    season_year: int,
    max_new: int | None = None,
    report: dict[str, int] | None = None,
    feeders: tuple[str, ...] = (),  # páginas de las ligas que alimentan una copa por eliminación
    fresh: set[str] | None = None,  # páginas de equipo ya bajadas en esta corrida: no se piden otra vez
    league_uid: str = "",
    weather: om.OpenMeteoClient | None = None,  # sin cliente, la ficha sale sin clima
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
    squad: list[dict[str, Any]] = []
    stadiums: dict[str, dict[str, Any]] = {}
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
        if t["id"] in names:
            squad += [
                {"source": pd.SOURCE, "team_name": names[t["id"]], **p} for p in pd.parse_team_squad(data)
            ]
        stadium = pd.team_stadium(data)
        if stadium is not None:
            stadiums[t["id"]] = stadium
    # Lo que ya no está en las listas de los equipos: las llaves de la página de la liga y lo bajado antes.
    for ref in [*pd.bracket_game_refs(league, season_year), *known_refs(client, league_id, season_year)]:
        refs.setdefault(ref.game_id, ref)
    queue, seen, games = deque(refs.values()), set(), []
    team_stats: dict[str, dict[str, dict[str, float]]] = {}
    extra: dict[str, dict[str, dict[str, Any]]] = {}
    lines: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []
    infos: list[dict[str, Any]] = []
    absences: list[dict[str, Any]] = []
    places: dict[str, tuple[float, float, datetime]] = {}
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
            if game is None:
                queue.extend(more)
                continue
            stats = pd.parse_team_stats(raw)
            players = pd.parse_player_lines(raw)
            info = pd.parse_match_info(raw)
            info["kickoff"] = local_kickoff(raw, league_uid)
            happened = pd.parse_match_events(raw)
            missing = pd.parse_match_absences(raw)
            kickoff = pd.kickoff_of(raw)
        except (*ERRORS, TypeError, AttributeError, IndexError):
            continue  # una página rara se saltea; no corta la liga
        queue.extend(more)
        games.append(game)
        side_team = {1: game.home_team, 2: game.away_team}
        team_stats[game.ext_id] = {names[t]: v for t, v in stats.items() if t in names}
        key = {"ext_id": game.ext_id, "match_date": game.match_date.isoformat()}
        pair = {"home_team": game.home_team, "away_team": game.away_team}
        # Sin incidencias publicadas no hay conteos: quedan sin clave (null), no en 0.
        by_side = event_stats(happened) if raw.get("events") else {1: {}, 2: {}}
        extra[game.ext_id] = {
            side_team[s]: {
                **by_side[s],
                "goals_for_ht": info[f"ht_{'home' if s == 1 else 'away'}_goals"],
                "goals_against_ht": info[f"ht_{'away' if s == 1 else 'home'}_goals"],
                "formation": info[f"{'home' if s == 1 else 'away'}_formation"],
                "opponent_formation": info[f"{'away' if s == 1 else 'home'}_formation"],
            }
            for s in (1, 2)
        }
        home_id = (raw["teams"][0] or {}).get("id")
        stadium = pd.find_stadium(info["stadium"], stadiums.get(home_id), list(stadiums.values()))
        if stadium is not None:
            info["city"] = stadium["city"]
            info["capacity"] = info["capacity"] or stadium["capacity"]
            places[game.ext_id] = (stadium["lat"], stadium["lon"], kickoff)
        infos.append({**key, **pair, **info, "source": pd.SOURCE})
        for e in happened:
            side = e.pop("side")
            events.append({**key, **pair, "team": side_team[side], **e, "source": pd.SOURCE})
        for a in missing:
            absences.append({**key, "team": side_team[a.pop("side")], **a, "source": pd.SOURCE})
        rival = {game.home_team: game.away_team, game.away_team: game.home_team}
        for line in players:
            team = names.get(line.pop("team_id"))
            if team in rival:
                base = {"source": pd.SOURCE, **key}
                lines.append({**base, "team_name": team, "opponent": rival[team], **line})
    if weather is not None:
        add_weather(infos, places, weather)
    if report is not None:
        report.update({"partidos": len(games), "pendientes": pending, "consultas_nuevas": new})
    games = pd.tag_playoffs(games)
    leaders = [r.model_dump(mode="json") for r in pd.parse_league_leaders(league, season_year, names)]
    return {
        "league_result": [g.model_dump(mode="json") for g in games],
        "league_standing": [r.model_dump(mode="json") for r in pd.parse_standings(league, season_year)],
        "league_leader": best_leaders(leaders, own_leaders(lines, season_year)),
        "league_fixture": sorted(fixtures.values(), key=lambda g: g["kickoff_at"]),
        "league_situation": league_situations.situations(games, season_year),
        "league_team_match": team_match_rows(games, team_stats, extra),
        "league_player_line": lines,
        "league_match_info": infos,
        "league_match_event": events,
        "league_match_absence": absences,
        "league_squad": squad,
    }


def add_weather(
    infos: list[dict[str, Any]],
    places: dict[str, tuple[float, float, datetime]],
    weather: om.OpenMeteoClient,
) -> None:
    """Temperatura y lluvia a la hora del partido (Open-Meteo, CC BY 4.0) en la ficha. Un pedido por
    estadio y día nuevo; sin tiempo o sin red el cliente solo sirve lo que tiene en caché."""
    for row in infos:
        place = places.get(row["ext_id"])
        if place is None:
            continue
        with contextlib.suppress(om.OpenMeteoError):
            values = weather.weather(*place)
            row["temperature_c"] = values.get("temperature_c")
            row["rain_mm"] = values.get("precipitation_mm")
