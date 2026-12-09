"""Partidos con goleadores de Wikipedia (`{{Partido}}` en español, `{{football box}}` en inglés), para
temporadas pasadas.

Por qué: antes de 2018 no hay fuente abierta con estadísticas por jugador. Los artículos de liga de
Wikipedia, y sobre todo sus anexos «… - Resultados», traen cada partido en una caja `{{Partido}}` con los
goles de cada lado (`goleslocal`, `golesvisita`), el jugador enlazado a su artículo (nombre completo) y el
minuto. Se lee el wikitexto con `?action=raw`, que robots.txt permite; el contenido es CC BY-SA y se cita
«Wikipedia». Un gol en contra va en la lista del equipo beneficiado: se le cuenta al jugador del otro.
"""

from __future__ import annotations

import contextlib
import re
from dataclasses import dataclass, field
from datetime import date

from sources.wikipedia_league import MONTHS

SOURCE = "wikipedia"

BOX_RE = re.compile(r"\{\{\s*[Pp]artidos?\s*\n?\|")  # {{Partido}}; en 2013-2014, {{Partidos}}
# Inglés (artículos de temporada de cada club): {{football box collapsible}}, {{footballbox}}…
EN_BOX_RE = re.compile(r"\{\{\s*[Ff]oot(?:ball)?\s?box(?:\s+collapsible)?\s*\n?\|")
EN_KEYS = {"team1": "local", "team2": "visita", "score": "resultado", "date": "fecha"}
EN_KEYS |= {"goals1": "goleslocal", "goals2": "golesvisita"}
EN_MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july",
             "august", "september", "october", "november", "december"], 1)}  # fmt: skip
EN_DATE_RE = re.compile(r"(?:(\d{1,2})\s+([A-Za-z]+)|([A-Za-z]+)\s+(\d{1,2}),?)\s+(\d{4})")
START_RE = re.compile(r"\{\{\s*(?:start date|dts)[^|]*\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})", re.I)
BR_RE = re.compile(r"<br\s*/?>|\n", re.I)
FIELD_RE = re.compile(r"^\|\s*([a-záéíóúñ0-9_]+)\s*=\s*(.*)$")
SCORE_RE = re.compile(r"(\d+)\s*[:–-]\s*(\d+)")
DATE_RE = re.compile(r"(\d{1,2})\s+de\s+([a-záéíóú]+)(?:\s+de\s+(\d{4}))?", re.I)
FECHA_RE = re.compile(r"\{\{\s*fecha\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})\s*\|\s*(\d{4})", re.I)
LINK_RE = re.compile(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]")
GOAL_RE = re.compile(r"\{\{\s*(gol|penalti|penal|autogol|goal)\s*\|([^}]*)\}\}", re.I)
REDIRECT_RE = re.compile(r"^#REDIREC(?:CIÓN|T)\s*\[\[([^\]|#]+)", re.I)
# Plantillas que enlazan a un artículo principal o a un anexo: {{AP|Anexo:…}}, {{VT|…|…}}.
SEE_ALSO_RE = re.compile(r"\{\{\s*(?:AP|VT|AP2|Ver también|Artículo principal)\s*\|([^}]*)\}\}", re.I)


@dataclass(frozen=True)
class Goal:
    player: str
    minute: int | None
    kind: str  # gol, penal o autogol (en contra del equipo del jugador)


@dataclass(frozen=True)
class Box:
    match_date: date
    home: str
    away: str
    home_goals: int
    away_goals: int
    # Lado que se benefició de cada gol: "home" o "away".
    goals: list[tuple[str, Goal]] = field(default_factory=list)


def _template_end(text: str, start: int) -> int:
    depth, i = 0, start
    while i < len(text) - 1:
        pair = text[i : i + 2]
        if pair == "{{":
            depth, i = depth + 1, i + 2
            continue
        if pair == "}}":
            depth, i = depth - 1, i + 2
            if depth == 0:
                return i
            continue
        i += 1
    return len(text)


def _fields(body: str) -> dict[str, str]:
    out: dict[str, str] = {}
    key = None
    for line in body.splitlines():
        m = FIELD_RE.match(line.strip())
        if m:
            key = m[1].lower()
            out[key] = m[2]
        elif key is not None:
            out[key] += "\n" + line
    return out


def _club(text: str) -> str:
    m = LINK_RE.search(text)
    name = (m[2] or m[1]) if m else re.sub(r"\{\{[^}]*\}\}|'''?", "", text)
    return re.sub(r"<[^>]+>", "", name).strip()


def _player(text: str) -> str | None:
    m = LINK_RE.search(text)
    raw = m[1] if m else re.sub(r"\{\{.*", "", text)
    name = re.sub(r"\s*\([^)]*\)$", "", raw.strip(" *'\t"))  # «Juan Pérez (futbolista)»
    return name or None


def _minute(text: str) -> int | None:
    m = re.match(r"\s*(\d{1,3})", text.split("|")[0])
    return int(m[1]) if m else None


def _en_goals(who: str, args: str) -> list[Goal]:
    """{{goal|8||48|p}}: minuto y nota alternados (p, pen. = penal; o.g. = en contra)."""
    parts = args.split("|")
    out = []
    for minute, note in zip(parts[::2], [*parts[1::2], ""], strict=False):
        if not minute.strip():
            continue
        note = note.strip().lower().rstrip(".")
        kind = "penal" if note in ("p", "pen") else "autogol" if note in ("o.g", "og") else "gol"
        out.append(Goal(who, _minute(minute), kind))
    return out


def _goals(text: str) -> list[Goal]:
    out = []
    for line in BR_RE.split(text):
        found = GOAL_RE.findall(line)
        who = _player(line) if found else None
        if who is None:
            continue
        for kind, args in found:
            kind = kind.lower()
            if kind == "goal":
                out += _en_goals(who, args)
            else:
                out.append(Goal(who, _minute(args), "penal" if kind.startswith("penal") else kind))
    return out


def _date(text: str, season_year: int) -> date | None:
    if t := FECHA_RE.search(text):  # {{fecha|26|8|2016}}
        with contextlib.suppress(ValueError):
            return date(int(t[3]), int(t[2]), int(t[1]))
    if t := START_RE.search(text):  # {{Start date|2015|1|14}}
        with contextlib.suppress(ValueError):
            return date(int(t[1]), int(t[2]), int(t[3]))
    if (t := EN_DATE_RE.search(text)) and (month := EN_MONTHS.get((t[2] or t[3]).lower())):
        with contextlib.suppress(ValueError):  # «2 August 2000» o «January 14, 2015»
            return date(int(t[5]), month, int(t[1] or t[4]))
    m = DATE_RE.search(re.sub(r"\[\[|\]\]", "", text))
    month = MONTHS.get(m[2].lower()) if m else None
    if m is None or month is None:
        return None
    try:
        return date(int(m[3] or season_year), month, int(m[1]))
    except ValueError:
        return None


def parse_boxes(wikitext: str, season_year: int) -> list[Box]:
    """Cajas `{{Partido}}` (o, en inglés, `{{football box}}`) jugadas, con resultado, fecha y los goles
    de cada lado."""
    boxes = []
    starts = sorted([*BOX_RE.finditer(wikitext), *EN_BOX_RE.finditer(wikitext)], key=lambda m: m.start())
    for m in starts:
        raw = _fields(wikitext[m.start() + 2 : _template_end(wikitext, m.start()) - 2])
        f = {EN_KEYS.get(k, k): v for k, v in raw.items()}
        score = SCORE_RE.search(re.sub(r"\[\[[^\]]*\|([^\]]*)\]\]", r"\1", f.get("resultado", "")))
        when = _date(f.get("fecha", ""), season_year)
        if score is None or when is None or not f.get("local") or not f.get("visita"):
            continue
        goals = [("home", g) for g in _goals(f.get("goleslocal", ""))]
        goals += [("away", g) for g in _goals(f.get("golesvisita", ""))]
        boxes.append(Box(when, _club(f["local"]), _club(f["visita"]), int(score[1]), int(score[2]), goals))
    return boxes


def complete(box: Box) -> bool:
    """¿Están todos los goles del resultado? Una caja con goleadores a medias no se usa."""
    home = sum(1 for side, _ in box.goals if side == "home")
    return home == box.home_goals and len(box.goals) - home == box.away_goals


def redirect_target(wikitext: str) -> str | None:
    m = REDIRECT_RE.match(wikitext.strip())
    return m[1].strip() if m else None


def linked_annexes(wikitext: str) -> list[str]:
    """Anexos enlazados como artículo principal o «véase también» (donde suelen estar las cajas)."""
    out: list[str] = []
    for m in SEE_ALSO_RE.finditer(wikitext):
        for part in m[1].split("|"):
            title = part.strip()
            if title.startswith("Anexo:") and "=" not in title and title not in out:
                out.append(title)
    return out
