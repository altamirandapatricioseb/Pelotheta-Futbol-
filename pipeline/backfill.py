"""Historial de temporadas pasadas (etapas 7 y 9 de docs/plan-escala-conmebol.md).

Recorre cada liga del sistema y cada temporada anterior a la que está en curso, de la más nueva a la más
vieja, arma sus tablas con fuentes abiertas y las escribe en su partición `temporada=AAAA`, con el mismo
formato que la exportación diaria. Nivel parcial: resultados con fecha, tabla (la oficial si la hay, si no
calculada) y situaciones sin lo que depende del minuto.

Reanudable sin estado propio: el checkpoint es el `manifest.json` publicado en Hugging Face. Una
temporada que ya tiene resultados ahí no se vuelve a bajar, así que cada corrida sigue donde dejó la
anterior. Corta por tiempo (`--minutos`) y sube lo que llegó a armar. Nunca toca la temporada en curso:
esa la escribe la exportación diaria.

Fuentes, en orden de preferencia para los resultados de una liga y temporada:
- Wikipedia en español (Bolivia, Ecuador, Perú), con los lectores de la temporada en curso.
- SportsPress: comunidadfutve.com (Venezuela 2025) y ligafutve.org (Venezuela 2021–2024).
- futbol-argentino-data (Argentina desde 1985; CC BY-SA, solo filas de Wikipedia y solo temporadas
  completas).
- OpenFootball (Brasil A y B, Colombia, Libertadores y Sudamericana; CC0).
- Artículos de Wikipedia en español con otro nombre en temporadas pasadas (`HISTORY_TITLES`: Colombia,
  Bolivia, Brasil, Perú, Chile, Paraguay, Uruguay, Ecuador, Venezuela, y sus segundas divisiones), solo
  temporadas enteras.
- La tabla oficial de la Wikipedia en inglés (Perú, Venezuela, Brasil B) reemplaza a la calculada.
Antes de 2014 solo se buscan las ligas y años que alguna fuente cubre (hoy, Argentina). De las copas se
publican solo resultados y fichas: una tabla única o situaciones de liga no tienen sentido en una copa.

Jugadores (con BZZOIRO_API_KEY y HF_PRIVATE_DATASET_REPO): Bzzoiro tiene estadísticas por jugador y
partido desde 2018 en las ligas y copas de `bz.LEAGUES`. Igual que la exportación diaria, el crudo va al
dataset privado y los perfiles (cálculo propio) al público. Gasta hasta `BZZOIRO_BUDGET` consultas por
corrida y arma cada liga y temporada entera o nada: la caché no pasa de una corrida a la otra.

Jugadores 2022–2024 de Uruguay, Paraguay, Bolivia y Venezuela (con API_FOOTBALL_KEY y el privado):
API-Football, hasta `af.DAILY_BUDGET` consultas por día. Las respuestas quedan en la caché, que el
workflow guarda entre corridas; cada temporada se publica cuando están todos sus partidos.

Goleadores (antes de 2018, o en ligas sin Bzzoiro): las cajas `{{Partido}}` de Wikipedia en español y de
sus anexos «Resultados» traen cada gol con el jugador y el minuto. Se cruzan con los resultados ya
publicados (fecha y clubes) y van a `league_scorer` como una fila por goleador y partido, sin
minutos jugados. Solo si cubren al menos `MIN_SCORER_COVERAGE` de los partidos: con goles a medias, los
goleadores de la temporada saldrían mal.

Uso:
    uv run python -m pipeline.backfill --out <carpeta> [--push] [--minutos 200]
"""

from __future__ import annotations

import argparse
import contextlib
import csv
import html
import io
import json
import os
import re
import sys
import time
import unicodedata
from collections.abc import Callable, Container
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote

from pipeline import export_parquet as ex
from pipeline import league_players as lp
from pipeline import league_team_match as ltm
from pipeline import league_wikipedia as lw
from pipeline.models import LeagueResultRecord
from pipeline.season import SEASON_YEAR
from sources import api_football as af
from sources import bzzoiro as bz
from sources import futbol_argentino as fa
from sources import openfootball as of
from sources import promiedos as pd
from sources import sportspress as sp
from sources import wikipedia_league as wl
from sources import wikipedia_matches as wm
from sources import wikipedia_squad as ws
from sources.http_client import PoliteClient
from sources.wikipedia_league import WikiGame

FIRST_YEAR = fa.FIRST_YEAR
WIKI_FROM = 2014  # Wikipedia y las tablas oficiales: antes no hay artículos con el formato que se lee
CUP_VIEWS = {"league_result", "league_match_info"}
# Artículos de temporadas pasadas que no siguen el nombre de `lw.LEAGUES` (revisados el 8-dic-2026).
# Cada uno con los años que cubre, en el orden en que se jugaron: una temporada sale solo si se leyeron
# enteros todos los suyos. `{next}` es el año siguiente en dos cifras (temporadas de agosto a junio, que
# van en el año en que empiezan). Uruguay 2021 no tuvo Torneo Intermedio.
HISTORY_TITLES: dict[str, list[tuple[str | None, str, Container[int]]]] = {
    "col-primera-a": [
        ("Apertura", "Torneo Apertura {year} (Colombia)", {*range(2014, 2020), *range(2021, 2100)}),
        ("Finalización", "Torneo Finalización {year} (Colombia)", {*range(2014, 2020), *range(2021, 2100)}),
        (None, "Campeonato colombiano {year}", {2020}),
    ],
    "bol-primera": [
        (None, "Primera División de Bolivia {year}-{next}", {2014, 2015}),
        (None, "Primera División de Bolivia {year}", {2020}),
        ("Apertura", "Torneo Apertura {year} (Bolivia)", {2016, 2017, 2018, 2019, 2022, 2024}),
        ("Clausura", "Torneo Clausura {year} (Bolivia)", {2017, 2018, 2019, 2022, 2024}),
    ],
    "bra-serie-a": [
        (None, "Campeonato Brasileño de Fútbol {year}", {*range(2014, 2017), *range(2018, 2100)}),
        (None, "Campeonato Brasileño de Fútbol Serie A {year}", {2017}),
    ],
    "bra-serie-b": [(None, "Campeonato Brasileño de Fútbol Serie B {year}", range(2017, 2100))],
    "per-liga-1": [
        (None, "Campeonato Descentralizado {year}", {2014, 2015, 2016}),
        ("Verano", "Torneo de Verano {year} (Perú)", {2017, 2018}),
        ("Apertura", "Torneo Apertura {year} (Perú)", {2017, 2018}),
        ("Clausura", "Torneo Clausura {year} (Perú)", {2017, 2018}),
        ("Fase 1", "Fase 1 {year} (Perú)", {2020, 2021}),
        ("Fase 2", "Fase 2 {year} (Perú)", {2020, 2021}),
    ],
    "chi-primera": [
        ("Clausura", "Torneo Clausura {year} (Chile)", range(2014, 2018)),
        ("Apertura", "Torneo Apertura {year} (Chile)", range(2014, 2017)),
        ("Transición", "Torneo de Transición {year} (Chile)", {2017}),
        (None, "Primera División de Chile {year}", range(2018, 2025)),
        (None, "Liga de Primera {year}", range(2025, 2100)),
    ],
    "par-primera": [
        ("Apertura", "Anexo:Resultados del Torneo Apertura {year} (Paraguay)", range(2014, 2017)),
        ("Clausura", "Anexo:Resultados del Torneo Clausura {year} (Paraguay)", range(2014, 2017)),
        ("Apertura", "Torneo Apertura {year} (Paraguay)", range(2017, 2100)),
        ("Clausura", "Torneo Clausura {year} (Paraguay)", range(2017, 2100)),
    ],
    "uru-primera": [
        (None, "Campeonato Uruguayo de Primera División {year}-{next}", {2014, 2015}),
        (None, "Campeonato Uruguayo de Primera División {year}", {2016}),
        ("Apertura", "Torneo Apertura {year} (Uruguay)", range(2017, 2100)),
        ("Intermedio", "Torneo Intermedio {year}", {*range(2017, 2021), *range(2022, 2100)}),
        ("Clausura", "Torneo Clausura {year} (Uruguay)", range(2017, 2100)),
    ],
    "ecu-serie-a": [
        (None, "Campeonato Ecuatoriano de Fútbol {year}", {2014, 2015}),
        (None, "Campeonato Ecuatoriano de Fútbol Serie A {year}", range(2016, 2019)),
    ],
    "ven-primera": [
        ("Clausura", "Torneo Clausura {year} (Venezuela)", {2014, 2015}),
        ("Apertura", "Torneo Apertura {year} (Venezuela)", {2014, *range(2016, 2020)}),
        ("Adecuación", "Torneo de Adecuación {year} (Venezuela)", {2015}),
        ("Clausura", "Torneo Clausura {year} (Venezuela)", {2016, 2017, 2019}),
        ("Clausura", "Anexo:Torneo Clausura {year} (Venezuela)", {2018}),
        (None, "Primera División de Venezuela {year}", {2020}),
        ("Apertura", "Torneo Apertura {year} (Venezuela)", {2025}),
        ("Clausura", "Torneo Clausura {year} (Venezuela)", {2025}),
    ],
    # Segundas divisiones: solo los años con todos los partidos en el artículo.
    "bra-serie-c": [
        (None, "Campeonato Brasileño de Fútbol Serie C {year}", {2016, 2017, *range(2024, 2100)})
    ],
    "chi-primera-b": [
        (None, "Primera B de Chile {year}-{next}", {2015, 2016}),
        (None, "Primera B de Chile {year}", range(2018, 2100)),
    ],
    "col-primera-b": [(None, "Primera B {year} (Colombia)", {*range(2014, 2021), *range(2022, 2100)})],
    "ecu-serie-b": [
        (None, "Campeonato Ecuatoriano de Fútbol Serie B {year}", range(2015, 2019)),
        (None, "Serie B de Ecuador {year}", {2014, *range(2019, 2100)}),
    ],
    "par-intermedia": [
        (None, "División Intermedia {year}", {2014, 2015, 2016, 2018, 2019, *range(2021, 2100)})
    ],
    "per-liga-2": [
        (None, "Segunda División de Perú {year}", {2017, 2018}),
        (None, "Liga 2 {year} (Perú)", {2019, 2020, 2022, 2023, 2025}),
        (None, "Liga2 {year} (Perú)", range(2026, 2100)),
    ],
    "uru-segunda": [
        (None, "Campeonato Uruguayo de Segunda División {year}-{next}", {2014}),
        (None, "Campeonato Uruguayo de Segunda División {year}", {*range(2016, 2020), *range(2021, 2100)}),
    ],
    "ven-segunda": [(None, "Segunda División de Venezuela {year}", {2020, 2023, *range(2026, 2100)})],
}
# Publicadas a medias antes del 15-dic-2026 (un torneo de los dos, o el comienzo): partidos que tenían. Se
# vuelven a bajar hasta que el manifest muestre más.
HALF_SEASONS = {
    ("bol-primera", 2018): 182,
    ("bol-primera", 2019): 266,
    ("bol-primera", 2022): 192,
    ("bol-primera", 2024): 240,
    ("per-liga-1", 2018): 240,
    ("ven-primera", 2025): 35,
}
MIN_GAMES = 40  # por artículo; el Intermedio de Uruguay tiene 49 a 56
VIEWS = ["league_result", "league_standing", "league_situation", "league_match_info", "league_leader"]
Tables = dict[str, list[dict[str, Any]]]
PLAYERS_FROM = 2018  # Bzzoiro: estadísticas por jugador desde 2018 (revisado el 8-dic-2026)
BZZOIRO_BUDGET = 4400  # de 7500 consultas por día; la exportación diaria usa hasta 3000
SECONDS_PER_CALL = 2  # medido: 316 consultas en 596 s; una temporada que no entra en el tiempo no empieza
PLAYER_VIEWS = ["league_player_match", "league_player_profile", *sorted(ex.LEAGUE_MATCH_VIEWS)]
# Cálculos propios y goles de Wikipedia de temporadas ya publicadas.
OWN_VIEWS = ["league_scorer", "league_match_event", "league_team_match", "league_squad"]
CALLS_PER_GAME = 3  # estadísticas por jugador, alineaciones y estadísticas del partido
PLAYER_LEAGUES = [uid for uid in bz.LEAGUES if uid != "csa-eliminatorias"]  # no va por temporada
MIN_SCORER_COVERAGE = 0.9
# Dónde Wikipedia trae las cajas de partido con goleadores (medido el 8-dic-2026): Primera argentina desde
# 2010 (antes no hay anexos de resultados) y las copas desde 2014. Fuera de esto no se pregunta cada día.
SCORER_SEASONS = {
    "arg-liga-profesional-argentina": range(2010, PLAYERS_FROM),
    "csa-copa-libertadores": range(2014, PLAYERS_FROM),
    "csa-copa-sudamericana": range(2014, PLAYERS_FROM),
    # Incidencias (goles con minuto) de Ecuador, Perú y Venezuela: las cajas de sus artículos de liga.
    "ecu-serie-a": range(2014, 2100),
    "per-liga-1": range(2014, 2100),
    "ven-primera": range(2014, 2100),
}
MAX_WIKI_PAGES = 12  # artículo, redirecciones y anexos de una liga y temporada
CUP_TITLES = {
    "csa-copa-libertadores": "Copa Libertadores {year}",
    "csa-copa-sudamericana": "Copa Sudamericana {year}",
}
Games = list[tuple[str | None, WikiGame]]


def _wikipedia(client: PoliteClient, uid: str, year: int) -> Tables:
    out = lw.collect(client, uid, year)
    out.pop("league_fixture", None)  # de una temporada cerrada no hay próximos partidos
    return out


def history_titles(uid: str, year: int) -> list[tuple[str | None, str]]:
    """(fase, artículo) de una temporada pasada que no sigue el nombre de `lw.LEAGUES`."""
    return [
        (phase, title.format(year=year, next=f"{(year + 1) % 100:02d}"))
        for phase, title, years in HISTORY_TITLES.get(uid, [])
        if year in years
    ]


def _wikipedia_history(client: PoliteClient, uid: str, year: int) -> Tables:
    out = lw.collect(client, uid, year, titles=history_titles(uid, year), min_games=MIN_GAMES)
    out.pop("league_fixture", None)
    return out


def _comunidadfutve(client: PoliteClient, uid: str, year: int) -> Tables:
    return lw.collect_sportspress(client, uid, year)


def _ligafutve_games(client: PoliteClient, year: int) -> Games:
    def pages(path: str, **params: Any) -> list[dict[str, Any]]:
        return lw.sportspress_pages(client, sp.LIGAFUTVE_URL, path, **params)

    phases = sp.ligafutve_phases(pages("seasons"), year)
    teams = {int(t["id"]): wl.clean(t["title"]["rendered"]) for t in pages("teams")}
    venues = {int(v["id"]): wl.clean(str(v.get("name") or "")) for v in pages("venues")}
    games: Games = []
    for season_id, phase in phases.items():
        events = pages("events", seasons=season_id, leagues=sp.LIGAFUTVE_LEAGUE)
        games += sp.parse_events(events, teams, {sp.LIGAFUTVE_LEAGUE: phase}, venues)
    return games


def _from_games(source: str, games: Callable[[PoliteClient, str, int], Games]) -> Callable[..., Tables]:
    def collect(client: PoliteClient, uid: str, year: int) -> Tables:
        found = games(client, uid, year)
        if not found:
            return {}
        return lw.tables([g for _, g in found], uid, year, [ph for ph, _ in found], source=source)

    return collect


def _openfootball_games(client: PoliteClient, uid: str, year: int) -> Games:
    url = of.url_of(uid, year)
    text = client.get(url).text() if url else ""
    found = of.parse(text, year)
    if not of.complete(text, found):
        print(f"Aviso: OpenFootball {uid} {year} está incompleto; no se usa.", file=sys.stderr)
        return []
    return found


def _futbol_argentino_games(client: PoliteClient, uid: str, year: int) -> Games:
    return fa.parse(client.get(fa.url_of(year)).text(), uid)  # un CSV por año para las cuatro ligas: en caché


OPENFOOTBALL_FIRST = {"bra-serie-a", "bra-serie-b", "col-primera-a"}
# Sin artículo completo fuera de los años de `HISTORY_TITLES`: no se publica lo que haya a medias.
ONLY_LISTED = OPENFOOTBALL_FIRST | {
    "bra-serie-c", "chi-primera-b", "col-primera-b", "ecu-serie-b",
    "par-intermedia", "per-liga-2", "uru-segunda", "ven-segunda",
}  # fmt: skip


def has_history(uid: str, year: int) -> bool:
    return bool(history_titles(uid, year))


# (nombre de la fuente en el cliente, qué ligas y años cubre, cómo arma las tablas), en orden de preferencia.
RESULT_SOURCES: list[tuple[str, Callable[[str, int], bool], Callable[..., Tables]]] = [
    # Primero los artículos con sus años a mano: Perú 2017 tiene además un Torneo de Verano que `_wikipedia`
    # no conoce. Brasil y Colombia prefieren OpenFootball (al final de la lista).
    (
        wl.SOURCE,
        lambda uid, year: uid not in OPENFOOTBALL_FIRST and has_history(uid, year),
        _wikipedia_history,
    ),
    (
        wl.SOURCE,
        lambda uid, year: (
            uid in lw.LEAGUES and uid not in ONLY_LISTED and year >= WIKI_FROM and not has_history(uid, year)
        ),
        _wikipedia,
    ),
    (sp.SOURCE, lambda uid, year: uid in lw.SPORTSPRESS and year >= 2025, _comunidadfutve),
    (
        sp.LIGAFUTVE_SOURCE,
        lambda uid, year: uid == "ven-primera" and 2021 <= year <= 2024,
        _from_games(sp.LIGAFUTVE_SOURCE, lambda c, uid, year: _ligafutve_games(c, year)),
    ),
    (
        fa.SOURCE,
        lambda uid, year: uid in fa.LEAGUES.values() and year >= fa.FIRST_YEAR,
        _from_games(fa.SOURCE, _futbol_argentino_games),
    ),
    (
        of.SOURCE,
        lambda uid, year: of.url_of(uid, year) is not None,
        _from_games(of.SOURCE, _openfootball_games),
    ),
    (wl.SOURCE, lambda uid, year: uid in OPENFOOTBALL_FIRST and has_history(uid, year), _wikipedia_history),
]


def has_results_source(uid: str, year: int) -> bool:
    return any(covers(uid, year) for _, covers, _ in RESULT_SOURCES)


def leagues() -> list[str]:
    """Ligas con alguna fuente de historial."""
    found = {uid for uid in lw.LEAGUES} | set(lw.EN_TABLES) | set(lw.SPORTSPRESS)
    found |= set(fa.LEAGUES.values()) | set(of.FILES) | set(HISTORY_TITLES)
    return sorted(found)


def done(manifest: dict[str, Any] | None) -> dict[tuple[str, int], set[str]]:
    """Tablas ya publicadas de cada (liga, temporada), según el manifest de Hugging Face."""
    out: dict[tuple[str, int], set[str]] = {}
    for f in (manifest or {}).get("archivos", []):
        m = re.search(r"liga=([^/]+)/temporada=(\d{4})/", f.get("ruta", ""))
        if m:
            job, view = (m[1], int(m[2])), f.get("tabla", "")
            if view != "league_result" or f.get("filas", 0) > HALF_SEASONS.get(job, -1):
                out.setdefault(job, set()).add(view)
    return out


def pending(
    published: dict[tuple[str, int], set[str]], last_year: int = SEASON_YEAR - 1
) -> list[tuple[str, int]]:
    """(liga, temporada) que faltan, de la más nueva a la más vieja. Falta la que no tiene resultados
    publicados; si ninguna fuente da sus resultados, la que no tiene tabla."""
    jobs = []
    for year in range(last_year, FIRST_YEAR - 1, -1):
        for uid in leagues():
            if year < WIKI_FROM and not has_results_source(uid, year):
                continue
            have = published.get((uid, year), set())
            wanted = "league_result" if has_results_source(uid, year) else "league_standing"
            if wanted not in have:
                jobs.append((uid, year))
    return jobs


# Siglas de estado o país al final del nombre («Flamengo RJ», «Botafogo SP»): no las usa la fuente diaria.
STATE_RE = re.compile(r"(?:[\s-]+[A-Z]{2})+$")


def _core(name: str) -> frozenset[str]:
    plain = unicodedata.normalize("NFKD", STATE_RE.sub("", name)).encode("ascii", "ignore").decode().lower()
    words = set(re.findall(r"[a-z0-9]+", plain))
    return frozenset(words - ex.GENERIC_NAME_WORDS or words)


def current_names(names: set[str], current: set[str]) -> dict[str, str]:
    """Cada nombre viejo con el de hoy de la misma liga si dicen exactamente lo mismo sin palabras
    genéricas ni siglas de estado («Flamengo RJ» → «Flamengo»), y solo si hay uno. Un club que hoy no
    está en la liga conserva su nombre: comparar contra otras ligas confunde a «Botafogo SP» con
    «Botafogo»."""
    by_core: dict[frozenset[str], list[str]] = {}
    for c in current:
        by_core.setdefault(_core(c), []).append(c)
    out = {}
    for n in names:
        hits = by_core.get(_core(n), [])
        if len(hits) == 1 and hits[0] != n:
            out[n] = hits[0]
    return out


NAME_COLUMNS = {
    "league_result": ("home_team", "away_team"),
    "league_standing": ("team_name",),
    "league_situation": ("team_name",),
    "league_match_info": ("home_team", "away_team"),
    "league_leader": ("team_name",),
}


def rename(tables: Tables, alias: dict[str, str]) -> Tables:
    return {
        view: [
            {**r, **{c: alias.get(r[c], r[c]) for c in NAME_COLUMNS.get(view, ()) if c in r}} for r in rows
        ]
        for view, rows in tables.items()
    }


def partition(clients: dict[str, PoliteClient], uid: str, year: int, current: set[str]) -> Tables:
    """Las tablas de una liga y temporada, de la primera fuente que tenga sus resultados. Vacío si
    ninguna fuente la tiene."""
    out: Tables = {}
    for name, covers, collect in RESULT_SOURCES:
        if not covers(uid, year):
            continue
        try:
            out = collect(clients[name], uid, year)
        except lw.ERRORS as exc:
            print(f"Aviso: {name} no tiene {uid} {year} ({exc}).", file=sys.stderr)
            continue
        if out.get("league_result"):
            break
    if uid in lw.EN_TABLES and year >= WIKI_FROM:
        try:
            official = lw.collect_tables(clients[wl.SOURCE], uid, year)["league_standing"]
        except lw.ERRORS as exc:
            print(f"Aviso: sin tabla oficial de {uid} {year} ({exc}).", file=sys.stderr)
            official = []
        if official:
            out["league_standing"] = official
    results = out.get("league_result", [])
    if results and not out.get("league_standing"):  # Perú o Venezuela sin tabla oficial ese año
        records = [LeagueResultRecord(**r) for r in results]
        out["league_standing"] = [
            r.model_dump(mode="json") for r in lw.standings(records, year, "Tabla acumulada")
        ]
    if not any(out.values()):
        return {}
    # Con `season` en todas: sin ella la ficha se repartía por el año del partido, y una temporada que
    # cruza el año pisaba la ficha de la siguiente.
    tag = {"country_code": uid[:3].upper(), "competition_uid": uid, "season": year}
    views = CUP_VIEWS if uid.startswith("csa-") else set(VIEWS)
    tagged = {view: [{**r, **tag} for r in rows] for view, rows in out.items() if view in views}
    tagged = {v: rows for v, rows in ex.same_names_as_table(tagged).items() if v in views and rows}
    names = {r[c] for view, rows in tagged.items() for r in rows for c in NAME_COLUMNS[view] if r.get(c)}
    return rename(tagged, current_names(names, current))


def current_club_names(
    manifest: dict[str, Any] | None, read: Callable[[str], list[dict[str, Any]]]
) -> dict[str, set[str]]:
    """Nombres de hoy de cada liga: la tabla (o los resultados) publicados de la temporada en curso."""
    out: dict[str, set[str]] = {}
    for f in (manifest or {}).get("archivos", []):
        m = re.search(rf"liga=([^/]+)/temporada={SEASON_YEAR}/", f.get("ruta", ""))
        if not m or f.get("tabla") not in ("league_standing", "league_result"):
            continue
        for r in read(f["ruta"]):
            out.setdefault(m[1], set()).update(
                r[c] for c in ("team_name", "home_team", "away_team") if r.get(c)
            )
    return out


def player_pending(
    published: dict[tuple[str, int], set[str]], last_year: int = SEASON_YEAR - 1
) -> list[tuple[str, int]]:
    """(liga, temporada) sin perfiles de jugadores publicados, de la más nueva a la más vieja."""
    return [
        (uid, year)
        for year in range(last_year, PLAYERS_FROM - 1, -1)
        for uid in PLAYER_LEAGUES
        if "league_player_profile" not in published.get((uid, year), set())
    ]


def af_pending(published: dict[tuple[str, int], set[str]]) -> list[tuple[str, int]]:
    """(liga, temporada) de API-Football sin perfiles publicados, de la más nueva a la más vieja."""
    return [
        (uid, year)
        for year in reversed(af.SEASONS)
        for uid in af.LEAGUES
        if "league_player_profile" not in published.get((uid, year), set())
    ]


def season_players(client: bz.BzzoiroClient, uid: str, year: int, budget: int) -> tuple[Tables, int]:
    """Crudo y perfiles de una liga y temporada, entera o nada; y las consultas gastadas (aproximadas si
    Bzzoiro cortó a mitad de camino)."""
    events = lp.season_events(client, bz.LEAGUES[uid], year)
    used = len(events) // lp.PAGE + 1
    if not events or used + CALLS_PER_GAME * len(events) > budget:
        return {}, used
    report: dict[str, int] = {}
    match: Tables = {}
    try:
        raw = lp.collect(client, bz.LEAGUES[uid], year, report=report, events=events)
        used += report.get("consultas_nuevas", 0)
        used += lp.collect_extras(client, events, uid, year, match, None, stats_only=True)
    except bz.BzzoiroError as exc:
        print(f"Aviso: Bzzoiro cortó {uid} {year} ({exc}).", file=sys.stderr)
        return {}, used + CALLS_PER_GAME * len(events)
    profiles = lp.profiles(raw, year)
    if not profiles:
        return {}, used
    tag = {"country_code": bz.country_of(uid), "competition_uid": uid}
    return {
        "league_player_match": [{**r, **tag} for r in raw],
        "league_player_profile": [{**p, **tag} for p in profiles],
        **{view: [{**r, **tag} for r in match.get(view, [])] for view in ex.LEAGUE_MATCH_VIEWS},
    }, used


# Wikipedia en inglés: un artículo por club y temporada («2015 Club Atlético Boca Juniors season») con
# cada partido en `{{football box collapsible}}`, de liga y de copa. Se listan desde la categoría del país.
EN_CLUB_SEASONS = {"arg": "Argentine", "bra": "Brazilian", "chi": "Chilean", "col": "Colombian",
                   "ecu": "Ecuadorian", "per": "Peruvian", "uru": "Uruguayan", "par": "Paraguayan",
                   "bol": "Bolivian", "ven": "Venezuelan"}  # fmt: skip
WIKI_MINUTES = 60  # tope diario de la vuelta de Wikipedia: el resto del tiempo es de Bzzoiro
TITLE_RE = re.compile(r'title="([^"]+)"')
SEASON_TITLE_RE = re.compile(r"^(\d{4})(?:[–-](\d{2,4}))? .+ season$")
_club_cats: dict[str, dict[str, list[str] | None]] = {}  # país → categoría de club → artículos (perezoso)


def scorer_pending(published: dict[tuple[str, int], set[str]]) -> list[tuple[str, int]]:
    """(liga, temporada) con resultados y sin goleadores, donde Wikipedia los trae y Bzzoiro no."""
    return sorted(
        (
            (uid, year)
            for (uid, year), have in published.items()
            if (year in SCORER_SEASONS.get(uid, ()) or (year < PLAYERS_FROM and uid[:3] in EN_CLUB_SEASONS))
            and "league_result" in have
            and "league_scorer" not in have
        ),
        key=lambda job: (-job[1], job[0]),
    )


def _category_titles(client: PoliteClient, category: str) -> list[str]:
    """Títulos enlazados desde la página HTML de una categoría (la API está fuera de robots.txt)."""
    try:
        page = client.get(f"{wl.EN_BASE_URL}/wiki/{quote(category.replace(' ', '_'))}").text()
    except lw.ERRORS:
        return []
    return [html.unescape(t) for t in TITLE_RE.findall(page)]


def _in_season(title: str, year: int) -> bool:
    m = SEASON_TITLE_RE.match(title)
    return bool(m) and (int(m[1]) == year or (m[2] is not None and int(m[1]) + 1 == year))


def club_season_titles(client: PoliteClient, uid: str, year: int, teams: set[str]) -> list[str]:
    """Artículos en inglés de esa temporada de los clubes de la liga que tienen categoría de temporadas."""
    country = EN_CLUB_SEASONS.get(uid[:3])
    if country is None:
        return []
    if uid[:3] not in _club_cats:
        root = f"Category:{country} football club seasons"
        _club_cats[uid[:3]] = {
            t: None
            for t in _category_titles(client, root)
            if t.startswith("Category:") and t.endswith(" seasons")
        }
    cats = _club_cats[uid[:3]]
    out: list[str] = []
    for cat in cats:
        club = _core(cat.removeprefix("Category:").removesuffix(" seasons"))
        if not any(_core(t) <= club or club <= _core(t) for t in teams):
            continue
        if cats[cat] is None:
            cats[cat] = [t for t in _category_titles(client, cat) if SEASON_TITLE_RE.match(t)]
        out += [t for t in cats[cat] or [] if _in_season(t, year) and t not in out]
    return out


def club_boxes(client: PoliteClient, titles: list[str], year: int) -> list[wm.Box]:
    boxes = []
    for title in titles:
        try:
            text = client.get(f"{wl.EN_BASE_URL}/wiki/{quote(title.replace(' ', '_'))}?action=raw").text()
        except lw.ERRORS:
            continue
        boxes += wm.parse_boxes(text, year)
    return boxes


# Países cuyos planteles salen de anexos en español (Wikipedia en inglés tiene pocos clubes ahí): se
# vuelven a buscar aunque el año ya tenga plantel, así suman los clubes que faltaban.
ES_SQUAD_COUNTRIES = {"ecu", "per", "ven"}


def squad_pending(published: dict[tuple[str, int], set[str]]) -> list[tuple[str, int]]:
    """(liga, temporada) con resultados y plantel pendiente: sin plantel, o de un país con anexos en español.
    Bolivia queda afuera a propósito: no se publica ese plantel. Desde 2014 (los artículos de club).
    Al volver a buscar, el plantel sale de las dos fuentes juntas, así la partición no pierde filas."""
    return sorted(
        (
            (uid, year)
            for (uid, year), have in published.items()
            if 2014 <= year < SEASON_YEAR
            and (uid[:3] in EN_CLUB_SEASONS or uid[:3] in ES_SQUAD_COUNTRIES)
            and uid[:3] != "bol"
            and "league_result" in have
            and ("league_squad" not in have or uid[:3] in ES_SQUAD_COUNTRIES)
        ),
        key=lambda job: (-job[1], job[0]),
    )


def club_squads(client: PoliteClient, titles: list[str], teams: set[str], year: int) -> list[dict[str, Any]]:
    """Plantel de cada club a partir de su artículo de temporada (`league_squad`, con `season`)."""
    rows: list[dict[str, Any]] = []
    for title in titles:
        club = re.sub(rf"^{year}[–-]?(\d{{2,4}})? | season$", "", title).strip()
        team = next((t for t in sorted(teams) if _core(t) & _core(club)), None)
        if team is None:
            continue
        try:
            text = client.get(f"{wl.EN_BASE_URL}/wiki/{quote(title.replace(' ', '_'))}?action=raw").text()
        except lw.ERRORS:
            continue
        rows += [{**r, "team_name": team, "season": year} for r in ws.parse_squad(text, team)]
    return rows


def es_squads(client: PoliteClient, uid: str, year: int, teams: set[str]) -> list[dict[str, Any]]:
    """Plantel de cada club desde el anexo en español de su temporada («Anexo:Temporada {año} del {club}»).
    Los clubes se toman de los enlaces del artículo en español de la liga; el anexo se busca con el nombre
    del artículo del club, en «del» y en «de». Sin anexo, el club no tiene fila."""
    rows: list[dict[str, Any]] = []
    for title in wiki_titles(client, uid, year):
        try:
            text = client.get(f"{wl.BASE_URL}/wiki/{quote(title.replace(' ', '_'))}?action=raw").text()
            if target := wm.redirect_target(text):  # `action=raw` no sigue la redirección
                text = client.get(f"{wl.BASE_URL}/wiki/{quote(target.replace(' ', '_'))}?action=raw").text()
        except lw.ERRORS:
            continue
        links = {m.strip() for m in re.findall(r"\[\[([^\]|#:]+)(?:\|[^\]]*)?\]\]", text)}
        for link in sorted(links):
            team = next((t for t in sorted(teams) if _core(t) & _core(link)), None)
            if team is None:
                continue
            for prep in ("del", "de"):
                annex = f"Anexo:Temporada {year} {prep} {link}"
                try:
                    body = client.get(
                        f"{wl.BASE_URL}/wiki/{quote(annex.replace(' ', '_'))}?action=raw"
                    ).text()
                except lw.ERRORS:
                    continue
                if found := ws.parse_es_annex(body, team, year):
                    rows += [{**r, "season": year} for r in found]
                    break
    return rows


def wiki_titles(client: PoliteClient, uid: str, year: int) -> list[str]:
    """Artículos de Wikipedia de una liga y temporada: los de `futbol-argentino-data` (cada fila trae el
    suyo), los de las copas y los que ya leen los resultados."""
    if uid in fa.LEAGUES.values():
        rows = csv.DictReader(io.StringIO(client.get(fa.url_of(year)).text()))
        urls = {r["source"] for r in rows if fa.league_of(r["tournament"]) == uid and "/wiki/" in r["source"]}
        return sorted(unquote(u.split("/wiki/", 1)[1]).replace("_", " ") for u in urls)
    if uid in CUP_TITLES:
        return [CUP_TITLES[uid].format(year=year)]
    return [t.format(year=year) for _, t in [*lw.LEAGUES.get(uid, []), *history_titles(uid, year)]]


def _about(title: str, year: int) -> bool:
    short = str(year)[2:]
    return str(year) in title or f"-{short}" in title or f"/{short}" in title


def wiki_boxes(client: PoliteClient, titles: list[str], year: int) -> list[wm.Box]:
    """Cajas de partido de los artículos, sus redirecciones y sus anexos de esa temporada, sin repetir."""
    queue, seen, boxes = list(titles), set(), {}
    while queue and len(seen) < MAX_WIKI_PAGES:
        title = queue.pop(0)
        if title in seen:
            continue
        seen.add(title)
        try:
            text = client.get(f"{wl.BASE_URL}/wiki/{quote(title.replace(' ', '_'))}?action=raw").text()
        except lw.ERRORS:
            continue
        if target := wm.redirect_target(text):
            queue.insert(0, target)
            continue
        for box in wm.parse_boxes(text, year):
            boxes.setdefault((box.match_date, box.home, box.away), box)
        queue += [a for a in wm.linked_annexes(text) if _about(a, year)]
    return list(boxes.values())


def scorer_lines(
    boxes: list[wm.Box], results: list[dict[str, Any]], year: int
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Una fila por goleador y partido, y cada gol como incidencia con su minuto (`league_match_event`,
    como los de Promiedos: el gol en contra va con el club del que lo hizo), con los clubes como en los
    resultados publicados. Los goleadores de un club van solo si las cajas completas cubren al menos
    `MIN_SCORER_COVERAGE` de sus partidos (si no, sus totales de la temporada mentirían)."""
    by_date: dict[str, list[dict[str, Any]]] = {}
    for r in results:
        by_date.setdefault(str(r["match_date"])[:10], []).append(r)

    def same(a: str, b: str) -> bool:
        return bool(_core(a) & _core(b))

    rows: dict[tuple[Any, str, str], dict[str, Any]] = {}
    events: list[dict[str, Any]] = []
    matched = set()
    for box in boxes:
        if not wm.complete(box):
            continue
        days = [(box.match_date + timedelta(days=k)).isoformat() for k in (0, -1, 1)]  # hora local o UTC
        found = next(
            (
                r
                for d in days
                for r in by_date.get(d, [])
                if (r["home_goals"], r["away_goals"]) == (box.home_goals, box.away_goals)
                and (same(r["home_team"], box.home) or same(r["away_team"], box.away))
            ),
            None,
        )
        if found is None or id(found) in matched:
            continue
        matched.add(id(found))
        teams = {"home": found["home_team"], "away": found["away_team"]}
        other = {"home": "away", "away": "home"}
        for side, goal in box.goals:
            mine = other[side] if goal.kind == "autogol" else side
            key = (found["ext_id"], teams[mine], goal.player)
            row = rows.setdefault(
                key,
                {
                    "source": wm.SOURCE,
                    "ext_id": found["ext_id"],
                    "match_date": str(found["match_date"])[:10],
                    "season": year,
                    "team_name": teams[mine],
                    "opponent": teams[other[mine]],
                    "player_key": pd.player_key(goal.player),
                    "player_name": goal.player,
                    "goals": 0,
                    "penalty_goals": 0,
                    "own_goals": 0,
                },
            )
            events.append(
                {
                    "source": wm.SOURCE,
                    "ext_id": found["ext_id"],
                    "match_date": str(found["match_date"])[:10],
                    "home_team": found["home_team"],
                    "away_team": found["away_team"],
                    "team": teams[mine],
                    "minute": goal.minute,
                    "added_minute": None,
                    "period": None if goal.minute is None else 1 if goal.minute <= 45 else 2,
                    "kind": {"autogol": "gol_en_contra", "penal": "penal"}.get(goal.kind, "gol"),
                    "player_name": goal.player,
                    "player_key": pd.player_key(goal.player),
                    "other_name": None,
                    "other_key": None,
                }
            )
            if goal.kind == "autogol":
                row["own_goals"] += 1
            else:
                row["goals"] += 1
                row["penalty_goals"] += goal.kind == "penal"
    played: dict[str, int] = {}
    covered: dict[str, int] = {}
    for r in results:
        if r.get("home_goals") is None:
            continue
        for team in (r["home_team"], r["away_team"]):
            played[team] = played.get(team, 0) + 1
            covered[team] = covered.get(team, 0) + (id(r) in matched)
    ok = {t for t, n in played.items() if covered[t] >= MIN_SCORER_COVERAGE * n}
    return [r for r in rows.values() if r["team_name"] in ok], events


def team_pending(published: dict[tuple[str, int], set[str]]) -> list[tuple[str, int]]:
    """Temporadas pasadas con resultados y sin estadísticas de equipo por partido."""
    return sorted(
        (uid, year)
        for (uid, year), have in published.items()
        if year < SEASON_YEAR and "league_result" in have and "league_team_match" not in have
    )


def team_matches(results: list[dict[str, Any]], events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Estadísticas propias de equipo por partido (resultado, puntos, vallas invictas y, con los minutos
    de los goles, goles por tramo), con las mismas claves que las de Promiedos: Equipo y Gráficos de
    cualquier temporada. Los minutos salen de las incidencias si cierran con el marcador."""
    minutes: dict[tuple[str, str], list[int]] = {}
    for e in events:
        if e.get("kind") not in ("gol", "penal", "gol_en_contra") or e.get("minute") is None:
            continue
        mine = e["team"] == e["home_team"]
        home = not mine if e["kind"] == "gol_en_contra" else mine
        minutes.setdefault((e["ext_id"], "home" if home else "away"), []).append(int(e["minute"]))
    games = []
    for r in results:
        if r.get("home_goals") is None or r.get("away_goals") is None:
            continue
        mins = {}
        for side in ("home", "away"):
            given = r.get(f"{side}_goal_minutes")
            given = json.loads(given) if isinstance(given, str) else list(given or [])
            mins[f"{side}_goal_minutes"] = given or minutes.get((r["ext_id"], side), [])
        fields = {k: v for k, v in r.items() if k in LeagueResultRecord.model_fields}
        try:
            games.append(LeagueResultRecord.model_validate({**fields, **mins}))
        except ValueError:
            continue  # una fila rara no frena la temporada
    return ltm.team_match_rows(games, {})


def run(
    manifest: dict[str, Any] | None,
    read: Callable[[str], list[dict[str, Any]]],
    out_dir: Path,
    deadline: float,
    clients: dict[str, PoliteClient],
    bzzoiro: bz.BzzoiroClient | None = None,
    budget: int = BZZOIRO_BUDGET,
    api_football: tuple[PoliteClient, str] | None = None,
) -> list[tuple[str, int]]:
    """Arma lo que falta hasta `deadline` y lo escribe en `out_dir`; devuelve lo escrito."""
    current = current_club_names(manifest, read)
    rows: Tables = {v: [] for v in VIEWS + PLAYER_VIEWS + OWN_VIEWS}
    goals: dict[tuple[str, int], list[dict[str, Any]]] = {}
    written = []
    for uid, year in pending(done(manifest)):
        if time.monotonic() > deadline:
            print("Sin tiempo: lo que falta queda para la próxima corrida.", file=sys.stderr)
            break
        try:
            tables = partition(clients, uid, year, current.get(uid, set()))
        except Exception:  # un bug en una liga no tira lo ya armado de las otras
            ex.league_broke(uid)
            continue
        results = tables.get("league_result", [])
        if tables and len(results) > HALF_SEASONS.get((uid, year), -1):
            if (uid, year) in HALF_SEASONS:  # su cálculo por club ya está publicado, con media temporada
                tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
                rows["league_team_match"] += [{**r, **tag} for r in team_matches(results, [])]
            for view, found in tables.items():
                rows[view] += found
            written.append((uid, year))
            print(f"{uid} {year}: {len(results)} partidos.", file=sys.stderr)
    wiki_deadline = min(deadline, time.monotonic() + WIKI_MINUTES * 60)
    for uid, year in scorer_pending(done(manifest)):
        if time.monotonic() > wiki_deadline:
            break
        ruta = f"pais={uid[:3].upper()}/liga={uid}/temporada={year}/league_result.parquet"
        try:
            results = read(ruta)
            wiki = clients[wl.SOURCE]
            titles = wiki_titles(clients[fa.SOURCE], uid, year) if year in SCORER_SEASONS.get(uid, ()) else []
            teams = {r[k] for r in results for k in ("home_team", "away_team")}
            boxes = wiki_boxes(wiki, titles, year) + club_boxes(
                wiki, club_season_titles(wiki, uid, year, teams), year
            )
            lines, events = scorer_lines(boxes, results, year)
        except Exception:  # un artículo raro no corta las otras ligas
            ex.league_broke(uid)
            continue
        if lines or events:  # las incidencias valen aunque no alcancen los goleadores por jugador
            tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
            rows["league_scorer"] += [{**r, **tag} for r in lines]
            rows["league_match_event"] += [{**r, **tag, "season": year} for r in events]
            goals[(uid, year)] = events
            written.append((uid, year))
            print(f"{uid} {year}: {len(lines)} goleadores, {len(events)} goles (Wikipedia).", file=sys.stderr)
    for uid, year in squad_pending(done(manifest)):
        if time.monotonic() > wiki_deadline:
            break
        try:
            results = read(f"pais={uid[:3].upper()}/liga={uid}/temporada={year}/league_result.parquet")
            wiki = clients[wl.SOURCE]
            teams = {r[k] for r in results for k in ("home_team", "away_team")}
            squads = club_squads(wiki, club_season_titles(wiki, uid, year, teams), teams, year)
            have = {r["team_name"] for r in squads}
            squads += es_squads(wiki, uid, year, teams - have)
        except Exception:  # un club raro no corta las otras ligas
            ex.league_broke(uid)
            continue
        if squads:
            tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
            rows["league_squad"] += [{**r, **tag} for r in squads]
            written.append((uid, year))
            print(f"{uid} {year}: {len(squads)} jugadores de plantel (Wikipedia).", file=sys.stderr)
    published = done(manifest)
    for uid, year in team_pending(published):
        base = f"pais={uid[:3].upper()}/liga={uid}/temporada={year}"
        try:
            known = goals.get((uid, year))
            if known is None and "league_match_event" in published[(uid, year)]:
                known = read(f"{base}/league_match_event.parquet")
            found = team_matches(read(f"{base}/league_result.parquet"), known or [])
        except Exception:
            ex.league_broke(uid)
            continue
        if found:
            tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
            rows["league_team_match"] += [{**r, **tag} for r in found]
            written.append((uid, year))
    for uid, year in player_pending(done(manifest)) if bzzoiro is not None else []:
        if time.monotonic() > deadline or budget < CALLS_PER_GAME * lp.PAGE:
            print("Sin consultas o sin tiempo: los jugadores que faltan quedan para mañana.", file=sys.stderr)
            break
        try:
            in_time = int((deadline - time.monotonic()) / SECONDS_PER_CALL)
            tables, used = season_players(bzzoiro, uid, year, min(budget, in_time))
        except bz.BzzoiroError as exc:  # la lista de partidos no llegó
            print(f"Aviso: Bzzoiro no tiene {uid} {year} ({exc}).", file=sys.stderr)
            budget -= 1
            continue
        except Exception:
            ex.league_broke(uid)
            continue
        budget -= used
        if tables:
            for view, found in tables.items():
                rows[view] += found
            written.append((uid, year))
            print(f"{uid} {year}: {len(tables['league_player_profile'])} jugadores.", file=sys.stderr)
    af_budget = af.DAILY_BUDGET
    for uid, year in af_pending(done(manifest)) if api_football is not None else []:
        if time.monotonic() > deadline or af_budget <= 0:
            break
        try:
            raw, used = af.season_rows(*api_football, uid, year, af_budget)
        except af.ApiFootballQuotaError as exc:  # tope de día o minuto: lo bajado queda para mañana
            print(f"API-Football: corte limpio ({exc}). Sigue mañana.", file=sys.stderr)
            break
        except Exception:  # error real (clave, plan, liga, formato): va en rojo y se siguen las otras ligas
            ex.league_broke(uid)
            continue
        af_budget -= used
        profiles = lp.profiles(raw, year) if raw else []
        if profiles:
            tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
            rows["league_player_match"] += [{**r, **tag} for r in raw or []]
            rows["league_player_profile"] += [{**p, **tag} for p in profiles]
            written.append((uid, year))
            print(f"{uid} {year}: {len(profiles)} jugadores (API-Football).", file=sys.stderr)
    if written:
        ex.export(lambda view: rows.get(view, []), out_dir, VIEWS + PLAYER_VIEWS + OWN_VIEWS)
    return sorted(set(written), key=written.index)


def main(argv: list[str] | None = None) -> int:
    from huggingface_hub import hf_hub_download

    parser = argparse.ArgumentParser(description="Historial de temporadas pasadas a Parquet")
    parser.add_argument("--out", required=True, help="carpeta temporal de salida")
    parser.add_argument(
        "--push", action="store_true", help="subir a Hugging Face (HF_TOKEN, HF_DATASET_REPO)"
    )
    parser.add_argument("--minutos", type=float, default=200, help="corte por tiempo antes de subir")
    args = parser.parse_args(argv)
    token, repo = (
        os.environ.get("HF_TOKEN", ""),
        os.environ.get("HF_DATASET_REPO", "pelotheta/pelotheta-futbol"),
    )
    if args.push and not token:
        print("Falta HF_TOKEN.", file=sys.stderr)
        return 2
    import pyarrow.parquet as pq

    manifest = ex.published_manifest(repo, token or None)

    def read(ruta: str) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = pq.read_table(
            hf_hub_download(repo, ruta, repo_type="dataset")
        ).to_pylist()
        return rows

    deadline = time.monotonic() + args.minutos * 60
    names = {wl.SOURCE, sp.SOURCE, sp.LIGAFUTVE_SOURCE, fa.SOURCE, of.SOURCE}
    # El crudo de Bzzoiro solo puede ir al privado: sin él no se piden jugadores (se perderían).
    key, private = os.environ.get("BZZOIRO_API_KEY", ""), os.environ.get("HF_PRIVATE_DATASET_REPO", "")
    bzzoiro = bz.BzzoiroClient(key) if key and private else None
    if bzzoiro is None:
        print("Aviso: sin BZZOIRO_API_KEY y HF_PRIVATE_DATASET_REPO no se suman jugadores.", file=sys.stderr)
    af_key = os.environ.get("API_FOOTBALL_KEY", "")
    with contextlib.ExitStack() as stack:
        clients = {n: stack.enter_context(PoliteClient(n, deadline=deadline)) for n in names}
        af_client = (
            (
                stack.enter_context(PoliteClient(af.SOURCE, min_delay=af.MIN_DELAY, deadline=deadline)),
                af_key,
            )
            if af_key and private
            else None
        )
        written = run(manifest, read, Path(args.out), deadline, clients, bzzoiro, api_football=af_client)
    print(f"{len(written)} temporadas nuevas.", file=sys.stderr)
    if written and args.push:
        has_private = any((Path(args.out) / "privado").glob("**/*.parquet"))
        ex.push(Path(args.out), repo, private if has_private else None, token)
    return 1 if ex.LEAGUE_ERRORS else 0


if __name__ == "__main__":
    raise SystemExit(main())
