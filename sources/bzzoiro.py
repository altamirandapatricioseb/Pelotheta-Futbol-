"""Adaptador de Bzzoiro Sports Data (API gratuita con clave del dueño).

Por qué esta fuente: publica por jugador y partido lo que no trae ninguna otra fuente permitida
para Argentina: regates y entradas intentados, recuperaciones, bloqueos, duelos aéreos perdidos,
salidas y errores del arquero, conducciones progresivas. Su licencia (docs/api-license) permite
guardar los datos y mostrarlos en un sitio propio; prohíbe revender o redistribuir los datos
crudos y presentarlos como oficiales. Cuota del plan gratis: 7500 consultas por día.

Qué se pide: la lista de partidos de Boca y, por cada partido nuevo, sus estadísticas por
jugador y sus alineaciones (para los nombres). Los partidos terminados quedan en caché.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

from sources.http_client import CACHE_DIR, USER_AGENT

SOURCE = "bzzoiro"
BASE_URL = "https://sports.bzzoiro.com"
BOCA_TEAM_ID = 780
MIN_INTERVAL_SECONDS = 1.0

# Lo que antes traía Statshub (bloqueado por Cloudflare desde el 28-oct-2026): Bzzoiro tiene los mismos
# campos, con la nomenclatura de SofaScore, que era también el origen de Statshub. Mismas claves internas.
STATSHUB_KEYS = {
    "total_cross": "crosses",
    "accurate_cross": "crosses_accurate",
    "challenge_lost": "dribbled_past",
    "duel_won": "duels_won",
    "duel_lost": "duels_lost",
    "interception": "interceptions",
    "total_tackle": "tackles",
    "key_pass": "key_passes",
    "big_chance_created": "big_chances_created",
    "blocked_scoring_attempt": "shots_blocked",
    "total_long_balls": "long_balls",
    "accurate_long_balls": "long_balls_accurate",
    "total_pass": "passes",
    "accurate_pass": "passes_accurate",
    "hit_woodwork": "woodwork",
}
STAT_KEYS = {
    "total_contest": "dribbles_attempted",
    "won_contest": "dribbles_successful",
    "total_tackle": "tackles_attempted",
    "won_tackle": "tackles_won",
    "ball_recovery": "recoveries",
    "outfielder_block": "blocks",
    "aerial_won": "aerials_won",
    "aerial_lost": "aerials_lost",
    "total_clearance": "clearances",
    "clearance_off_line": "clearances_off_line",
    "last_man_tackle": "last_man_tackles",
    "punches": "punches",
    "high_claims": "high_claims",
    "total_keeper_sweeper": "sweeper_actions",
    "accurate_keeper_sweeper": "sweeper_actions_accurate",
    "saved_shots_from_inside_the_box": "saves_inside_box",
    "goals_prevented": "goals_prevented",
    "error_lead_to_a_goal": "errors_to_goal",
    "error_lead_to_a_shot": "errors_to_shot",
    "progressive_ball_carries_count": "progressive_carries",
    "ball_carries_count": "carries",
    "total_ball_carries_distance": "carry_distance_m",
    "total_progressive_ball_carries_distance": "progressive_carry_distance_m",
    "total_progression": "progression_m",
    "total_opposition_half_passes": "opp_half_passes",
    "accurate_opposition_half_passes": "opp_half_passes_accurate",
    "unsuccessful_touch": "miscontrols",
    "big_chance_missed": "big_chances_missed",
    "expected_goals_on_target": "xgot",
    "expected_goals": "xg",
    "expected_assists": "xa",
    "possession_lost": "possession_lost",
    "dispossessed": "dispossessed",
    "touches": "touches",
}


class BzzoiroError(RuntimeError):
    """Falla de la API, con un mensaje que nunca incluye la clave."""


@dataclass(frozen=True)
class Event:
    event_id: int
    kickoff_utc: datetime


def parse_events(payload: dict[str, Any], season_year: int) -> list[Event]:
    events = []
    for e in payload.get("results") or []:
        if e.get("status") != "finished" or BOCA_TEAM_ID not in (
            e.get("home_team_id"),
            e.get("away_team_id"),
        ):
            continue
        try:
            kickoff = datetime.fromisoformat(str(e["event_date"])).astimezone(UTC)
        except (KeyError, ValueError):
            continue
        if kickoff.year == season_year:
            events.append(Event(int(e["id"]), kickoff))
    return events


def _number(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return round(number, 4) if number >= 0 else None


FEET = {"R": "derecho", "L": "izquierdo", "B": "ambidiestro"}


def foot(player: dict[str, Any]) -> str | None:
    """Pie hábil de la ficha del jugador (R, L o B)."""
    return FEET.get(str(player.get("preferred_foot") or "").upper())


def boca_player_ids(lineups: dict[str, Any]) -> dict[int, str]:
    """id -> nombre de los jugadores de Boca en la alineación (titulares y suplentes)."""
    names: dict[int, str] = {}
    for side in (lineups.get("lineups") or {}).values():
        if side.get("team_id") == BOCA_TEAM_ID:
            people = [*(side.get("players") or []), *(side.get("substitutes") or [])]
            names.update({p["id"]: p["name"] for p in people if p.get("id") and p.get("name")})
    return names


def parse_player_stats(stats: dict[str, Any], lineups: dict[str, Any]) -> list[tuple[str, dict[str, float]]]:
    """(nombre, estadísticas) de cada jugador de Boca que jugó. Los nombres salen de la alineación."""
    names = boca_player_ids(lineups)
    lines = []
    for row in stats.get("player_stats") or []:
        name = names.get(row.get("player_id"))
        if row.get("team_id") != BOCA_TEAM_ID or not row.get("minutes_played") or not name:
            continue
        pairs = [*STAT_KEYS.items(), *STATSHUB_KEYS.items()]
        values = {key: n for raw, key in pairs if (n := _number(row.get(raw))) is not None}
        lines.append((name, values))
    return lines


# Ligas de Bzzoiro por id estable de competición (etapa 5: toda la liga, no solo Boca).
LEAGUES = {
    # Las ligas que lista el sistema (web/config/teams.ts) primero; después las copas.
    "arg-liga-profesional-argentina": 85,
    "bra-serie-a": 9,
    "bra-serie-b": 34,
    "chi-primera": 111,
    "col-primera-a": 80,
    "ecu-serie-a": 112,
    "per-liga-1": 113,
    "arg-copa-argentina": 114,
    "bra-copa-do-brasil": 35,
    "col-copa-colombia": 81,
    "csa-copa-libertadores": 32,
    "csa-copa-sudamericana": 33,
    "csa-eliminatorias": 59,
}


def country_of(league_uid: str) -> str:
    """País FIFA de una competición por su id estable («bra-serie-a» → BRA; «csa-…» es continental)."""
    return league_uid[:3].upper()


# Nombre en Bzzoiro → nombre de la tabla de Promiedos (el de las fichas de club). Verificado el
# 26-nov-2026 con las 30 alineaciones; «Gimnasia y Esgrima» juega el clásico con Estudiantes: es La Plata.
# shortcut: lista fija para la Liga Profesional; con más ligas pasa a core.alias (etapa 6).
TEAM_NAMES = {
    "CA Independiente": "Independiente",
    "CA Lanús": "Lanús",
    "CA Talleres": "Talleres de Córdoba",
    "Central Córdoba": "Central Córdoba SdE",
    "Club Atlético Belgrano": "Belgrano",
    "Club Atlético Platense": "Platense",
    "Club Atlético Unión de Santa Fe": "Unión de Santa Fe",
    "Estudiantes de Río Cuarto": "Estudiantes RC",
    "Gimnasia y Esgrima": "Gimnasia La Plata",
    "Gimnasia y Esgrima Mendoza": "Gimnasia de Mendoza",
    "Instituto De Córdoba": "Instituto",
    "Sarmiento": "Sarmiento Junín",
}
# Campos de la fila que no son estadísticas.
NOT_STATS = {"id", "event_id", "player_id", "team_id"}


@dataclass(frozen=True)
class LeagueEvent:
    event_id: int
    kickoff: datetime
    home: str
    away: str
    # El objeto del listado tal cual: marcador, descanso, DT, clima, clásico (sin pedir más).
    data: dict[str, Any] = field(default_factory=dict, compare=False, repr=False)


def parse_league_events(payload: dict[str, Any], season_year: int) -> list[LeagueEvent]:
    """Partidos terminados de la temporada de una liga (página de `/api/v2/events/`)."""
    events = []
    for e in payload.get("results") or []:
        try:
            kickoff = datetime.fromisoformat(str(e["event_date"])).astimezone(UTC)
        except (KeyError, ValueError):
            continue
        if e.get("status") == "finished" and kickoff.year == season_year and e.get("id"):
            events.append(
                LeagueEvent(int(e["id"]), kickoff, str(e.get("home_team")), str(e.get("away_team")), e)
            )
    return events


def lineup_extras(lineups: dict[str, Any]) -> dict[int, dict[str, Any]]:
    """id → titular, dorsal, capitán y formación de su equipo (lo que `lineup_people` no guarda)."""
    out: dict[int, dict[str, Any]] = {}
    for side in (lineups.get("lineups") or {}).values():
        formation = side.get("formation") or None
        for started, group in ((True, "players"), (False, "substitutes")):
            for p in side.get(group) or []:
                if p.get("id"):
                    shirt = p.get("jersey_number")
                    out[p["id"]] = {
                        "started": started,
                        "shirt": int(shirt) if isinstance(shirt, int | float) else None,
                        "captain": p["captain"] if isinstance(p.get("captain"), bool) else None,
                        "formation": formation,
                    }
    return out


def lineup_people(lineups: dict[str, Any]) -> dict[int, tuple[str, str, str | None]]:
    """id → (nombre, club, posición G/D/M/F) de todos los jugadores de las dos alineaciones."""
    people: dict[int, tuple[str, str, str | None]] = {}
    for side in (lineups.get("lineups") or {}).values():
        team = str(side.get("team_name") or "")
        team = TEAM_NAMES.get(team, team)
        for p in [*(side.get("players") or []), *(side.get("substitutes") or [])]:
            if p.get("id") and p.get("name") and team:
                people[p["id"]] = (p["name"], team, p.get("position"))
    return people


def parse_all_player_stats(stats: dict[str, Any], lineups: dict[str, Any]) -> list[dict[str, Any]]:
    """Una fila por jugador que jugó, de los dos equipos, con todas sus estadísticas numéricas.
    Es el dato crudo: va solo al dataset privado (la licencia prohíbe redistribuirlo)."""
    people, extras = lineup_people(lineups), lineup_extras(lineups)
    rows = []
    for row in stats.get("player_stats") or []:
        who = people.get(row.get("player_id"))
        minutes = _number(row.get("minutes_played"))
        if who is None or not minutes:
            continue
        name, team, position = who
        values = {k: n for k, v in row.items() if k not in NOT_STATS and (n := _number(v)) is not None}
        rows.append(
            {
                "player_id": row["player_id"],
                "player_name": name,
                "team_name": team,
                "position": position,
                **values,
                **extras.get(row["player_id"], {}),
            }
        )
    return rows


# Contadores que en un partido con datos nunca dan 0 para los dos planteles enteros: si todos vienen en 0,
# la fuente no los mandó (su doc: «un contador que no se envió es 0») y quedan en null.
ALWAYS_SOME = (
    "touches", "total_pass", "accurate_pass", "duel_won", "duel_lost", "ball_recovery", "possession_lost",
    "total_tackle", "interception", "total_clearance", "aerial_won", "aerial_lost", "total_long_balls",
    "accurate_long_balls", "total_contest", "total_cross", "challenge_lost",
)  # fmt: skip


def blank_unrecorded(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Filas de un mismo partido con los contadores que la fuente no registró en null (no en 0)."""
    empty = [k for k in ALWAYS_SOME if rows and all(r.get(k) in (0, None) for r in rows)]
    return [{**r, **dict.fromkeys(empty)} for r in rows] if empty else rows


# --- partido: estadísticas de equipo, remates, momentum, incidencias, contexto y planteles ------------------

# Huso horario de cada país (sin horario de verano): la fecha del partido es la del lugar, como en Promiedos.
UTC_OFFSET = {"COL": -5, "ECU": -5, "PER": -5, "BOL": -4, "VEN": -4}
# Ligas sin Promiedos: ahí Bzzoiro da también resultados, incidencias, contexto y planteles (privados).
NO_OPEN_EVENTS = {"bra-serie-b", "ecu-serie-a", "per-liga-1"}


def local_kickoff(kickoff: datetime, league_uid: str) -> datetime:
    return kickoff.astimezone(timezone(timedelta(hours=UTC_OFFSET.get(country_of(league_uid), -3))))


def team_name(raw: Any) -> str:
    return TEAM_NAMES.get(str(raw or ""), str(raw or ""))


# Clave de `stats.home|away` de `/stats/` → clave de `api.team_match_value` de Boca.
TEAM_KEYS = {
    "ball_possession": "possession_pct",
    "total_shots": "shots_total",
    "shots_on_target": "shots_on_target",
    "shots_off_target": "shots_off_target",
    "blocked_shots": "shots_blocked",
    "shots_inside_box": "shots_inside_box",
    "shots_outside_box": "shots_outside_box",
    "corner_kicks": "corners",
    "fouls": "fouls",
    "yellow_cards": "yellow_cards",
    "red_cards": "red_cards",
    "offsides": "offsides",
    "big_chances": "big_chances",
    "big_chances_missed": "big_chances_missed",
    "big_chances_scored": "big_chances_scored",
    "passes": "passes",
    "accurate_passes": "passes_accurate",
    "pass_accuracy_pct": "pass_accuracy_pct",
    "interceptions": "interceptions",
    "clearances": "clearances",
    "free_kicks": "free_kicks",
    "total_saves": "saves",
    "expected_goals": "xg",
    "expected_goals_on_target": "xgot",
    "attack": "attacks",
    "dangerous_attack": "dangerous_attacks",
    "tackles": "tackles",
}
# Las que vienen como {value: logrados, total: intentados, pct}.
TEAM_PAIRS = {
    "crosses": ("crosses_accurate", "crosses", None),
    "dribbles": ("dribbles_successful", "dribbles", None),
    "long_balls": ("long_passes_accurate", "long_passes", "long_pass_accuracy_pct"),
}
SET_PIECES = {"corner", "free-kick", "set-piece", "throw-in-set-piece"}
SHOT_OUTCOME = {"goal": "gol", "save": "atajado", "miss": "afuera", "block": "bloqueado", "post": "palo"}
SHOT_SITUATION = {"penalty": "penal", "fast-break": "contraataque", "assisted": "jugada", "regular": "jugada"}
SHOT_BODY = {"right-foot": "pie_derecho", "left-foot": "pie_izquierdo", "head": "cabeza", "other": "otro"}


def _side_stats(side: dict[str, Any]) -> dict[str, float]:
    out = {key: n for raw, key in TEAM_KEYS.items() if (n := _number(side.get(raw))) is not None}
    if (
        "xg" not in out
        and isinstance(side.get("xg"), dict)
        and (n := _number(side["xg"].get("actual"))) is not None
    ):
        out["xg"] = n
    for raw, (done, tried, pct) in TEAM_PAIRS.items():
        pair = side.get(raw)
        if isinstance(pair, dict):
            for key, part in ((done, "value"), (tried, "total"), (pct, "pct")):
                if key and (n := _number(pair.get(part))) is not None:
                    out[key] = n
    return out


def _real_shots(shotmap: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Remates del partido: sin la tanda de penales ni goles en contra, ni filas repetidas."""
    seen, out = set(), []
    for s in shotmap:
        key = (s.get("home"), s.get("min"), s.get("player_id"), s.get("type"))
        if s.get("sit") in ("shootout", "own-goal") or key in seen or not isinstance(s.get("home"), bool):
            continue
        seen.add(key)
        out.append(s)
    return out


def _shot_stats(shots: list[dict[str, Any]]) -> dict[str, float]:
    """xG por tipo de jugada y goles por tipo (las claves `goals_*` de Boca) de los remates de un equipo."""
    out: dict[str, float] = {}

    def add(key: str, value: float) -> None:
        out[key] = round(out.get(key, 0.0) + value, 4)

    for s in shots:
        xg, sit = _number(s.get("xg")), s.get("sit")
        if xg is not None and sit != "penalty":
            add("npxg", xg)
            add("xg_set_pieces" if sit in SET_PIECES else "xg_open_play", xg)
        if s.get("type") != "goal":
            continue
        pos = s.get("pos") or {}
        x, y = _number(pos.get("x")), _number(pos.get("y"))
        kinds = {
            "goals_penalty": sit == "penalty",
            "goals_set_piece": sit in SET_PIECES,
            "goals_corner": sit == "corner",
            "goals_free_kick": sit == "free-kick",
            "goals_fast_break": sit == "fast-break",
            "goals_header": s.get("body") == "head",
            "goals_left_foot": s.get("body") == "left-foot",
            "goals_right_foot": s.get("body") == "right-foot",
            # Coordenadas de la fuente: x = distancia al arco (área: 16,5 de 105 m; área chica: 5,5).
            "goals_outside_box": x is not None and y is not None and (x > 15.7 or not 20.4 <= y <= 79.6),
            "goals_six_yard_box": x is not None and y is not None and x <= 5.2 and 36.8 <= y <= 63.2,
        }
        for key, hit in kinds.items():
            add(key, float(hit))
    return out


def stats_rows(
    payload: dict[str, Any], event: LeagueEvent, league_uid: str, names: dict[int, str]
) -> dict[str, list[dict[str, Any]]]:
    """Las tablas privadas que salen de `/events/{id}/stats/`: estadísticas de equipo (claves de Boca y su
    `_against`), remates con coordenadas y momentum del partido. `names`: id de jugador → nombre."""
    home, away = team_name(event.home), team_name(event.away)
    day = local_kickoff(event.kickoff, league_uid).date().isoformat()
    base = {"match_date": day, "home_team": home, "away_team": away, "source": SOURCE}
    stats = payload.get("stats") or {}
    shots = _real_shots(payload.get("shotmap") or [])
    sides = {}
    for is_home, key in ((True, "home"), (False, "away")):
        own = _side_stats(stats.get(key) or {})
        if shots:
            own = {**own, **_shot_stats([s for s in shots if s["home"] is is_home])}
        sides[is_home] = own
    derby = event.data.get("is_local_derby")
    team = []
    for is_home, (club, rival) in ((True, (home, away)), (False, (away, home))):
        own, other = sides[is_home], sides[not is_home]
        values = {**own, **{f"{k}_against": v for k, v in other.items()}}
        if isinstance(derby, bool):
            values["derby"] = float(derby)
        team += [
            {"match_date": day, "team": club, "opponent": rival, "home": is_home, "stat_key": k, "value": v,
             "source": SOURCE}
            for k, v in values.items()
        ]  # fmt: skip
    shot_rows = []
    for s in shots:
        pos = s.get("pos") or {}
        x, y = _number(pos.get("x")), _number(pos.get("y"))
        shot_rows.append(
            {
                **base,
                "team": home if s["home"] else away,
                "player_name": names.get(s.get("player_id")),
                "minute": int(s["min"]) if isinstance(s.get("min"), int | float) else None,
                # La fuente mide desde el arco atacado; el contrato, hacia dónde ataca (x = 100 es el arco).
                "x": round(100 - x, 2) if x is not None else None,
                "y": y,
                "xg": _number(s.get("xg")),
                "xgot": _number(s.get("xgot")),
                "outcome": SHOT_OUTCOME.get(str(s.get("type"))),
                "situation": "pelota_parada"
                if s.get("sit") in SET_PIECES
                else SHOT_SITUATION.get(str(s.get("sit"))),
                "body_part": SHOT_BODY.get(str(s.get("body"))),
            }
        )
    momentum = payload.get("momentum") or []
    peak = max((abs(float(p["v"])) for p in momentum if isinstance(p.get("v"), int | float)), default=0)
    bars: dict[int, float] = {}
    for p in momentum:
        if peak and isinstance(p.get("m"), int | float) and isinstance(p.get("v"), int | float):
            # Índice sin escala fija (la doc ve de -215 a 315): se lleva a -100..100 dentro del partido.
            bars.setdefault(int(p["m"]), round(float(p["v"]) / peak * 100, 1))
    return {
        "league_team_match_adv": team,
        "league_match_shot": shot_rows,
        "league_match_momentum": [{**base, "minute": m, "value": v} for m, v in sorted(bars.items())],
    }


def _period(minute: int) -> int:
    return 1 if minute <= 45 else 2 if minute <= 90 else 3 if minute <= 105 else 4


def incident_rows(
    payload: dict[str, Any], event: LeagueEvent, league_uid: str, names: dict[int, str]
) -> list[dict[str, Any]]:
    """Goles, tarjetas, cambios, VAR y penales errados de `/events/{id}/incidents/` con la forma de
    `league_match_event` (mismos `kind` que Promiedos)."""
    from sources.promiedos import player_key

    home, away = team_name(event.home), team_name(event.away)
    base = {
        "ext_id": f"bz{event.event_id}",
        "match_date": local_kickoff(event.kickoff, league_uid).date().isoformat(),
        "home_team": home,
        "away_team": away,
        "source": SOURCE,
    }
    goal = {"regular": "gol", "penalty": "penal", "ownGoal": "gol_en_contra"}
    card = {"yellow": "amarilla", "red": "roja", "yellowRed": "segunda_amarilla"}
    rows = []
    for i in payload.get("incidents") or []:
        kind, who, other = None, (i.get("player_id"), i.get("player")), (None, None)
        if i.get("type") == "goal":
            kind = goal.get(str(i.get("goal_type")), "gol")
        elif i.get("type") == "card" and not i.get("rescinded"):
            kind = card.get(str(i.get("card_type")))
        elif i.get("type") == "substitution":
            kind = "cambio"
            who, other = (
                (i.get("player_in_id"), i.get("player_in")),
                (i.get("player_out_id"), i.get("player_out")),
            )
        elif i.get("type") == "varDecision" and "goal" in str(i.get("decision", "")).lower():
            kind = "var_anulado"
        elif i.get("type") == "penalty_missed":
            kind = "penal_errado"
        if kind is None or not isinstance(i.get("minute"), int) or not isinstance(i.get("is_home"), bool):
            continue
        name = names.get(who[0]) or who[1]
        other_name = names.get(other[0]) or other[1]
        rows.append(
            {
                **base,
                "team": home if i["is_home"] else away,
                "minute": i["minute"],
                "added_minute": i.get("added_time") if isinstance(i.get("added_time"), int) else None,
                "period": _period(i["minute"]),
                "kind": kind,
                "player_name": name,
                "player_key": player_key(name) if name else None,
                "other_name": other_name,
                "other_key": player_key(other_name) if other_name else None,
            }
        )
    return rows


def _int(value: Any) -> int | None:
    return int(value) if isinstance(value, int | float) and not isinstance(value, bool) else None


def result_row(event: LeagueEvent, league_uid: str, season_year: int) -> dict[str, Any] | None:
    """Resultado del listado de partidos (`league_result`, fuente Bzzoiro: privado). None sin marcador."""
    d = event.data
    home_goals, away_goals = _int(d.get("home_score")), _int(d.get("away_score"))
    if home_goals is None or away_goals is None:
        return None
    return {
        "source": SOURCE,
        "ext_id": f"bz{event.event_id}",
        "season": season_year,
        "stage": d.get("round_label") or d.get("round_name") or None,
        "match_date": local_kickoff(event.kickoff, league_uid).date().isoformat(),
        "home_team": team_name(event.home),
        "away_team": team_name(event.away),
        "home_goals": home_goals,
        "away_goals": away_goals,
        "derby": d["is_local_derby"] if isinstance(d.get("is_local_derby"), bool) else None,
    }


def info_row(event: LeagueEvent, league_uid: str, lineups: dict[str, Any]) -> dict[str, Any]:
    """Contexto del partido (`league_match_info`): hora, DT, formaciones, descanso, penales, clima."""
    d = event.data
    sides = lineups.get("lineups") or {}
    pens = d.get("penalty_shootout") if isinstance(d.get("penalty_shootout"), dict) else {}
    weather = d.get("weather") if isinstance(d.get("weather"), dict) else {}

    def coach(key: str) -> str | None:
        c = d.get(key)
        return c.get("name") if isinstance(c, dict) else None

    return {
        "ext_id": f"bz{event.event_id}",
        "match_date": local_kickoff(event.kickoff, league_uid).date().isoformat(),
        "home_team": team_name(event.home),
        "away_team": team_name(event.away),
        "kickoff": local_kickoff(event.kickoff, league_uid).strftime("%H:%M"),
        "stadium": None,
        "capacity": None,
        "city": None,
        "referee": None,
        "home_coach": coach("home_coach"),
        "away_coach": coach("away_coach"),
        "home_formation": (sides.get("home") or {}).get("formation") or None,
        "away_formation": (sides.get("away") or {}).get("formation") or None,
        "ht_home_goals": _int(d.get("home_score_ht")),
        "ht_away_goals": _int(d.get("away_score_ht")),
        "extra_time": d.get("extra_time_score") is not None if "extra_time_score" in d else None,
        "pen_home": _int(pens.get("home")),
        "pen_away": _int(pens.get("away")),
        "temperature_c": _number(weather.get("temperature_c")),
        "rain_mm": None,
        "attendance": _int(d.get("attendance")),
        "derby": d["is_local_derby"] if isinstance(d.get("is_local_derby"), bool) else None,
        "source": SOURCE,
    }


POSITION_GROUPS = {"G": "Arquero", "D": "Defensor", "M": "Mediocampista", "F": "Delantero"}


def squad_rows(payload: dict[str, Any], club: str, today: date) -> list[dict[str, Any]]:
    """Plantel de `/teams/{id}/squad/` con la forma de `league_squad` (sin altura: la fuente no la da)."""
    from sources.promiedos import player_key

    rows = []
    for p in payload.get("players") or []:
        if not p.get("name"):
            continue
        try:
            born = date.fromisoformat(str(p.get("date_of_birth")))
        except ValueError:
            born = None
        age = (
            None
            if born is None
            else today.year - born.year - ((today.month, today.day) < (born.month, born.day))
        )
        rows.append(
            {
                "team_name": team_name(club),
                "player_name": p["name"],
                "player_key": player_key(p["name"]),
                "shirt": _int(p.get("jersey_number")),
                "position_group": POSITION_GROUPS.get(str(p.get("position"))),
                "birth_date": born.isoformat() if born else None,
                "age": age,
                "height_cm": None,
                "nationality": p.get("nationality") or None,
                "source": SOURCE,
            }
        )
    return rows


class BzzoiroClient:
    def __init__(self, api_key: str, cache_dir: Path = CACHE_DIR / SOURCE) -> None:
        self.api_key, self.cache_dir, self._last = api_key, cache_dir, 0.0

    def get(
        self, path: str, params: dict[str, Any] | None = None, cache_key: str | None = None
    ) -> dict[str, Any]:
        cache_file = self.cache_dir / f"{cache_key}.json" if cache_key else None
        if cache_file is not None and cache_file.exists():
            try:
                cached = json.loads(cache_file.read_text(encoding="utf-8"))
            except ValueError:  # archivo cortado (corrida interrumpida): se vuelve a pedir
                cached = None
            if isinstance(cached, dict):
                return cached
        wait = MIN_INTERVAL_SECONDS - (time.monotonic() - self._last)
        if wait > 0:
            time.sleep(wait)
        try:
            response = httpx.get(
                BASE_URL + path,
                params=params,
                headers={"Authorization": f"Token {self.api_key}", "User-Agent": USER_AGENT},
                timeout=60,
            )
        except httpx.HTTPError as exc:
            raise BzzoiroError(f"{path}: {type(exc).__name__}") from None
        self._last = time.monotonic()
        if response.status_code != 200:
            raise BzzoiroError(f"{path}: HTTP {response.status_code}")
        try:
            data = response.json()
        except ValueError:
            raise BzzoiroError(f"{path}: respuesta no JSON") from None
        if not isinstance(data, dict):
            raise BzzoiroError(f"{path}: respuesta inesperada")
        if cache_file is not None:
            cache_file.parent.mkdir(parents=True, exist_ok=True)
            cache_file.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        return data
