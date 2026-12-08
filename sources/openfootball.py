"""OpenFootball (`github.com/openfootball/south-america`, CC0): resultados de temporadas pasadas (etapa 7).

Archivos de texto en formato Football.TXT, uno por liga y temporada:

    ▪ Apertura, Matchday 2
      Fri Jan 31 2025
        19:30  Santa Fe                v Deportes Tolima          0-0
               Once Caldas             v Fortaleza FC             2-1 (1-1)

La fecha sin año toma el del último encabezado que lo trajo. Se usan solo los archivos completos (ver
`FILES`): hay temporadas cargadas a medias (Paraguay 2025 trae 138 partidos, Série B 2025 57 de 380
aunque el encabezado diga 380). `complete` lo vuelve a mirar en cada corrida.
"""

from __future__ import annotations

import re
from datetime import date, datetime

from sources.wikipedia_league import WikiGame

SOURCE = "openfootball"
BASE_URL = "https://raw.githubusercontent.com/openfootball/south-america/master"

# Liga del sistema → (carpeta, sufijo, temporadas con el archivo completo), revisado el 8-dic-2026.
FILES: dict[str, tuple[str, str, range]] = {
    "bra-serie-a": ("brazil", "br1", range(2018, 2026)),
    "bra-serie-b": ("brazil", "br2", range(2018, 2025)),  # 2025: 57 de 380
    "col-primera-a": ("colombia", "co1", range(2023, 2025)),  # 2025: 167 partidos, a medias
    "csa-copa-libertadores": ("copa-libertadores", "copal", range(2014, 2026)),
    "csa-copa-sudamericana": ("copa-libertadores", "copas", range(2014, 2026)),
}

ROUND_RE = re.compile(r"^▪\s*(?:(?P<phase>[^,]+),\s*)?(?:Matchday|Round)\s+(?P<n>\d+)")
# Otros encabezados (copas): «▪ Gruppe 3», «▪ Round of 16», «▪ Final».
HEADING_RE = re.compile(r"^▪\s*(?P<title>\S.*?)\s*$")
HEADINGS = {
    "Round of 16": "Octavos de final",
    "Quarterfinals": "Cuartos de final",
    "Quarter-finals": "Cuartos de final",
    "Semifinals": "Semifinales",
    "Semi-finals": "Semifinales",
    "Final": "Final",
    "Playoffs": "Repechaje",
    "Qualifying": "Fase previa",
    "Preliminary round": "Fase preliminar",
    "Group": "Fase de grupos",
}
GROUP_RE = re.compile(r"^(?:Gruppe|Group)\s+(\w+)$")
COUNTRY_RE = re.compile(r"\s+\([A-Z]{3}\)$")  # «Delfín SC (ECU)» en las copas
DAY_RE = re.compile(
    r"^\s+[A-Z][a-z]{2}\s+(?P<mon>[A-Z][a-z]{2})\s+(?P<day>\d{1,2})(?:\s+(?P<year>\d{4}))?\s*$"
)
GAME_RE = re.compile(
    r"^\s+(?:(?P<hour>\d\d:\d\d)\s+)?(?P<home>\S.*?)\s+v\s+(?P<away>\S.*?)\s+(?P<hg>\d+)-(?P<ag>\d+)\b"
)


def url_of(league_uid: str, year: int) -> str | None:
    """Dirección del archivo de esa liga y temporada; None si OpenFootball no la tiene completa."""
    folder, suffix, years = FILES.get(league_uid, ("", "", range(0)))
    return f"{BASE_URL}/{folder}/{year}_{suffix}.txt" if year in years else None


def parse(text: str, year: int) -> list[tuple[str | None, WikiGame]]:
    """(fase, partido) de cada resultado del archivo. Los partidos sin marcador se saltean."""
    games: list[tuple[str | None, WikiGame]] = []
    phase: str | None = None
    rnd: int | None = None
    day: date | None = None
    for line in text.splitlines():
        if m := ROUND_RE.match(line):
            phase, rnd = m["phase"], int(m["n"])
        elif m := HEADING_RE.match(line):
            title = m["title"].removeprefix("Finals, ")  # «Finals, Round of 16» en algunos años
            g = GROUP_RE.match(title)
            phase, rnd = (f"Grupo {g[1]}" if g else HEADINGS.get(title, title)), None
        elif m := DAY_RE.match(line):
            year = int(m["year"] or year)
            new = datetime.strptime(f"{m['day']} {m['mon']} {year}", "%d %b %Y").date()
            # «Mon Jan 1» tras diciembre. Solo de fin a principio de año: las copas van por grupo, no en
            # orden de fecha (Libertadores 2020 vuelve de septiembre a marzo).
            if not m["year"] and day is not None and day.month >= 11 and new.month <= 2:
                year += 1
                new = new.replace(year=year)
            day = new
        elif (m := GAME_RE.match(line)) and day is not None:
            games.append(
                (
                    phase,
                    WikiGame(
                        round=rnd,
                        match_date=day,
                        home_team=COUNTRY_RE.sub("", m["home"]),
                        away_team=COUNTRY_RE.sub("", m["away"]),
                        home_goals=int(m["hg"]),
                        away_goals=int(m["ag"]),
                        venue=None,
                        kickoff=m["hour"],
                    ),
                )
            )
    return games


HEADER_RE = re.compile(r"^#\s*Matches\s+(\d+)", re.M)


def complete(text: str, games: list[tuple[str | None, WikiGame]]) -> bool:
    """True si trae todos los partidos que anuncia su encabezado (o no anuncia ninguno)."""
    m = HEADER_RE.search(text)
    return m is None or len(games) >= int(m[1])
