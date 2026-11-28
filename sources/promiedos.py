"""Adaptador de Promiedos (fuente principal, ver docs/adr/0004-fuentes-y-boton-actualizar.md).

Qué hace:
- Lee solo páginas HTML públicas (equipo y partido). Los datos vienen en el JSON
  `__NEXT_DATA__` que Next.js deja en el HTML del servidor: no hace falta ejecutar JavaScript
  ni usar endpoints internos.
- Convierte cada partido jugado de Boca en registros del lote (`pipeline.models`).
- De los rivales guarda solo el equipo y su lado de cada evento: nunca nombres de jugadores
  rivales (minimización de datos personales).

Por qué los minutos se calculan acá y no en SQL: la fuente da el minuto de cada cambio y de
cada expulsión; con eso se arma entrada y salida de cada jugador una sola vez, y las vistas
solo restan. Los minutos de descuento no se suman (convención habitual: 90 por partido).
"""

from __future__ import annotations

import contextlib
import json
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any

from pipeline.models import (
    AbsenceRecord,
    CompetitionRecord,
    EventRecord,
    EventType,
    FormationRecord,
    LeagueLeaderRecord,
    LeagueResultRecord,
    LineupRecord,
    MatchRecord,
    MomentumRecord,
    PlayerRecord,
    PlayerStatRecord,
    ShotRecord,
    SquadRecord,
    StandingRecord,
    TeamRecord,
    TeamStatRecord,
)

SOURCE = "promiedos"
BASE_URL = "https://www.promiedos.com.ar"
BOCA_ID = "igg"
BOCA_TEAM_PATH = "/team/boca-juniors/igg"
AR_TZ = timezone(timedelta(hours=-3))  # Argentina no usa horario de verano desde 2009

NEXT_DATA_RE = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
MINUTE_RE = re.compile(r"^(\d{1,3})'(?:\+(\d{1,2}))?$")

# Códigos de evento de Promiedos. Se dedujeron conciliando eventos con el marcador final de
# 34 partidos (Fase 0): 1 y 3 suman goles; 5 y 6 sacan al jugador; 17 solo aparece en tandas.
# El 10 es el remate al palo (coincide uno a uno con los tiros «woodwork» de StrikerAPI) y se
# guarda como 'otro' con detalle 'palo'. El 7 no se pudo identificar: 'otro' con el código.
EVENT_TYPES: dict[int, EventType] = {
    1: "gol",
    3: "penal_convertido",
    4: "amarilla",
    5: "segunda_amarilla",
    6: "roja",
    9: "var",
    15: "cambio",
    17: "penal_fallado",
}
SENDING_OFF = {"segunda_amarilla", "roja"}
WOODWORK = 10
# Motivo de baja en Promiedos -> motivo interno.
ABSENCE_REASONS = {
    "Lesionado": "lesion",
    "Tarjeta Roja": "suspension_roja",
    "Tarjeta Amarilla": "suspension_amarillas",
    "En la Selección": "seleccion",
    "Motivo personal": "personal",
}
FORMATION_RE = re.compile(r"^\d(-\d){2,4}$")

# Estadísticas por equipo que se cargan (nombre en Promiedos -> clave interna).
STAT_KEYS = {
    "Total Remates": "shots_total",
    "Remates al arco": "shots_on_target",
    "Posesión": "possession_pct",
    "Ataques": "attacks",
    "Saques de falta": "free_kicks",
    "Saques de Esquina": "corners",
    "Fueras de Juego": "offsides",
    "Faltas": "fouls",
    "Tarjetas Amarillas": "yellow_cards",
    "Tarjetas Rojas": "red_cards",
}

POSITION_GROUPS = {"Arquero", "Defensor", "Mediocampista", "Delantero"}
# En el plantel la línea viene en plural («Arqueros»); en las alineaciones, en singular.
PLURAL_TO_GROUP = {f"{g}es" if g.endswith("r") else f"{g}s": g for g in POSITION_GROUPS}


def position_group(text: str | None) -> str | None:
    if text in POSITION_GROUPS:
        return text
    return PLURAL_TO_GROUP.get(text or "")


@dataclass(frozen=True)
class GameRef:
    """Partido de Boca encontrado en una página de equipo."""

    game_id: str
    url_name: str

    @property
    def path(self) -> str:
        return f"/game/{self.url_name}/{self.game_id}"


@dataclass
class ParsedGame:
    competition: CompetitionRecord
    teams: list[TeamRecord]
    match: MatchRecord
    players: list[PlayerRecord] = field(default_factory=list)
    lineups: list[LineupRecord] = field(default_factory=list)
    events: list[EventRecord] = field(default_factory=list)
    team_stats: list[TeamStatRecord] = field(default_factory=list)
    # Las estadísticas por jugador y las formaciones las completan también otras fuentes
    # (pipeline/enrich.py); los tiros llegan solo de StrikerAPI.
    player_stats: list[PlayerStatRecord] = field(default_factory=list)
    formations: list[FormationRecord] = field(default_factory=list)
    shots: list[ShotRecord] = field(default_factory=list)
    absences: list[AbsenceRecord] = field(default_factory=list)
    momentum: list[MomentumRecord] = field(default_factory=list)


# --- utilidades -------------------------------------------------------------------------


def next_data(html: str) -> dict[str, Any]:
    """Extrae `props.pageProps` del JSON `__NEXT_DATA__` de una página."""
    match = NEXT_DATA_RE.search(html)
    if match is None:
        raise ValueError("La página no trae __NEXT_DATA__ (¿cambió el sitio?)")
    data: dict[str, Any] = json.loads(match.group(1))["props"]["pageProps"]
    return data


def player_key(name: str) -> str:
    """Clave estable de un jugador: nombre sin tildes, en minúsculas y con espacios simples.

    Promiedos no publica ids de jugador, así que el nombre normalizado hace de id. Se usa en
    source_id_map para no duplicar al mismo jugador entre partidos.
    """
    decomposed = unicodedata.normalize("NFKD", name)
    plain = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(plain.lower().split())


def parse_minute(text: str) -> tuple[int, int | None]:
    """'45'+2' -> (45, 2); '94'' -> (94, None)."""
    match = MINUTE_RE.match(text.strip())
    if match is None:
        raise ValueError(f"Minuto con formato desconocido: {text!r}")
    added = match.group(2)
    return int(match.group(1)), int(added) if added else None


def period_for(stage_name: str, minute: int) -> int:
    """Tiempo del partido según el bloque de eventos de Promiedos (y el minuto como respaldo)."""
    if stage_name == "Entretiempo":
        return 1
    if stage_name == "Fin de los 90 minutos":
        return 2
    if minute <= 45:
        return 1
    if minute <= 90:
        return 2
    return 3 if minute <= 105 else 4


def parse_height(text: str | None) -> int | None:
    """'1.91' -> 191. Valores fuera de rango humano se descartan (la fuente a veces trae 0)."""
    try:
        cm = round(float(text or "") * 100)
    except ValueError:
        return None
    return cm if 140 <= cm <= 220 else None


def parse_birthdate(text: str | None) -> date | None:
    try:
        return datetime.strptime(text or "", "%d/%m/%Y").date()
    except ValueError:
        return None


def competition_kind(name: str) -> str:
    lowered = name.lower()
    if "amistoso" in lowered:
        return "amistoso"
    if "conmebol" in lowered or "libertadores" in lowered or "sudamericana" in lowered:
        return "copa_internacional"
    if "copa" in lowered:
        return "copa_nacional"
    return "liga"


def competition_code(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", player_key(name)).strip("_")


SORT_ORDER = {"liga": 10, "copa_internacional": 20, "copa_nacional": 30, "amistoso": 90}


def team_record(team: dict[str, Any]) -> TeamRecord:
    return TeamRecord(
        source_id=team["id"],
        name=team["name"],
        short_name=team.get("short_name"),
        country=team.get("country_id"),
        is_boca=team["id"] == BOCA_ID,
    )


def _info(game: dict[str, Any], label: str) -> str | None:
    for item in game.get("game_info") or []:
        if item.get("name") == label:
            value = str(item.get("value") or "").strip()
            return value or None
    return None


def _stat_value(text: str) -> float | None:
    try:
        return float(text.replace("%", "").replace(",", ".").strip())
    except ValueError:
        return None


# --- partido ----------------------------------------------------------------------------


def parse_player_lines(game: dict[str, Any]) -> list[dict[str, Any]]:
    """Una fila por jugador que jugó, de los dos equipos (etapa 6): titular, minutos, goles,
    asistencias y tarjetas, desde la alineación y los eventos. Promiedos permite compartirlo."""
    teams = (game.get("teams") or [])[:2]
    stages = game.get("events") or []
    end_minute = 120 if any(s.get("name") == "Suplementario" for s in stages) else 90
    sub_in: dict[tuple[int, str], int] = {}
    sub_out: dict[tuple[int, str], int] = {}
    sent_off: dict[tuple[int, str], int] = {}
    count: dict[tuple[int, str], dict[str, int]] = {}
    for stage in stages:
        if stage.get("is_penalties_stage"):
            continue  # la tanda no suma goles ni minutos
        for row in stage.get("rows") or []:
            for ev in row.get("events") or []:
                kind = EVENT_TYPES.get(ev.get("type"), "otro")
                texts = [player_key(t) for t in ev.get("texts") or []]
                side = ev.get("team")
                if kind in ("var", "otro") or not texts or side not in (1, 2):
                    continue
                minute, _ = parse_minute(ev["time"])
                main, related = texts[0], texts[1] if len(texts) > 1 else None
                if kind == "cambio" and related:
                    sub_in[(side, main)], sub_out[(side, related)] = minute, minute
                    continue
                if kind in SENDING_OFF:
                    sent_off[(side, main)] = minute
                stat = {"gol": "goals", "penal_convertido": "goals", "amarilla": "yellow_card"}.get(kind)
                stat = stat or ("red_card" if kind in SENDING_OFF else None)
                if stat:
                    c = count.setdefault((side, main), {})
                    c[stat] = c.get(stat, 0) + 1
                if kind == "gol" and related:
                    c = count.setdefault((side, related), {})
                    c["goal_assist"] = c.get("goal_assist", 0) + 1
    rows = []
    for lineup in ((game.get("players") or {}).get("lineups") or {}).get("teams") or []:
        side = lineup.get("team_num")
        if side not in (1, 2) or len(teams) < side:
            continue
        for started, group in ((True, lineup.get("starting") or []), (False, lineup.get("bench") or [])):
            for p in group:
                if not p.get("name"):
                    continue
                key = player_key(p["name"])
                minute_in = 0 if started else sub_in.get((side, key))
                if minute_in is None:
                    continue  # suplente que no entró
                exits = [m for m in (sub_out.get((side, key)), sent_off.get((side, key))) if m is not None]
                minute_out = max(minute_in, min([*exits, end_minute]))
                rows.append(
                    {
                        "team_id": teams[side - 1]["id"],
                        "player_key": key,
                        "player_name": p["name"],
                        "position": position_group(p.get("position")),
                        "age": p.get("age") if isinstance(p.get("age"), int) else None,
                        "started": started,
                        "minutes_played": minute_out - minute_in,
                        **count.get((side, key), {}),
                    }
                )
    return rows


def parse_team_stats(game: dict[str, Any]) -> dict[str, dict[str, float]]:
    """Estadísticas de equipo (Opta) de cualquier partido, por id de club de Promiedos."""
    ids = [t["id"] for t in (game.get("teams") or [])[:2]]
    out: dict[str, dict[str, float]] = {team_id: {} for team_id in ids}
    for stat in game.get("statistics") or []:
        key = STAT_KEYS.get(stat.get("name", ""))
        if key is None:
            continue
        for team_id, raw in zip(ids, stat.get("values") or [], strict=False):
            value = _stat_value(str(raw))
            if value is not None:
                out[team_id][key] = value
    return out


def parse_game(game: dict[str, Any]) -> ParsedGame | None:
    """Convierte un partido de Promiedos en registros. Devuelve None si no corresponde cargarlo.

    Se omiten partidos no terminados y los que no tienen alineaciones (por ejemplo, amistosos
    sin datos): sin alineaciones no hay minutos y el partido ensuciaría los promedios.
    """
    if (game.get("status") or {}).get("enum") != 3:
        return None
    if competition_kind((game.get("league") or {}).get("name", "")) == "amistoso":
        return None
    lineup_teams = ((game.get("players") or {}).get("lineups") or {}).get("teams") or []
    if not lineup_teams:
        return None

    home, away = game["teams"][0], game["teams"][1]
    side_id = {1: home["id"], 2: away["id"]}
    boca_side = 1 if home["id"] == BOCA_ID else 2 if away["id"] == BOCA_ID else None
    if boca_side is None:
        return None
    match_id = game["id"]
    stages = game.get("events") or []
    regular = [s for s in stages if not s.get("is_penalties_stage")]
    shootout = [s for s in stages if s.get("is_penalties_stage")]
    extra_time = any(s.get("name") == "Suplementario" for s in stages)
    end_minute = 120 if extra_time else 90

    league = game["league"]
    kind = competition_kind(league["name"])
    competition = CompetitionRecord(
        source_id=league["id"],
        code=competition_code(league["name"]),
        name_es=league["name"],
        kind=kind,  # type: ignore[arg-type]
        country=league.get("country_id"),
        sort_order=SORT_ORDER[kind],
    )

    kickoff = datetime.strptime(game["start_time"], "%d-%m-%Y %H:%M").replace(tzinfo=AR_TZ)
    half_time = next((s.get("scores") for s in regular if s.get("name") == "Entretiempo"), None)
    pens = shootout[-1].get("scores") if shootout else None
    match = MatchRecord(
        source_id=match_id,
        competition_source_id=league["id"],
        match_date=kickoff.date(),
        kickoff_at=kickoff,
        round_label=game.get("stage_round_name"),
        home_source_id=home["id"],
        away_source_id=away["id"],
        home_goals=game["scores"][0],
        away_goals=game["scores"][1],
        home_goals_ht=half_time[0] if half_time else None,
        away_goals_ht=half_time[1] if half_time else None,
        venue=_info(game, "Estadio"),
        referee=_info(game, "Árbitro"),
        extra_time=extra_time,
        penalties_home=pens[0] if pens else None,
        penalties_away=pens[1] if pens else None,
    )

    # Eventos. Se recorre una vez y se anotan los minutos de cambios y expulsiones de Boca.
    events: list[EventRecord] = []
    sub_in: dict[str, int] = {}
    sub_out: dict[str, int] = {}
    sent_off: dict[str, int] = {}
    for stage in regular:
        for row in stage.get("rows") or []:
            for ev in row.get("events") or []:
                minute, added = parse_minute(ev["time"])
                ev_type = EVENT_TYPES.get(ev["type"], "otro")
                is_boca = ev["team"] == boca_side
                raw_texts = ev.get("texts") or []
                detail = None if ev["type"] in EVENT_TYPES else f"promiedos_tipo_{ev['type']}"
                if ev_type == "var" and raw_texts:
                    # VAR: el primer texto es la decisión («Gol anulado») y el segundo, el jugador.
                    detail = re.sub(r"[^a-z]+", "_", player_key(raw_texts[0])).strip("_") or None
                    raw_texts = raw_texts[1:]
                elif ev["type"] == WOODWORK:
                    detail = "palo"
                texts = [player_key(t) for t in raw_texts]
                main = texts[0] if texts and is_boca else None
                related = texts[1] if len(texts) > 1 and is_boca and ev_type in ("gol", "cambio") else None
                if is_boca and ev_type == "cambio" and main and related:
                    sub_in[main] = minute
                    sub_out[related] = minute
                if is_boca and ev_type in SENDING_OFF and main:
                    sent_off[main] = minute
                events.append(
                    EventRecord(
                        match_source_id=match_id,
                        minute=minute,
                        added_time=added,
                        period=period_for(stage.get("name", ""), minute),
                        type=ev_type,
                        team_source_id=side_id[ev["team"]],
                        player_source_id=main,
                        related_player_source_id=related,
                        detail=detail,
                    )
                )
    for stage in shootout:
        for row in stage.get("rows") or []:
            for ev in row.get("events") or []:
                is_boca = ev["team"] == boca_side
                texts = ev.get("texts") or []
                events.append(
                    EventRecord(
                        match_source_id=match_id,
                        minute=end_minute,
                        period=5,
                        type="penal_convertido" if ev["type"] == 3 else "penal_fallado",
                        team_source_id=side_id[ev["team"]],
                        player_source_id=player_key(texts[0]) if texts and is_boca else None,
                        detail="tanda de penales",
                    )
                )

    # Alineación de Boca con minutos de entrada y salida.
    players: list[PlayerRecord] = []
    lineups: list[LineupRecord] = []
    boca_lineup = next((t for t in lineup_teams if t.get("team_num") == boca_side), None)
    if boca_lineup is not None:
        for started, group in (
            (True, boca_lineup.get("starting") or []),
            (False, boca_lineup.get("bench") or []),
        ):
            for p in group:
                key = player_key(p["name"])
                if started:
                    minute_in: int | None = 0
                elif key in sub_in:
                    minute_in = sub_in[key]
                else:
                    minute_in = None
                minute_out = None
                if minute_in is not None:
                    exits = [m for m in (sub_out.get(key), sent_off.get(key)) if m is not None]
                    minute_out = max(minute_in, min([*exits, end_minute]))
                players.append(
                    PlayerRecord(
                        source_id=key,
                        full_name=p["name"],
                        known_as=p.get("player_short_name"),
                        position_raw=position_group(p.get("position")),
                        height_cm=parse_height(p.get("height")),
                    )
                )
                jersey = p.get("jersey_num")
                lineups.append(
                    LineupRecord(
                        match_source_id=match_id,
                        player_source_id=key,
                        team_source_id=BOCA_ID,
                        started=started,
                        minute_in=minute_in,
                        minute_out=minute_out,
                        position=p.get("formation_position") or p.get("position"),
                        shirt_number=jersey if isinstance(jersey, int) and 0 <= jersey <= 99 else None,
                    )
                )

    player_stats = [
        PlayerStatRecord(
            match_source_id=match_id,
            player_source_id=player_key(p["name"]),
            stat_key="captain",
            value=1,
            source=SOURCE,
        )
        for p in (boca_lineup or {}).get("starting") or []
        if p.get("is_captain") is True
    ]
    formations = [
        FormationRecord(
            match_source_id=match_id,
            team_source_id=side_id[t["team_num"]],
            formation=t["formation"],
            source=SOURCE,
        )
        for t in lineup_teams
        if t.get("team_num") in side_id and FORMATION_RE.match(str(t.get("formation") or ""))
    ]
    absences: list[AbsenceRecord] = []
    missing = (game.get("players") or {}).get("missing_players") or []
    for side, group in enumerate(missing[:2], start=1):
        for p in group or []:
            reason = ABSENCE_REASONS.get((p.get("missing_details") or {}).get("reason", ""), "otro")
            key = player_key(p["name"]) if side == boca_side and p.get("name") else None
            if key is not None:
                players.append(
                    PlayerRecord(
                        source_id=key,
                        full_name=p["name"],
                        known_as=p.get("player_short_name"),
                        position_raw=position_group(p.get("position")),
                        height_cm=parse_height(p.get("height")),
                    )
                )
            absences.append(
                AbsenceRecord(
                    match_source_id=match_id,
                    team_source_id=side_id[side],
                    player_source_id=key,
                    reason=reason,  # type: ignore[arg-type]
                    source=SOURCE,
                )
            )

    team_stats = [
        TeamStatRecord(match_source_id=match_id, team_source_id=team_id, stat_key=key, value=value)
        for team_id, values in parse_team_stats(game).items()
        for key, value in values.items()
    ]

    return ParsedGame(
        competition=competition,
        teams=[team_record(home), team_record(away)],
        match=match,
        players=players,
        lineups=lineups,
        events=events,
        team_stats=team_stats,
        player_stats=player_stats,
        formations=formations,
        absences=absences,
    )


# --- equipo -----------------------------------------------------------------------------


def parse_squad(team_data: dict[str, Any]) -> tuple[list[PlayerRecord], list[SquadRecord]]:
    """Plantel actual de Boca: jugadores (con fecha de nacimiento y altura) y dorsales."""
    players: list[PlayerRecord] = []
    squad: list[SquadRecord] = []
    for group in (team_data.get("squad") or {}).get("groups") or []:
        for row in group.get("rows") or []:
            obj = (row.get("entity") or {}).get("object") or {}
            if obj.get("is_staff") or not obj.get("name"):
                continue
            key = player_key(obj["name"])
            position = obj.get("position")
            players.append(
                PlayerRecord(
                    source_id=key,
                    full_name=obj["name"],
                    known_as=obj.get("sname"),
                    birth_date=parse_birthdate(obj.get("birthdate")),
                    position_raw=position_group(position),
                    height_cm=parse_height(obj.get("height")),
                )
            )
            num = str(obj.get("num") or "")
            squad.append(
                SquadRecord(
                    player_source_id=key,
                    shirt_number=int(num) if num.isdigit() and int(num) <= 99 else None,
                    position_group=position_group(position),  # type: ignore[arg-type]
                )
            )
    return players, squad


def _games_with_boca(rows: list[dict[str, Any]], season_year: int) -> list[GameRef]:
    refs = []
    for row in rows:
        g = row.get("game") or {}
        ids = {t.get("id") for t in g.get("teams") or []}
        start = str(g.get("start_time", ""))
        if BOCA_ID in ids and start[6:10] == str(season_year) and g.get("id") and g.get("url_name"):
            refs.append(GameRef(game_id=g["id"], url_name=g["url_name"]))
    return refs


def boca_game_refs(team_data: dict[str, Any], season_year: int) -> list[GameRef]:
    """Partidos de Boca de la temporada listados en una página de equipo (de Boca o de un rival)."""
    games = team_data.get("games") or {}
    rows = [*(games.get("last") or {}).get("rows", []), *(games.get("next") or {}).get("rows", [])]
    return _games_with_boca(rows, season_year)


def head_to_head_refs(game: dict[str, Any], season_year: int) -> list[GameRef]:
    """Partidos de Boca de la temporada en el bloque «historial» de un partido."""
    games = (game.get("head_to_head") or {}).get("games") or []
    return _games_with_boca([{"game": g} for g in games], season_year)


def opponent_paths(game: dict[str, Any]) -> list[str]:
    """Rutas de las páginas de equipo de los rivales de un partido."""
    return [f"/team/{t['url_name']}/{t['id']}" for t in game.get("teams") or [] if t.get("id") != BOCA_ID]


TOURNAMENTS = {"apertura": "Torneo Apertura", "clausura": "Torneo Clausura"}


def split_league_tournaments(games: list[ParsedGame]) -> None:
    """Separa la Liga Profesional en Torneo Apertura y Torneo Clausura (cambia los partidos).

    Promiedos la publica como una sola liga y marca el torneo en la ronda («Apertura, Fecha 9»).
    Los partidos de mata-mata («Octavos de Final») no lo dicen: van con el torneo del último
    partido de liga anterior, porque cada torneo cierra con sus propios playoffs.
    """
    current: str | None = None
    for parsed in sorted(games, key=lambda g: g.match.kickoff_at):
        if parsed.competition.kind != "liga":
            continue
        prefix = (parsed.match.round_label or "").split(",")[0].strip().lower()
        if prefix in TOURNAMENTS:
            current = prefix
        if current is None:
            continue
        base = parsed.competition
        competition = base.model_copy(
            update={
                "source_id": f"{base.source_id}-{current}",
                "code": f"liga_profesional_{current}",
                "name_es": f"Liga Profesional: {TOURNAMENTS[current]}",
                "sort_order": base.sort_order + (0 if current == "apertura" else 1),
            }
        )
        parsed.competition = competition
        parsed.match = parsed.match.model_copy(update={"competition_source_id": competition.source_id})


# --- liga -------------------------------------------------------------------------------


def _int(text: object) -> int | None:
    try:
        return int(str(text).strip())
    except ValueError:
        return None


def parse_standings(league_data: dict[str, Any], season_year: int) -> list[StandingRecord]:
    """Tablas de la página de la liga: cada torneo por grupo, la anual y la de promedios."""
    rows: list[StandingRecord] = []
    for group in league_data.get("tables_groups") or []:
        for table in group.get("tables") or []:
            name = " - ".join(n for n in (group.get("name"), table.get("name")) if n)
            columns = {c.get("key") for c in (table.get("table") or {}).get("columns") or []}
            # En la tabla de promedios las columnas de G/E/P traen los puntos de cada temporada.
            averages = "Pct" in columns
            for row in (table.get("table") or {}).get("rows") or []:
                values = {v.get("key"): v.get("value") for v in row.get("values") or []}
                team = ((row.get("entity") or {}).get("object") or {}).get("name")
                rank = _int(row.get("num"))
                if not team or rank is None or rank < 1:
                    continue
                goals = str(values.get("Goals") or "")
                gf, _, ga = goals.partition(":")
                average = values.get("Pct") if averages else None
                rows.append(
                    StandingRecord(
                        source=SOURCE,
                        season=season_year,
                        table_name=name,
                        rank=rank,
                        team_name=team,
                        played=_int(values.get("GamePlayed")),
                        won=None if averages else _int(values.get("GamesWon")),
                        drawn=None if averages else _int(values.get("GamesEven")),
                        lost=None if averages else _int(values.get("GamesLost")),
                        goals_for=_int(gf),
                        goals_against=_int(ga),
                        points=_int(values.get("Points")),
                        average=float(average) if average not in (None, "") else None,
                    )
                )
    return rows


def parse_league_leaders(
    league_data: dict[str, Any], season_year: int, names: dict[str, str] | None = None
) -> list[LeagueLeaderRecord]:
    """Goleadores y demás rankings de jugadores del torneo en curso (datos de Opta). La fila trae
    solo el id del club: `names` (id → nombre de la tabla) lo traduce."""
    rows: list[LeagueLeaderRecord] = []
    for table in (league_data.get("players_statistics") or {}).get("tables") or []:
        stat = re.sub(r"[^a-z]+", "_", player_key(str(table.get("name") or ""))).strip("_")
        for row in table.get("rows") or []:
            obj = (row.get("entity") or {}).get("object") or {}
            value = _stat_value(str((row.get("values") or [{}])[0].get("value", "")))
            rank = _int(row.get("num"))
            if stat and obj.get("name") and value is not None and rank:
                rows.append(
                    LeagueLeaderRecord(
                        source=SOURCE,
                        season=season_year,
                        stat=stat,
                        rank=rank,
                        player_name=obj["name"],
                        team_name=(names or {}).get(obj.get("team_id") or "", obj.get("team_id")),
                        value=value,
                    )
                )
    return rows


LEAGUE_ID = "hc"
SCORE_RE = re.compile(r"^\d+-\d+$")  # marcador final en la fila del partido («2-1»)
SUSPENSIONS = {"Tarjeta Roja", "Tarjeta Amarilla"}


def league_game_refs(
    team_data: dict[str, Any], season_year: int, league_team_ids: set[str], require_both: bool = True
) -> list[GameRef]:
    """Partidos terminados de la temporada entre dos equipos de la liga, listados en una página
    de equipo. Pueden colarse cruces de Copa Argentina: `parse_league_game` los descarta.
    `require_both=False` (copas por eliminación): alcanza con que juegue uno de los equipos."""
    games = team_data.get("games") or {}
    refs = []
    for row in (games.get("last") or {}).get("rows", []):
        g = row.get("game") or {}
        ids = {t.get("id") for t in g.get("teams") or []}
        start = str(g.get("start_time", ""))
        result = next((v.get("value") for v in row.get("values") or [] if v.get("key") == "result"), "")
        if (
            SCORE_RE.match(str(result))
            and (ids <= league_team_ids if require_both else bool(ids & league_team_ids))
            and len(ids) == 2
            and start[6:10] == str(season_year)
            and g.get("id")
            and g.get("url_name")
        ):
            refs.append(GameRef(game_id=g["id"], url_name=g["url_name"]))
    return refs


def upcoming_league_games(team_data: dict[str, Any], names: dict[str, str]) -> list[dict[str, Any]]:
    """Partidos programados entre dos clubes de la liga (`names`: id → nombre de la tabla), de la
    lista «próximos» de una página de equipo. Para el predictor de toda la liga."""
    games = []
    for row in ((team_data.get("games") or {}).get("next") or {}).get("rows") or []:
        g = row.get("game") or {}
        ids = [t.get("id") for t in g.get("teams") or []]
        if len(ids) != 2 or not all(i in names for i in ids) or (g.get("status") or {}).get("enum") != 1:
            continue
        try:
            kickoff = datetime.strptime(str(g["start_time"]), "%d-%m-%Y %H:%M").replace(tzinfo=AR_TZ)
        except (KeyError, ValueError):
            continue
        games.append(
            {
                "source": SOURCE,
                "ext_id": str(g.get("id")),
                "kickoff_at": kickoff.isoformat(),
                "match_date": kickoff.date().isoformat(),
                "stage": g.get("stage_round_name"),
                "home_team": names[ids[0]],
                "away_team": names[ids[1]],
            }
        )
    return games


def league_head_to_head_refs(
    game: dict[str, Any], season_year: int, league_id: str = LEAGUE_ID
) -> list[GameRef]:
    """Partidos terminados de liga de la temporada en el «historial» de un partido. Las páginas de
    equipo listan solo los últimos partidos; el cruce del Clausura trae el del Apertura entre los
    mismos dos equipos, y así se llega a la temporada completa sin pedir otras páginas."""
    refs = []
    for g in (game.get("head_to_head") or {}).get("games") or []:
        if (
            (g.get("league") or {}).get("id") == league_id
            and (g.get("status") or {}).get("enum") == 3
            and str(g.get("start_time", ""))[6:10] == str(season_year)
            and g.get("id")
            and g.get("url_name")
        ):
            refs.append(GameRef(game_id=g["id"], url_name=g["url_name"]))
    return refs


def parse_league_game(
    game: dict[str, Any],
    season_year: int,
    names: dict[str, str] | None = None,
    league_id: str = LEAGUE_ID,
) -> LeagueResultRecord | None:
    """Cualquier partido terminado de la Liga Profesional: resultado, árbitro, tarjetas, faltas y
    bajas contadas por motivo. Sirve para estadísticas de árbitros y de toda la liga.
    `names` (id de Promiedos → nombre de la tabla) unifica los nombres cortos de algunas páginas."""
    if (game.get("status") or {}).get("enum") != 3 or (game.get("league") or {}).get("id") != league_id:
        return None
    home, away = game["teams"][0], game["teams"][1]
    cards = {(side, kind): 0 for side in (1, 2) for kind in ("yellow", "red")}
    goal_minutes: dict[int, list[int]] = {1: [], 2: []}
    for stage in game.get("events") or []:
        if stage.get("is_penalties_stage"):
            continue
        for row in stage.get("rows") or []:
            for ev in row.get("events") or []:
                kind = EVENT_TYPES.get(ev.get("type"))
                side = ev.get("team")
                if side in (1, 2) and kind in ("gol", "penal_convertido"):
                    with contextlib.suppress(KeyError, ValueError):
                        goal_minutes[side].append(parse_minute(str(ev["time"]))[0])
                if side in (1, 2) and kind == "amarilla":
                    cards[(side, "yellow")] += 1
                elif side in (1, 2) and kind in SENDING_OFF:
                    cards[(side, "red")] += 1
    fouls = next((s.get("values") for s in game.get("statistics") or [] if s.get("name") == "Faltas"), None)
    missing = (game.get("players") or {}).get("missing_players") or []

    def count(side: int, reasons: set[str]) -> int | None:
        if len(missing) < side:
            return None
        return sum(
            1 for p in missing[side - 1] or [] if (p.get("missing_details") or {}).get("reason") in reasons
        )

    def foul(side: int) -> int | None:
        value = _stat_value(str(fouls[side - 1])) if fouls and len(fouls) >= side else None
        return int(value) if value is not None else None

    kickoff = datetime.strptime(game["start_time"], "%d-%m-%Y %H:%M").replace(tzinfo=AR_TZ)
    return LeagueResultRecord(
        source=SOURCE,
        ext_id=str(game["id"]),
        season=season_year,
        stage=game.get("stage_round_name"),
        match_date=kickoff.date(),
        home_team=(names or {}).get(home.get("id", ""), home["name"]),
        away_team=(names or {}).get(away.get("id", ""), away["name"]),
        home_goals=game["scores"][0],
        away_goals=game["scores"][1],
        referee=_info(game, "Árbitro"),
        yellow_home=cards[(1, "yellow")],
        yellow_away=cards[(2, "yellow")],
        red_home=cards[(1, "red")],
        red_away=cards[(2, "red")],
        fouls_home=foul(1),
        fouls_away=foul(2),
        injured_home=count(1, {"Lesionado"}),
        injured_away=count(2, {"Lesionado"}),
        suspended_home=count(1, SUSPENSIONS),
        suspended_away=count(2, SUSPENSIONS),
        # Solo si cierran con el marcador: un evento perdido daría un descanso o un primer gol falso.
        home_goal_minutes=sorted(goal_minutes[1]) if len(goal_minutes[1]) == game["scores"][0] else [],
        away_goal_minutes=sorted(goal_minutes[2]) if len(goal_minutes[2]) == game["scores"][1] else [],
    )
