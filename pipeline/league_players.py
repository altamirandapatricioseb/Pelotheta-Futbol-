"""Estadísticas por jugador de toda una liga (Bzzoiro) y perfiles derivados (etapa 5d).

Qué hace:
1. `collect`: lista los partidos terminados de la temporada de la liga y baja, por cada uno, las
   estadísticas por jugador y las alineaciones (dos consultas por partido, en caché una vez
   terminado). La Liga Profesional 2026 son ~500 partidos: ~1000 consultas de 7500 por día.
2. `profiles`: por jugador, minutos, partidos, el promedio cada 90 minutos de cada estadística clave
   y su percentil (0 a 100) contra los de su misma posición en la liga.

Licencia: el crudo (`league_player_match`) va solo al dataset privado; los perfiles son un
resultado propio y se publican (la licencia de Bzzoiro permite publicar derivados).
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from typing import Any

from pipeline.projection import percentile
from sources import bzzoiro as bz

PAGE = 100
MIN_MINUTES = 450  # cinco partidos completos: con menos, un percentil cambia con un solo partido
POSITIONS = {"G": "Arquero", "D": "Defensor", "M": "Mediocampista", "F": "Delantero"}
# Estadística → más es mejor. Elegidas para cubrir las cuatro zonas sin repetir lo mismo.
KEY_STATS = {
    "goals": True,
    "expected_goals": True,
    "expected_assists": True,
    "key_pass": True,
    "accurate_pass": True,
    "progressive_ball_carries_count": True,
    "won_contest": True,
    "won_tackle": True,
    "interception": True,
    "ball_recovery": True,
    "aerial_won": True,
    "duel_won": True,
    "saves": True,
    "goals_prevented": True,
    "possession_lost": False,
}
# Clave del catálogo (las de `similarity.FEATURES`) → campo de Bzzoiro, sumado en la temporada. Las
# definiciones coinciden con `data/stat_catalog.csv` (pases, largos y centros: intentados). Bzzoiro no
# informa penales: «goles_sin_penal» y «npxg» quedan sin dato, no en 0.
CATALOG_SUMS = {
    "remates": "total_shots",
    "xa": "expected_assists",
    "pases_clave": "key_pass",
    "regates_exitosos": "won_contest",
    "conducciones_progresivas": "progressive_ball_carries_count",
    "pases": "total_pass",
    "pases_completos": "accurate_pass",
    "pases_largos": "total_long_balls",
    "centros": "total_cross",
    "entradas_ganadas": "won_tackle",
    "intercepciones": "interception",
    "recuperaciones": "ball_recovery",
    "despejes": "total_clearance",
    "aereos_ganados": "aerial_won",
    "duelos_ganados": "duel_won",
    "duelos_perdidos": "duel_lost",
    "remates_arco": "shots_on_target",
    "ocasiones_claras_falladas": "big_chance_missed",
    "pases_campo_rival_completos": "accurate_opposition_half_passes",
    "veces_regateado": "challenge_lost",
    "errores_gol": "error_lead_to_a_goal",
    # Arqueros (las claves que usa el Ojeador en ese puesto).
    "goles_recibidos": "goals_conceded",
    "atajadas_dentro_area": "saved_shots_from_inside_the_box",
    "salidas_exitosas": "accurate_keeper_sweeper",
    "centros_atrapados": "good_high_claim",
}
# Además de KEY_STATS, el promedio cada 90 de todos los campos que la web traduce al catálogo (RAW_KEYS de
# web/lib/stats/player-match.ts): sin token, el perfil público es lo único que tienen comparar, ojeador y
# alternativas. Sin percentil: solo el promedio propio, para todas las posiciones.
EXTRA_PER90 = (
    "goal_assist",
    "total_shots",
    "shots_on_target",
    "fouls",
    "was_fouled",
    "yellow_card",
    "red_card",
    "goals_conceded",
    "total_cross",
    "accurate_cross",
    "challenge_lost",
    "duel_lost",
    "total_tackle",
    "big_chance_created",
    "big_chance_missed",
    "blocked_scoring_attempt",
    "hit_woodwork",
    "total_long_balls",
    "accurate_long_balls",
    "total_pass",
    "total_contest",
    "outfielder_block",
    "aerial_lost",
    "total_clearance",
    "clearance_off_line",
    "last_man_tackle",
    "punches",
    "high_claims",
    "good_high_claim",
    "total_keeper_sweeper",
    "accurate_keeper_sweeper",
    "saved_shots_from_inside_the_box",
    "error_lead_to_a_goal",
    "error_lead_to_a_shot",
    "ball_carries_count",
    "total_ball_carries_distance",
    "total_progressive_ball_carries_distance",
    "total_progression",
    "total_opposition_half_passes",
    "accurate_opposition_half_passes",
    "unsuccessful_touch",
    "expected_goals_on_target",
    "dispossessed",
    "touches",
    "total_offside",
)
GOALKEEPER_STATS = {"saves", "goals_prevented", "accurate_pass"}
OUTFIELD_STATS = set(KEY_STATS) - {"saves", "goals_prevented"}


def season_events(client: bz.BzzoiroClient, league_id: int, season_year: int) -> list[bz.LeagueEvent]:
    """Partidos terminados de la temporada (una consulta cada `PAGE` partidos, sin caché)."""
    events: list[bz.LeagueEvent] = []
    offset = 0
    while True:
        page = client.get(
            "/api/v2/events/",
            {
                "league_id": league_id,
                "status": "finished",
                "date_from": f"{season_year}-01-01",
                "date_to": f"{season_year + 1}-01-01",  # sin tope, 2018 recorre hasta hoy
                "limit": PAGE,
                "offset": offset,
            },
        )
        events.extend(bz.parse_league_events(page, season_year))
        offset += PAGE
        if not page.get("next"):
            return events


def collect(
    client: bz.BzzoiroClient,
    league_id: int,
    season_year: int,
    max_new: int | None = None,
    report: dict[str, int] | None = None,
    extras: dict[str, list[dict[str, Any]]] | None = None,
    league_uid: str = "",
    events: list[bz.LeagueEvent] | None = None,
) -> list[dict[str, Any]]:
    """Filas crudas jugador × partido de los partidos terminados de la temporada.

    `max_new`: tope de consultas nuevas (las que no están en caché) en esta corrida; los partidos que
    no entran se piden en la próxima (la caché se guarda entre corridas). `report` recibe partidos,
    pendientes y consultas nuevas, para la cobertura. Con `extras` (y `league_uid`) suma ahí las tablas
    privadas del partido (`collect_extras`) con lo que sobre del tope. `events`: los partidos ya listados."""
    if events is None:
        events = season_events(client, league_id, season_year)
    rows = []
    new = pending = 0
    for e in events:
        cached = all((client.cache_dir / f"{k}_{e.event_id}.json").exists() for k in ("ps", "lu"))
        if not cached:
            if max_new is not None and new + 2 > max_new:
                pending += 1
                continue
            new += 2
        stats = client.get(f"/api/v2/events/{e.event_id}/player-stats/", cache_key=f"ps_{e.event_id}")
        lineups = client.get(f"/api/v2/events/{e.event_id}/lineups/", cache_key=f"lu_{e.event_id}")
        date = e.kickoff.date().isoformat()
        game = [
            {"event_id": e.event_id, "match_date": date, "season_year": season_year, **row}
            for row in bz.parse_all_player_stats(stats, lineups)
        ]
        rows += bz.blank_unrecorded(game)
    if extras is not None:
        left = None if max_new is None else max_new - new
        new += collect_extras(client, events, league_uid, season_year, extras, left, report)
    if report is not None:
        report.update({"partidos": len(events), "pendientes": pending, "consultas_nuevas": new})
    return rows


def _cached(client: bz.BzzoiroClient, key: str) -> bool:
    return (client.cache_dir / f"{key}.json").exists()


def collect_extras(
    client: bz.BzzoiroClient,
    events: list[bz.LeagueEvent],
    league_uid: str,
    season_year: int,
    out: dict[str, list[dict[str, Any]]],
    max_new: int | None,
    report: dict[str, int] | None = None,
    stats_only: bool = False,  # temporadas pasadas: ni resultados ni planteles de hoy, ya están o no van
) -> int:
    """Tablas privadas de cada partido, en `out`: estadísticas de equipo, remates y momentum (`/stats/`, una
    consulta por partido, en todas las ligas) y, donde no hay Promiedos, resultados, contexto, incidencias
    (`/incidents/`) y planteles (`/teams/{id}/squad/`, uno por club y por mes). Los más recientes primero;
    lo que no entra en el tope queda para la próxima corrida. Devuelve cuántas consultas nuevas hizo."""
    from datetime import date

    new = pending = 0
    no_open = league_uid in bz.NO_OPEN_EVENTS and not stats_only

    def fetch(path: str, key: str) -> dict[str, Any] | None:
        nonlocal new, pending
        if not _cached(client, key):
            if max_new is not None and new >= max_new:
                pending += 1
                return None
            new += 1
        return client.get(path, cache_key=key)

    def lineup(e: bz.LeagueEvent) -> dict[str, Any]:
        # Solo de caché: la alineación la pide `collect` y acá no se gasta otra consulta.
        try:
            data = json.loads((client.cache_dir / f"lu_{e.event_id}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    recent = sorted(events, key=lambda e: e.kickoff, reverse=True)
    for e in recent:
        names = {pid: who[0] for pid, who in bz.lineup_people(lineup(e)).items()}
        payload = fetch(f"/api/v2/events/{e.event_id}/stats/", f"st_{e.event_id}")
        if payload is not None:
            for view, rows in bz.stats_rows(payload, e, league_uid, names).items():
                out.setdefault(view, []).extend(rows)
    if no_open:
        for e in recent:
            if (result := bz.result_row(e, league_uid, season_year)) is not None:
                out.setdefault("league_result", []).append(result)
            out.setdefault("league_match_info", []).append(bz.info_row(e, league_uid, lineup(e)))
            names = {pid: who[0] for pid, who in bz.lineup_people(lineup(e)).items()}
            payload = fetch(f"/api/v2/events/{e.event_id}/incidents/", f"in_{e.event_id}")
            if payload is not None:
                out.setdefault("league_match_event", []).extend(
                    bz.incident_rows(payload, e, league_uid, names)
                )
        today = date.today()
        clubs = {
            e.data[f"{side}_team_id"]: getattr(e, side)
            for e in recent
            for side in ("home", "away")
            if e.data.get(f"{side}_team_id")
        }
        for team_id, club in clubs.items():
            # La clave lleva el mes: el plantel (dorsal, edad) se renueva una vez por mes.
            payload = fetch(f"/api/v2/teams/{team_id}/squad/", f"sq_{team_id}_{today:%Y-%m}")
            if payload is not None:
                out.setdefault("league_squad", []).extend(bz.squad_rows(payload, club, today))
    if report is not None:
        report["pendientes_extra"] = pending
    return new


def collect_from_env(season_year: int, warnings: list[str]) -> list[dict[str, Any]]:
    """`collect` de la Liga Profesional con la clave de `BZZOIRO_API_KEY`; vacío (con aviso) sin clave
    o si Bzzoiro no responde. Lo usan los modelos (`analytics`) y Mejoría y Potencial (`own_metrics`)."""
    import os

    key = os.environ.get("BZZOIRO_API_KEY", "")
    if not key:
        warnings.append("Sin BZZOIRO_API_KEY: sin estadísticas de jugadores de otros clubes")
        return []
    try:
        return collect(
            bz.BzzoiroClient(api_key=key), bz.LEAGUES["arg-liga-profesional-argentina"], season_year
        )
    except bz.BzzoiroError as exc:
        warnings.append(f"Bzzoiro no respondió: {exc}")
        return []


def season_stats(rows: list[dict[str, Any]]) -> dict[tuple[str, str], dict[str, Any]]:
    """(jugador, club) → minutos y totales de la temporada con las claves del catálogo, para
    `player_pool`: así el Ojeador y Alternativas comparan con jugadores de toda la liga."""
    acc: dict[tuple[str, str], dict[str, Any]] = {}
    for r in rows:
        a = acc.setdefault((r["player_name"], r["team_name"]), {"minutes": 0.0, "stats": {}, "rated": 0.0})
        minutes = r.get("minutes_played") or 0
        a["minutes"] += minutes
        st = a["stats"]
        for key, field in CATALOG_SUMS.items():
            if r.get(field) is not None:
                st[key] = st.get(key, 0.0) + r[field]
        if r.get("rating") is not None and minutes:
            st["_nota_x_min"] = st.get("_nota_x_min", 0.0) + r["rating"] * minutes
            a["rated"] += minutes
        if r.get("goals_conceded") is not None:  # partido completo sin goles en contra
            st["vallas_invictas"] = st.get("vallas_invictas", 0.0) + (
                minutes >= 90 and r["goals_conceded"] == 0
            )
    for a in acc.values():
        st = a["stats"]
        if st.get("pases"):
            st["pct_pases"] = (
                round(st["pases_completos"] / st["pases"] * 100, 1) if "pases_completos" in st else None
            )
        disputed = st.get("duelos_ganados", 0) + st.get("duelos_perdidos", 0)
        if disputed:
            st["pct_duelos"] = round(st.get("duelos_ganados", 0) / disputed * 100, 1)
        # Calificación: promedio de la nota de la fuente pesado por minutos (no se suma).
        rated, nota = a.pop("rated"), st.pop("_nota_x_min", None)
        st["calificacion"] = round(nota / rated, 2) if nota is not None and rated else None
        a["minutes"] = int(a["minutes"])
        a["stats"] = {k: round(v, 3) for k, v in st.items() if v is not None}
    return acc


def profiles(rows: list[dict[str, Any]], season_year: int) -> list[dict[str, Any]]:
    """Un perfil por jugador con al menos `MIN_MINUTES`: percentiles por 90 contra su posición."""
    by_player: dict[Any, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        by_player[r["player_id"]].append(r)
    players = []
    for player_id, games in by_player.items():
        minutes = sum(g.get("minutes_played") or 0 for g in games)
        if minutes < MIN_MINUTES:
            continue
        position = Counter(g.get("position") for g in games if g.get("position")).most_common(1)
        last = max(games, key=lambda g: g["match_date"])
        per90 = {}
        for stat in (*KEY_STATS, *EXTRA_PER90, "rating"):
            # Solo partidos que traen la estadística: el faltante no cuenta como 0.
            with_stat = [g for g in games if g.get(stat) is not None]
            mins = sum(g.get("minutes_played") or 0 for g in with_stat)
            if stat == "rating":  # la nota es un promedio pesado por minutos, no un conteo cada 90
                per90[stat] = (
                    sum(g[stat] * (g.get("minutes_played") or 0) for g in with_stat) / mins if mins else None
                )
            else:
                per90[stat] = sum(g[stat] for g in with_stat) / mins * 90 if mins else None
        players.append(
            {
                "player_id": str(player_id),
                "player_name": last["player_name"],
                "team_name": last["team_name"],
                "position": POSITIONS.get(position[0][0]) if position else None,
                "season_year": season_year,
                "matches": len(games),
                "minutes": minutes,
                "per90": per90,
            }
        )
    out = []
    for p in players:
        peers = [q for q in players if q["position"] == p["position"]]
        row = {k: v for k, v in p.items() if k != "per90"}
        relevant = GOALKEEPER_STATS if p["position"] == "Arquero" else OUTFIELD_STATS
        for stat, higher in KEY_STATS.items():
            value = p["per90"][stat] if stat in relevant else None
            reference = [q["per90"][stat] for q in peers if q["per90"][stat] is not None]
            row[f"pct_{stat}"] = None if value is None else round(percentile(value, reference, higher))
            # El promedio cada 90 también es un resultado propio: el crudo por partido no sale.
            row[f"per90_{stat}"] = None if value is None else round(value, 2)
        for stat in (*EXTRA_PER90, "rating"):
            value = p["per90"][stat]
            row[f"per90_{stat}"] = None if value is None else round(value, 2)
        out.append(row)
    return sorted(out, key=lambda r: (r["team_name"], r["player_name"]))


def new_games(rows: list[dict[str, Any]], existing: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Resultados de Bzzoiro que ninguna otra fuente trae (misma liga, mismos clubes, fecha ±1 día): así la
    misma fecha no aparece dos veces cuando Wikipedia ya la publica. Nombres ya unificados."""
    from datetime import date, timedelta

    def days(r: dict[str, Any]) -> list[str]:
        d = date.fromisoformat(str(r["match_date"])[:10])
        return [(d + timedelta(days=k)).isoformat() for k in (-1, 0, 1)]

    seen = {
        (r.get("competition_uid"), day, r.get("home_team"), r.get("away_team"))
        for r in existing
        if r.get("match_date")
        for day in days(r)
    }
    return [
        r
        for r in rows
        if (r.get("competition_uid"), str(r["match_date"])[:10], r.get("home_team"), r.get("away_team"))
        not in seen
    ]
