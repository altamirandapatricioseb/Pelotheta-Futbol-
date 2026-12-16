"""Plantel de un club en su artículo de temporada en inglés (Wikipedia), con la forma de `league_squad`.

Los artículos «{año} {club} season» traen la plantilla como líneas `{{Fs player|no=…|nat=…|pos=…|name=…}}`
(número, nacionalidad, posición y nombre). No traen minutos ni partidos jugados: el plantel y los goles
(que salen de otra tabla del mismo artículo) son todo lo que la fuente tiene antes de 2018.

Licencia: Wikipedia, CC BY-SA. Se publica con la cita, como el resto de las fuentes de Wikipedia.
"""

from __future__ import annotations

import re
from typing import Any

from sources.promiedos import player_key

SOURCE = "wikipedia"
POSITION_GROUPS = {"GK": "Arquero", "DF": "Defensor", "MF": "Mediocampista", "FW": "Delantero"}
# Una línea por jugador. El cierre `}}` se busca al final de la línea: `{{sortname|…}}` adentro del nombre.
PLAYER_RE = re.compile(r"^\{\{Fs player\s*\|(.*)\}\}\s*$", re.MULTILINE)
NAME_LINK_RE = re.compile(r"\[\[(?:[^\]|]*\|)?([^\]]+)\]\]")


def _field(body: str, key: str) -> str | None:
    if (
        key == "name"
    ):  # el nombre puede llevar `|` (sortname, enlaces con alias): corre hasta el próximo campo
        m = re.search(r"name=(.*?)(?=\|(?:other|nat|pos|no)=|$)", body)
    else:
        m = re.search(rf"(?:^|\|)\s*{key}\s*=\s*([^|]*)", body)
    return m[1].strip() if m else None


def _name(raw: str | None) -> str | None:
    if not raw:
        return None
    if link := NAME_LINK_RE.search(raw):
        return link[1].strip()
    # {{sortname|Nombre|Apellido}} y textos sueltos
    sort = re.search(r"\{\{sortname\|([^|}]+)\|([^|}]+)", raw)
    name = f"{sort[1]} {sort[2]}" if sort else raw
    return re.sub(r"[{}']", "", name).strip() or None


def parse_squad(text: str, team_name: str) -> list[dict[str, Any]]:
    """Filas de `league_squad` de un artículo de temporada. Sin nombre o sin número, la línea no entra."""
    rows: dict[str, dict[str, Any]] = {}
    for m in PLAYER_RE.finditer(text):
        body = m[1]
        name = _name(_field(body, "name"))
        if not name:
            continue
        shirt = _field(body, "no")
        pos = (_field(body, "pos") or "").upper()
        rows.setdefault(
            name,
            {
                "team_name": team_name,
                "player_name": name,
                "player_key": player_key(name),
                "shirt": int(shirt) if shirt and shirt.isdigit() else None,
                "position_group": POSITION_GROUPS.get(pos),
                "birth_date": None,
                "age": None,
                "height_cm": None,
                "nationality": _field(body, "nat") or None,
                "source": SOURCE,
            },
        )
    return list(rows.values())


# Anexos en español («Anexo:Temporada {año} del {club}»): la plantilla es una tabla con N.º, nombre, posición
# (con rowspan: la celda sale una sola vez por grupo), edad `{{edad|día|mes|año}}`, goles y asistencias.
ES_POSITIONS = {
    "portero": "Arquero",
    "guardameta": "Arquero",
    "defensa": "Defensor",
    "defensor": "Defensor",
    "lateral": "Defensor",
    "central": "Defensor",
    "mediocampista": "Mediocampista",
    "centrocampista": "Mediocampista",
    "volante": "Mediocampista",
    "delantero": "Delantero",
    "atacante": "Delantero",
    "extremo": "Delantero",
}
ES_SQUAD_HEADING_RE = re.compile(r"^=== ?Plantilla[^=\n]*===\s*$", re.MULTILINE)
ES_EDAD_RE = re.compile(r"\{\{edad\|(\d{1,2})\|(\d{1,2})\|(\d{4})")
ES_ATTR_RE = re.compile(r'^\s*((?:[a-z]+\s*=\s*"?[^"|]*"?\s*)+)\|(?!\|)(.*)$', re.DOTALL)


def _es_cells(block: str) -> list[list[str]]:
    """Filas de una tabla wiki: cada una, la lista de celdas con sus atributos (`rowspan=…|`) quitados."""
    rows: list[list[str]] = []
    for raw_row in block.split("|-")[1:]:
        cells: list[str] = []
        for line in raw_row.splitlines():
            if line[:1] not in ("|", "!"):
                if cells and line.strip():
                    cells[-1] += " " + line.strip()
                continue
            content = line[1:]
            # varias celdas en una línea («| a || b»)
            parts = content.split("||") if line[0] == "|" and "||" in content else [content]
            for part in parts:
                attr = ES_ATTR_RE.match(part)
                cells.append(attr[2] if attr and "[[" not in attr[1] else part)
        rows.append(cells)
    return rows


def _es_name(cell: str) -> str | None:
    text = re.sub(r"\[\[Archivo:[^\]]*\]\]|\{\{[^{}]*\}\}|<[^>]+>", " ", cell)
    text = re.sub(r"'{2,}", "", text)
    for link in re.finditer(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", text):
        return (link[2] or link[1]).strip()
    text = re.sub(r"\s+", " ", text).strip()
    return text or None


ES_TEMPLATE_START = re.compile(r"\{\{Jugador de f")
ES_TEMPLATE_POS = {"POR": "Arquero", "DEF": "Defensor", "MED": "Mediocampista", "DEL": "Delantero"}
ES_KEY_END = r"(?=\|\s*[a-zA-Záéíóúñ]+\s*=|\}\}|$)"  # un valor corre hasta el próximo `|clave=` o el cierre


def _es_templates(text: str) -> list[str]:
    """Cuerpo de cada `{{Jugador de fútbol …}}`, con llaves anidadas (`{{edad|…}}`) y varias líneas."""
    bodies: list[str] = []
    for start in ES_TEMPLATE_START.finditer(text):
        depth, j = 0, start.start()
        while j < len(text):
            if text.startswith("{{", j):
                depth += 1
                j += 2
            elif text.startswith("}}", j):
                depth -= 1
                j += 2
                if depth == 0:
                    break
            else:
                j += 1
        bodies.append(text[start.end() : max(j - 2, start.end())])
    return bodies


def _es_field(body: str, *keys: str) -> str | None:
    for key in keys:
        if m := re.search(rf"(?:^|\|)\s*{key}\s*=\s*(.*?){ES_KEY_END}", body, re.DOTALL):
            return m[1].strip()
    return None


def parse_es_template(text: str, team_name: str, year: int) -> list[dict[str, Any]]:
    """Plantilla de un anexo en español con una `{{Jugador de fútbol|…}}` por jugador.

    Puede venir en varias líneas. Sin tabla ni «Plantilla completa»."""
    out: dict[str, dict[str, Any]] = {}
    for body in _es_templates(text):
        name = _name(_es_field(body, "name", "nombre"))
        if not name:
            continue
        shirt = _es_field(body, "no", "num")
        number = re.search(r"\d+", (shirt or "").replace("'", ""))
        edad = ES_EDAD_RE.search(body)
        birth = f"{edad[3]}-{int(edad[2]):02d}-{int(edad[1]):02d}" if edad else None
        out.setdefault(
            name,
            {
                "team_name": team_name,
                "player_name": name,
                "player_key": player_key(name),
                "shirt": int(number[0]) if number else None,
                "position_group": ES_TEMPLATE_POS.get((_es_field(body, "pos") or "").upper()),
                "birth_date": birth,
                "age": year - int(edad[3]) if edad else None,
                "height_cm": None,
                "nationality": _es_field(body, "nat", "nac") or None,
                "source": SOURCE,
            },
        )
    return list(out.values())


# Tabla sin encabezado de grupo: `| 25 || {{por}} || {{bandera|…}} || [[Nombre]] || …`, una fila por jugador.
ES_ROW_RE = re.compile(
    r"^\|\s*(\d+)\s*\|\|\s*\{\{(por|def|med|del)\}\}\s*\|\|[^\n]*?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]",
    re.MULTILINE | re.IGNORECASE,
)
ES_ROW_POS = {"por": "Arquero", "def": "Defensor", "med": "Mediocampista", "del": "Delantero"}


def parse_es_wikitable(text: str, team_name: str, year: int) -> list[dict[str, Any]]:
    """Plantilla en una tabla de una sola fila por jugador (número, posición, origen, nombre)."""
    out: dict[str, dict[str, Any]] = {}
    for m in ES_ROW_RE.finditer(text):
        name = _name(m[3])
        if not name:
            continue
        out.setdefault(
            name,
            {
                "team_name": team_name,
                "player_name": name,
                "player_key": player_key(name),
                "shirt": int(m[1]),
                "position_group": ES_ROW_POS[m[2].lower()],
                "birth_date": None,
                "age": None,
                "height_cm": None,
                "nationality": None,
                "source": SOURCE,
            },
        )
    return list(out.values())


def _es_position(cells: list[str]) -> str | None:
    """Posición de una fila: la primera celda de texto que la nombra, antes de la columna de edad."""
    for cell in cells:
        if "{{edad" in cell:
            return None
        visible = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]+)\]\]", r" \1 ", cell)  # texto visible del enlace
        words = re.findall(r"[a-záéíóúñ]+", re.sub(r"\{\{[^{}]*\}\}", " ", visible).lower())
        if pos := next((ES_POSITIONS[w] for w in words if w in ES_POSITIONS), None):
            return pos
    return None


def _es_table_squad(text: str, team_name: str, year: int) -> list[dict[str, Any]]:
    """Tabla de plantilla («=== Plantilla … ===»): N.º, nombre, (nacionalidad,) posición, edad."""
    heading = ES_SQUAD_HEADING_RE.search(text)
    if heading is None:
        return []
    end = text.find("|}", heading.start())
    block = text[heading.start() : end if end > 0 else None]
    out: dict[str, dict[str, Any]] = {}
    position: str | None = None
    for cells in _es_cells(block):
        if not cells or not re.search(r"\d", cells[0]):
            continue  # encabezado, o fila sin número
        number = re.search(r"\d+", re.sub(r"'''", "", cells[0]))
        if number is None:
            continue
        rest = cells[1:]
        name = _es_name(rest[0]) if rest else None
        if not name:
            continue
        # La posición sale una sola vez por grupo (rowspan): sin ella, la fila sigue al grupo anterior.
        position = _es_position(rest[1:]) or position
        edad = next((m for c in rest for m in [ES_EDAD_RE.search(c)] if m), None)
        birth = f"{edad[3]}-{int(edad[2]):02d}-{int(edad[1]):02d}" if edad else None
        age = year - int(edad[3]) if edad else None
        out.setdefault(
            name,
            {
                "team_name": team_name,
                "player_name": name,
                "player_key": player_key(name),
                "shirt": int(number[0]),
                "position_group": position,
                "birth_date": birth,
                "age": age,
                "height_cm": None,
                "nationality": None,
                "source": SOURCE,
            },
        )
    return list(out.values())


def parse_es_annex(text: str, team_name: str, year: int) -> list[dict[str, Any]]:
    """Plantilla de un anexo en español, en el primer formato que tenga filas: plantillas
    `{{Jugador de fútbol|…}}`, tabla «=== Plantilla … ===» o tabla de una fila por jugador."""
    return (
        parse_es_template(text, team_name, year)
        or _es_table_squad(text, team_name, year)
        or parse_es_wikitable(text, team_name, year)
    )
