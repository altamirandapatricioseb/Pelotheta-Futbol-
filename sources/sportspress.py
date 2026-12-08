"""Sitios WordPress con el plugin SportsPress (API REST pública `/wp-json/sportspress/v2`), etapa 6c.

Venezuela: `comunidadfutve.com` publica los partidos de la Liga FUTVE 2026 con fecha y resultado
(la web oficial, `ligafutve.org`, dejó de cargarlos en 2025 y solo actualiza las tablas). Su robots.txt
permite la API y no publica términos de uso: se toman solo resultados, jornada, estadio y hora (hechos) y
se cita la fuente.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from sources.wikipedia_league import WikiGame

SOURCE = "comunidadfutve"
BASE_URL = "https://comunidadfutve.com/wp-json/sportspress/v2"


def phase_leagues(leagues: list[dict[str, Any]], season_year: int) -> dict[int, str]:
    """Ligas de primera de la temporada (Apertura y Clausura, con sus fases): id → nombre corto."""
    out = {}
    for lg in leagues:
        name = str(lg.get("name") or "")
        if str(season_year) not in name or re.search(r"futve 2|copa", name, re.I):
            continue
        if re.search(r"apertura|clausura", name, re.I):
            # «Cuadrangular A - Torneo Clausura 2026» → «Cuadrangular A - Clausura»
            out[int(lg["id"])] = re.sub(
                r"\s+", " ", name.replace("Torneo ", "").replace(str(season_year), "")
            ).strip()
    return out


JORNADA_RE = re.compile(r"\bJornada\s+(\d+)", re.I)


def parse_events(
    events: list[dict[str, Any]],
    teams: dict[int, str],
    leagues: dict[int, str],
    venues: dict[int, str] | None = None,
) -> list[tuple[str, WikiGame]]:
    """(fase, partido) de los eventos jugados de esas ligas; los que no tienen goles cargados se saltean.
    La jornada sale de `day` («Jornada 6 - Cuadrangular…»), el estadio de `venues` (id → nombre) y la hora
    local de `date` (la del país; `date_gmt` es la UTC)."""
    games = []
    for e in events:
        phase = next((leagues[lid] for lid in e.get("leagues") or [] if lid in leagues), None)
        ids = (e.get("teams") or [])[:2]
        results = e.get("results") or {}
        if phase is None or len(ids) != 2 or not all(i in teams for i in ids):
            continue
        goals = [str((results.get(str(i)) or {}).get("goals", "")).strip() for i in ids]
        if not all(g.isdigit() for g in goals):
            continue
        day = JORNADA_RE.search(str(e.get("day") or ""))
        venue = next((venues[v] for v in e.get("venues") or [] if v in (venues or {})), None)
        hour = str(e["date"])[11:16]
        games.append(
            (
                phase,
                WikiGame(
                    round=int(day.group(1)) if day else None,
                    match_date=date.fromisoformat(str(e["date"])[:10]),
                    home_team=teams[ids[0]],
                    away_team=teams[ids[1]],
                    home_goals=int(goals[0]),
                    away_goals=int(goals[1]),
                    venue=venue,
                    kickoff=hour if re.fullmatch(r"\d\d:\d\d", hour) else None,
                ),
            )
        )
    return games
