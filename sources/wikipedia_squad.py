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
