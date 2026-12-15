"""Temporadas de liga en Wikipedia en español (etapa 5j-7): resultados fecha por fecha.

Por qué esta fuente: Bolivia no está en Promiedos, Bzzoiro ni ScoutingStats, y la API de la FBF
publica muy pocos partidos de primera. El artículo de cada temporada en Wikipedia trae una tabla por
fecha (local, resultado, visitante, estadio, día y hora). Se lee el wikitexto con
`/wiki/<título>?action=raw`, que robots.txt permite; el contenido es CC BY-SA y se cita «Wikipedia».
Sirve igual para temporadas pasadas (etapa 9).
"""

from __future__ import annotations

import calendar
import re
import unicodedata
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

SOURCE = "wikipedia"
BASE_URL = "https://es.wikipedia.org"

MONTHS = {
    "enero": 1, "febrero": 2, "marzo": 3, "abril": 4, "mayo": 5, "junio": 6, "julio": 7,
    "agosto": 8, "septiembre": 9, "setiembre": 9, "octubre": 10, "noviembre": 11, "diciembre": 12,
}  # fmt: skip
TABLE_RE = re.compile(r"^\{\|(.*?)^\|\}", re.S | re.M)
ROUND_RE = re.compile(r"\bFecha\s+(\d+)\b")
SCORE_RE = re.compile(r"^(\d+)\s*[-–—−:]\s*(\d+)")
DATE_RE = re.compile(r"(\d{1,2})\s+de\s+([a-záéíóú]+)(?:\s+de\s+(\d{4}))?", re.I)
ROWSPAN_RE = re.compile(r"rowspan\s*=\s*\"?(\d+)", re.I)
COLSPAN_RE = re.compile(r"colspan\s*=\s*\"?(\d+)", re.I)


@dataclass(frozen=True)
class WikiGame:
    round: int | None
    match_date: date
    home_team: str
    away_team: str
    home_goals: int
    away_goals: int
    venue: str | None
    kickoff: str | None = None  # «HH:MM» hora local, si la tabla trae la columna «Hora»
    referee: str | None = None


@dataclass(frozen=True)
class WikiFixture:
    """Partido programado (sin resultado todavía) de las mismas tablas por fecha."""

    round: int | None
    match_date: date
    home_team: str
    away_team: str
    kickoff: str | None


def _norm(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", plain).strip().lower()


def _split_top(text: str, sep: str) -> list[str]:
    """Parte en `sep` fuera de [[…]] y {{…}} (los separadores internos son de enlaces y plantillas)."""
    parts, depth, start, i = [], 0, 0, 0
    while i < len(text):
        two = text[i : i + 2]
        if two in ("[[", "{{"):
            depth, i = depth + 1, i + 2
            continue
        if two in ("]]", "}}"):
            depth, i = max(depth - 1, 0), i + 2
            continue
        if depth == 0 and text.startswith(sep, i):
            parts.append(text[start:i])
            i += len(sep)
            start = i
            continue
        i += 1
    parts.append(text[start:])
    return parts


def clean(text: str) -> str:
    """Texto visible de una celda de wikitexto."""
    text = re.sub(r"<ref[^>]*/>|<ref[^>]*>.*?</ref>", "", text, flags=re.S)
    text = re.sub(r"\{\{(?:nowrap|small|nobr)\|([^{}]*)\}\}", r"\1", text, flags=re.I)
    text = re.sub(r"\{\{enlace roto\|1=\s*(\[[^\]]*\])[^{}]*\}\}", r"\1", text, flags=re.I)
    while "{{" in text and (stripped := re.sub(r"\{\{[^{}]*\}\}", "", text)) != text:
        text = stripped
    text = re.sub(r"\[\[(?:Archivo|File|Imagen|Image):[^\]]*\]\]", "", text, flags=re.I)
    text = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", text)
    text = re.sub(r"\[https?://\S+\s+([^\]]*)\]", r"\1", text)  # [url 1 – 2] → 1 – 2
    text = re.sub(r"<[^>]+>|'{2,}", "", text)
    return re.sub(r"\s+", " ", text).strip()


def _cell(raw: str) -> tuple[str, int, int]:
    """(texto, rowspan, colspan) de una celda: lo que va antes del primer «|» suelto son atributos."""
    parts = _split_top(raw, "|")
    # También «||1 - 0» (barra de más) y «bgcolor#def|…» (atributo mal escrito).
    is_attrs = len(parts) > 1 and ("=" in parts[0] or not parts[0].strip() or "bgcolor" in parts[0])
    attrs, content = (parts[0], "|".join(parts[1:])) if is_attrs else ("", raw)
    down, across = (int(m.group(1)) if m else 1 for m in (r.search(attrs) for r in (ROWSPAN_RE, COLSPAN_RE)))
    return clean(content), down, across


def table_rows(body: str) -> tuple[list[str], list[list[str]]]:
    """Encabezados (todas las celdas «!») y filas de datos con los rowspan y colspan ya repartidos."""
    headers: list[str] = []
    rows: list[list[str]] = []
    carry: dict[int, tuple[int, str]] = {}  # columna → (filas que faltan, valor)
    for chunk in re.split(r"^\|-.*$", body, flags=re.M):
        cells: list[tuple[str, int, int]] = []
        is_header = False
        for line in chunk.splitlines():
            if line.startswith("!"):
                is_header = True
                cells += [_cell(c) for c in _split_top(line[1:], "!!")]
            elif line.startswith("|") and not line.startswith(("|+", "|}")):
                cells += [_cell(c) for c in _split_top(line[1:], "||")]
        if not cells:
            continue
        if is_header:
            headers += [c for c, *_ in cells]
            continue
        row: list[str] = []
        # Tope de 30 columnas: un colspan mal escrito no arma una fila gigante.
        pending = iter([(text, down) for text, down, across in cells for _ in range(min(across, 30))])
        while True:
            col = len(row)
            if col in carry:
                left, value = carry.pop(col)
                if left > 1:
                    carry[col] = (left - 1, value)
                row.append(value)
                continue
            nxt = next(pending, None)
            if nxt is None:
                break
            value, span = nxt
            if span > 1:
                carry[col] = (span - 1, value)
            row.append(value)
        rows.append(row)
    return headers, rows


def _date(text: str, season_year: int) -> date | None:
    m = DATE_RE.search(text)
    month = MONTHS.get(_norm(m.group(2))) if m else None
    if not m or month is None:
        return None
    try:
        return date(int(m.group(3) or season_year), month, int(m.group(1)))
    except ValueError:
        return None


GROUP_COLS = {"serie", "grupo", "zona"}
# Chile rotula «Visita» y Paraguay «Día» lo que las demás ligas llaman «Visitante» y «Fecha».
COLUMN_ALIASES = {
    "visita": "visitante", "dia": "fecha", "equipo local": "local", "equipo visitante": "visitante",
    "equipo 1": "local", "equipo 2": "visitante",
}  # fmt: skip
ROLL_DAYS = 120  # una fecha del torneo tan anterior a la previa ya es del año siguiente
HOUR_RE = re.compile(r"\b([01]?\d|2[0-3])[:.]([0-5]\d)\b")


def _round_rows(
    wikitext: str, season_year: int, after: date | None = None
) -> list[tuple[int | None, date, dict[str, str]]]:
    """(fecha del torneo, día, celdas por columna) de cada fila de las tablas por fecha (columnas
    Local, Resultado, Visitante y Fecha; Estadio, Hora y Árbitro si están). `after`: día desde el que
    sigue el torneo; con él, un día sin año muy anterior a la fecha previa es del año siguiente."""
    out = []
    for table in TABLE_RE.finditer(wikitext):
        headers, rows = table_rows(table.group(1))
        names = [COLUMN_ALIASES.get(n, n) for n in map(_norm, headers)]
        # Lo anterior a «Local» es el título de la tabla («Fecha 3»), salvo la columna del grupo.
        start = names.index("local") if "local" in names else len(names)
        before = names[start - 1] if start else None
        wider = bool(rows) and len(rows[0]) > len(names) - start  # columna sin título antes de «Local»
        start -= before in GROUP_COLS or (before == "" and wider)
        cols = names[start:]
        if not {"local", "resultado", "visitante", "fecha"} <= set(cols):
            continue
        path = _heading_path(wikitext, table.start())
        title = ROUND_RE.search(" ".join(headers)) or ROUND_RE.search(path[-1] if path else "")
        days = []
        need = max(cols.index(n) for n in ("local", "resultado", "visitante", "fecha"))
        for row in rows:
            day = _date(row[cols.index("fecha")], season_year) if len(row) > need else None
            if day is not None:
                explicit = re.search(r"\d{4}", row[cols.index("fecha")])
                if after and not explicit and (after - day).days > ROLL_DAYS:
                    day += timedelta(days=366 if calendar.isleap(day.year + (day.month > 2)) else 365)
                days.append(day)
                cells = {c: row[i] for i, c in enumerate(cols) if i < len(row)}
                out.append((int(title.group(1)) if title else None, day, cells))
        if after and days:
            after = sorted(days)[len(days) // 2]
    return out


def _hour(text: str | None) -> str | None:
    m = HOUR_RE.search(text or "")
    return f"{int(m.group(1)):02d}:{m.group(2)}" if m else None


def parse_games(wikitext: str, season_year: int, after: date | None = None) -> list[WikiGame]:
    """Partidos jugados de las tablas por fecha, con estadio, hora y árbitro si la tabla los trae.
    `after` activa el paso al año siguiente (ver `_round_rows`)."""
    games = []
    for rnd, day, cells in _round_rows(wikitext, season_year, after):
        score = SCORE_RE.match(cells["resultado"])
        if not score:
            continue  # sin jugar o suspendido
        games.append(
            WikiGame(
                round=rnd,
                match_date=day,
                home_team=cells["local"],
                away_team=cells["visitante"],
                home_goals=int(score.group(1)),
                away_goals=int(score.group(2)),
                venue=cells.get("estadio") or None,
                kickoff=_hour(cells.get("hora")),
                referee=cells.get("arbitro") or None,
            )
        )
    return games


def parse_fixtures(wikitext: str, season_year: int, today: date) -> list[WikiFixture]:
    """Partidos de hoy en adelante todavía sin resultado (el próximo rival del escenario inicial)."""
    return [
        WikiFixture(
            round=rnd,
            match_date=day,
            home_team=cells["local"],
            away_team=cells["visitante"],
            kickoff=_hour(cells.get("hora")),
        )
        for rnd, day, cells in _round_rows(wikitext, season_year)
        if day >= today and not SCORE_RE.match(cells["resultado"]) and cells["local"] and cells["visitante"]
    ]


def _first_table_after(wikitext: str, headings: set[str]) -> str | None:
    """Cuerpo de la primera tabla de la sección con alguno de esos títulos (en minúsculas, sin tildes)."""
    # Sin comentarios: hay tablas que cierran con « -->|}» (la última fila comentada).
    wikitext = re.sub(r"^\s+\|\}", "|}", re.sub(r"<!--.*?-->", "", wikitext, flags=re.S), flags=re.M)
    for m in HEADING_RE.finditer(wikitext):
        if _norm(clean(m.group(2))) in headings:
            found = TABLE_RE.search(wikitext, m.end())
            nxt = HEADING_RE.search(wikitext, m.end())
            if found and (nxt is None or found.start() < nxt.start()):
                return found.group(1)
    return None


CLUB_COLS = {"equipo", "club", "team"}
CITY_COLS = {"ciudad", "city", "location", "localidad"}
STADIUM_COLS = {"estadio", "estadio local", "stadium", "venue", "home ground"}
CAPACITY_COLS = {"capacidad", "aforo", "capacity"}


def parse_clubs(wikitext: str) -> dict[str, dict[str, Any]]:
    """Ciudad, estadio y capacidad de cada club de la tabla de equipos participantes (es o en)."""
    wikitext = re.sub(r"\{\{formatnum2?\|([\d.,]+)\}\}", r"\1", wikitext)  # «{{formatnum2|9100}}»
    for body in TABLE_RE.findall(wikitext):
        headers, rows = table_rows(body)
        names = [_norm(h) for h in headers]
        pick = {
            key: next((i for i, n in enumerate(names) if n in options), None)
            for key, options in (
                ("team", CLUB_COLS),
                ("city", CITY_COLS),
                ("stadium", STADIUM_COLS),
                ("capacity", CAPACITY_COLS),
            )
        }
        if None in (pick["team"], pick["city"], pick["stadium"]):
            continue
        out: dict[str, dict[str, Any]] = {}
        for row in rows:
            # Las plantillas de varias líneas («lista desplegable») suman celdas al final: sobran.
            if len(row) <= max(i for i in pick.values() if i is not None) or not row[pick["team"]]:  # type: ignore[index]
                continue
            cap_col = pick["capacity"]
            digits = re.sub(r"\D", "", row[cap_col].split("(")[0]) if cap_col is not None else ""
            out[row[pick["team"]]] = {  # type: ignore[index]
                "city": row[pick["city"]] or None,  # type: ignore[index]
                "stadium": row[pick["stadium"]] or None,  # type: ignore[index]
                "capacity": int(digits) if digits and 0 < int(digits) <= 200_000 else None,
            }
        if out:
            return out
    return {}


# Secciones de rankings de jugadores → clave del ranking (las mismas que los de Promiedos).
LEADER_SECTIONS = {
    "goleadores": "goles",
    "maximos goleadores": "goles",
    "top goalscorers": "goles",
    "top scorers": "goles",
    "asistencias": "asistencias",
    "maximos asistidores": "asistencias",
    "maximos asistentes": "asistencias",
    "top assists": "asistencias",
}


def parse_leaders(wikitext: str) -> list[tuple[str, int, str, str, int]]:
    """(ranking, puesto, jugador, club, valor) de las tablas de goleadores y asistidores."""
    out = []
    for heading, stat in LEADER_SECTIONS.items():
        body = _first_table_after(wikitext, {heading})
        if body is None or any(r[0] == stat for r in out):
            continue
        headers, rows = table_rows(body)
        names = [_norm(h) for h in headers]
        player = next((i for i, n in enumerate(names) if n in {"jugador", "player"}), None)
        team = next((i for i, n in enumerate(names) if n in {"equipo", "club", "team"}), None)
        if player is None or team is None:
            continue
        found = []
        for row in rows:
            # El valor es el primer número después del club (la columna puede no tener título).
            value = next((int(c) for c in row[max(player, team) + 1 :] if c.isdigit()), None)
            if len(row) > max(player, team) and row[player] and value is not None:
                found.append((row[player], row[team], value))
        for name, club, value in found:
            out.append((stat, 1 + sum(1 for *_, v in found if v > value), name, club, value))
    return out


# --- Tablas oficiales de la Wikipedia en inglés (módulo «Sports table», etapa 5j-12) ---------------
# Perú, Venezuela y Brasil B no tienen tabla en Promiedos ni resultados por fecha en la Wikipedia en
# español; el artículo en inglés de cada temporada trae la tabla con victorias, empates, derrotas,
# goles y descuentos de puntos (`adjust_points_X`), copiada de la web oficial de cada liga.
EN_BASE_URL = "https://en.wikipedia.org"
SPORTS_TABLE_RE = re.compile(r"\{\{\s*#invoke:\s*Sports table\s*\|", re.I)
HEADING_RE = re.compile(r"^(=+)\s*(.*?)\s*\1\s*$", re.M)
# Títulos de sección que no dicen de qué tabla se trata.
GENERIC_HEADINGS = {"standings", "league table", "table", "results"}
# Nombres de tabla en castellano para la web (el resto del título queda como está: «Apertura»).
TABLE_WORDS = {
    "Aggregate table": "Tabla acumulada",
    "Regular stage": "Fase regular",
    "Final stages": "Fase final",
    "First stage": "Primera fase",
    "Second stage": "Segunda fase",
    "Group": "Grupo",
}


@dataclass(frozen=True)
class WikiStanding:
    table_name: str
    rank: int
    team_name: str
    won: int
    drawn: int
    lost: int
    goals_for: int
    goals_against: int
    points: int


def _template_body(text: str, start: int) -> str:
    """Contenido de la plantilla que abre en `start` («{{»), con las llaves internas balanceadas."""
    depth, i = 0, start
    while i < len(text) - 1:
        if text.startswith("{{", i):
            depth, i = depth + 1, i + 2
        elif text.startswith("}}", i):
            depth, i = depth - 1, i + 2
            if depth == 0:
                return text[start + 2 : i - 2]
        else:
            i += 1
    return text[start + 2 :]


def _int(value: str | None) -> int | None:
    m = re.match(r"\s*([+−-]?\d+)", (value or "").replace("−", "-"))
    return int(m.group(1)) if m else None


def _heading_path(text: str, end: int) -> list[str]:
    """Títulos de las secciones que contienen la posición `end`, del más general al más chico."""
    path: dict[int, str] = {}
    for m in HEADING_RE.finditer(text, 0, end):
        level = len(m.group(1))
        path = {k: v for k, v in path.items() if k < level} | {level: clean(m.group(2))}
    return [path[k] for k in sorted(path)]


def parse_sports_tables(wikitext: str) -> list[WikiStanding]:
    """Todas las tablas «Sports table» con resultados cargados; las de grupos sin `win_` se saltean."""
    text = re.sub(r"<!--.*?-->", "", wikitext, flags=re.S)
    rows: list[WikiStanding] = []
    for m in SPORTS_TABLE_RE.finditer(text):
        params: dict[str, str] = {}
        for part in _split_top(_template_body(text, m.start()), "|")[1:]:
            key, sep, value = part.partition("=")
            if sep:
                params[key.strip()] = value.strip()
        # El orden viene en `team_order=A, B, …` o en `team1=A |team2=B …` (Brasil B).
        numbered = sorted((int(k[4:]), v) for k, v in params.items() if re.fullmatch(r"team\d+", k))
        order = (
            params.get("team_order", "").split(",") if "team_order" in params else [v for _, v in numbered]
        )
        codes = [c.strip() for c in order if c.strip()]
        if not codes or not any(f"win_{c}" in params for c in codes):
            continue
        path = [h for h in _heading_path(text, m.start()) if h.lower() not in GENERIC_HEADINGS]
        name = clean(params.get("section", "")) or " · ".join(path[-2:]) or "Tabla general"
        for en, es in TABLE_WORDS.items():
            name = name.replace(en, es)
        win_points = _int(params.get("win_points")) or 3
        for rank, code in enumerate(codes, start=1):
            w, d, lo, gf, ga = (
                _int(params.get(f"{k}_{code}")) or 0 for k in ("win", "draw", "loss", "gf", "ga")
            )
            extra = (_int(params.get(f"adjust_points_{code}")) or 0) + (
                _int(params.get(f"startpoints_{code}")) or 0
            )
            rows.append(
                WikiStanding(
                    table_name=name,
                    rank=rank,
                    team_name=clean(params.get(f"name_{code}", "")) or code,
                    won=w,
                    drawn=d,
                    lost=lo,
                    goals_for=gf,
                    goals_against=ga,
                    points=win_points * w + d + extra,
                )
            )
    return rows
