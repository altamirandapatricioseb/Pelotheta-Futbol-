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
from dataclasses import dataclass
from datetime import UTC, datetime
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
                LeagueEvent(int(e["id"]), kickoff, str(e.get("home_team")), str(e.get("away_team")))
            )
    return events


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
    people = lineup_people(lineups)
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
