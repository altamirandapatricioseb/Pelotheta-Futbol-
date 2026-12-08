"""futbol-argentino-data (`github.com/rhinoah/futbol-argentino-data`): resultados argentinos pasados.

Un CSV por año (`data/partidos-AAAA.csv`) con todos los torneos de AFA. Los datos son CC BY-SA 4.0 porque
salen de Wikipedia en español; la columna `source` dice de qué página. Las filas que además toman algo de
RSSSF o de worldfootball (`source` con « + ») no se usan: sus condiciones no son Creative Commons y RSSSF
pide permiso para publicar en bloque (docs/plan-escala-conmebol.md, sección 6).
"""

from __future__ import annotations

import csv
import io
import re
from datetime import date

from sources.wikipedia_league import WikiGame

SOURCE = "futbol_argentino_data"
BASE_URL = "https://raw.githubusercontent.com/rhinoah/futbol-argentino-data/main/data"
FIRST_YEAR = 1985
# Una temporada con más de esta parte de filas de RSSSF o worldfootball sale incompleta: no se usa.
MAX_MISSING = 0.02

# Torneo del CSV (comienzo del nombre) → liga del sistema. «Copa de la Liga» la juegan los de Primera y
# suma a la tabla anual. El Argentino A fue la tercera categoría del interior hasta 2014, cuando lo
# reemplazó el Federal A.
LEAGUES = {
    "Primera Division": "arg-liga-profesional-argentina",
    "Copa de la Liga": "arg-liga-profesional-argentina",
    "Primera Nacional": "arg-primera-nacional",
    "Primera B": "arg-primera-b",
    "Torneo Federal A": "arg-federal-a",
    "Torneo Argentino A": "arg-federal-a",
}
SKIPPED_STATUS = {"suspendido", "no disputado"}


def url_of(year: int) -> str:
    return f"{BASE_URL}/partidos-{year}.csv"


def league_of(tournament: str) -> str | None:
    # «Primera B» no debe tomar «Primera B Nacional»: se compara la palabra entera.
    return next(
        (uid for name, uid in LEAGUES.items() if re.match(rf"{re.escape(name)}(\s*-|$)", tournament)), None
    )


def parse(text: str, league_uid: str) -> list[tuple[str | None, WikiGame]]:
    """(fase, partido) de esa liga: solo filas tomadas enteras de Wikipedia y jugadas. Vacío si a la
    temporada le faltan más de `MAX_MISSING` de sus filas por venir de otra fuente (la tabla saldría mal)."""
    games: list[tuple[str | None, WikiGame]] = []
    rows = [r for r in csv.DictReader(io.StringIO(text)) if league_of(r["tournament"]) == league_uid]
    other = sum(1 for r in rows if " + " in r["source"] or "wikipedia" not in r["source"])
    if other > MAX_MISSING * len(rows):
        return []
    for row in rows:
        if " + " in row["source"] or "wikipedia" not in row["source"]:
            continue
        if row["status"] in SKIPPED_STATUS or not (
            row["home_score"].isdigit() and row["away_score"].isdigit()
        ):
            continue
        n = re.fullmatch(r"Fecha (\d+)", row["matchday"])
        # «Primera Division - Apertura» → «Apertura»; la zona y la ronda de eliminación van en la fase.
        torneo = row["tournament"].split(" - ", 1)[1] if " - " in row["tournament"] else row["tournament"]
        parts = [torneo, row["group"], None if n else row["matchday"]]
        games.append(
            (
                " · ".join(p for p in parts if p) or None,
                WikiGame(
                    round=int(n[1]) if n else None,
                    match_date=date.fromisoformat(row["date"]),
                    home_team=row["home_team"],
                    away_team=row["away_team"],
                    home_goals=int(row["home_score"]),
                    away_goals=int(row["away_score"]),
                    venue=row["venue"] or None,
                    kickoff=row["time"] or None,
                ),
            )
        )
    return games
