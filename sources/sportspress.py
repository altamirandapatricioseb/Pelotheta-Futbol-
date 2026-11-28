"""Sitios WordPress con el plugin SportsPress (API REST pública `/wp-json/sportspress/v2`), etapa 6c.

Venezuela: `comunidadfutve.com` publica los partidos de la Liga FUTVE 2026 con fecha y resultado
(la web oficial, `ligafutve.org`, dejó de cargarlos en 2025 y solo actualiza las tablas). Su robots.txt
permite la API y no publica términos de uso: se toman solo resultados (hechos) y se cita la fuente.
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


def parse_events(
    events: list[dict[str, Any]], teams: dict[int, str], leagues: dict[int, str]
) -> list[tuple[str, WikiGame]]:
    """(fase, partido) de los eventos jugados de esas ligas; los que no tienen goles cargados se saltean."""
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
        games.append(
            (
                phase,
                WikiGame(
                    round=None,
                    match_date=date.fromisoformat(str(e["date"])[:10]),
                    home_team=teams[ids[0]],
                    away_team=teams[ids[1]],
                    home_goals=int(goals[0]),
                    away_goals=int(goals[1]),
                    venue=None,
                ),
            )
        )
    return games
