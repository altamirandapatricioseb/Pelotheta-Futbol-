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
  Bolivia, Brasil, Perú).
- La tabla oficial de la Wikipedia en inglés (Perú, Venezuela, Brasil B) reemplaza a la calculada.
Antes de 2014 solo se buscan las ligas y años que alguna fuente cubre (hoy, Argentina). De las copas se
publican solo resultados y fichas: una tabla única o situaciones de liga no tienen sentido en una copa.

Jugadores (con BZZOIRO_API_KEY y HF_PRIVATE_DATASET_REPO): Bzzoiro tiene estadísticas por jugador y
partido desde 2018 en las ligas y copas de `bz.LEAGUES`. Igual que la exportación diaria, el crudo va al
dataset privado y los perfiles (cálculo propio) al público. Gasta hasta `BZZOIRO_BUDGET` consultas por
corrida y arma cada liga y temporada entera o nada: la caché no pasa de una corrida a la otra.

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
import io
import os
import re
import sys
import time
import unicodedata
from collections.abc import Callable
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote

from pipeline import export_parquet as ex
from pipeline import league_players as lp
from pipeline import league_wikipedia as lw
from pipeline.models import LeagueResultRecord
from pipeline.season import SEASON_YEAR
from sources import bzzoiro as bz
from sources import futbol_argentino as fa
from sources import openfootball as of
from sources import promiedos as pd
from sources import sportspress as sp
from sources import wikipedia_league as wl
from sources import wikipedia_matches as wm
from sources.http_client import PoliteClient
from sources.wikipedia_league import WikiGame

FIRST_YEAR = fa.FIRST_YEAR
WIKI_FROM = 2014  # Wikipedia y las tablas oficiales: antes no hay artículos con el formato que se lee
CUP_VIEWS = {"league_result", "league_match_info"}
# Artículos de temporadas pasadas que no siguen el nombre de `lw.LEAGUES` (revisados el 8-dic-2026).
HISTORY_TITLES: dict[str, list[tuple[str | None, str]]] = {
    "col-primera-a": [
        ("Apertura", "Torneo Apertura {year} (Colombia)"),
        ("Finalización", "Torneo Finalización {year} (Colombia)"),
    ],
    "bol-primera": [
        ("Apertura", "Torneo Apertura {year} (Bolivia)"),
        ("Clausura", "Torneo Clausura {year} (Bolivia)"),
    ],
    "bra-serie-a": [(None, "Campeonato Brasileño de Fútbol {year}")],
    "per-liga-1": [(None, "Campeonato Descentralizado {year}")],
}
MIN_GAMES = 60  # de un artículo leído a medias (Apertura 2022 de Bolivia: 16 de 240) no se usa nada
VIEWS = ["league_result", "league_standing", "league_situation", "league_match_info", "league_leader"]
Tables = dict[str, list[dict[str, Any]]]
PLAYERS_FROM = 2018  # Bzzoiro: estadísticas por jugador desde 2018 (revisado el 8-dic-2026)
BZZOIRO_BUDGET = 3500  # de 7500 consultas por día; la exportación diaria usa hasta 3000
PLAYER_VIEWS = ["league_player_match", "league_player_profile"]
PLAYER_LEAGUES = [uid for uid in bz.LEAGUES if uid != "csa-eliminatorias"]  # no va por temporada
MIN_SCORER_COVERAGE = 0.9
# Dónde Wikipedia trae las cajas de partido con goleadores (medido el 8-dic-2026): Primera argentina desde
# 2010 (antes no hay anexos de resultados) y las copas desde 2014. Fuera de esto no se pregunta cada día.
SCORER_SEASONS = {
    "arg-liga-profesional-argentina": range(2010, PLAYERS_FROM),
    "csa-copa-libertadores": range(2014, PLAYERS_FROM),
    "csa-copa-sudamericana": range(2014, PLAYERS_FROM),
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


def _wikipedia_history(client: PoliteClient, uid: str, year: int) -> Tables:
    out = lw.collect(client, uid, year, titles=HISTORY_TITLES[uid], min_games=MIN_GAMES)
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


# (nombre de la fuente en el cliente, qué ligas y años cubre, cómo arma las tablas), en orden de preferencia.
RESULT_SOURCES: list[tuple[str, Callable[[str, int], bool], Callable[..., Tables]]] = [
    (wl.SOURCE, lambda uid, year: uid in lw.LEAGUES and year >= WIKI_FROM, _wikipedia),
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
    (wl.SOURCE, lambda uid, year: uid in HISTORY_TITLES and year >= WIKI_FROM, _wikipedia_history),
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
            out.setdefault((m[1], int(m[2])), set()).add(f.get("tabla", ""))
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
    tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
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


def season_players(client: bz.BzzoiroClient, uid: str, year: int, budget: int) -> tuple[Tables, int]:
    """Crudo y perfiles de una liga y temporada, entera o nada; y las consultas gastadas (aproximadas si
    Bzzoiro cortó a mitad de camino)."""
    events = lp.season_events(client, bz.LEAGUES[uid], year)
    used = len(events) // lp.PAGE + 1
    if not events or used + 2 * len(events) > budget:
        return {}, used
    report: dict[str, int] = {}
    try:
        raw = lp.collect(client, bz.LEAGUES[uid], year, report=report, events=events)
    except bz.BzzoiroError as exc:
        print(f"Aviso: Bzzoiro cortó {uid} {year} ({exc}).", file=sys.stderr)
        return {}, used + 2 * len(events)
    used += report.get("consultas_nuevas", 0)
    profiles = lp.profiles(raw, year)
    if not profiles:
        return {}, used
    tag = {"country_code": bz.country_of(uid), "competition_uid": uid}
    return {
        "league_player_match": [{**r, **tag} for r in raw],
        "league_player_profile": [{**p, **tag} for p in profiles],
    }, used


def scorer_pending(published: dict[tuple[str, int], set[str]]) -> list[tuple[str, int]]:
    """(liga, temporada) con resultados y sin goleadores, donde Wikipedia los trae y Bzzoiro no."""
    return sorted(
        (
            (uid, year)
            for (uid, year), have in published.items()
            if year in SCORER_SEASONS.get(uid, ()) and "league_result" in have and "league_scorer" not in have
        ),
        key=lambda job: (-job[1], job[0]),
    )


def wiki_titles(client: PoliteClient, uid: str, year: int) -> list[str]:
    """Artículos de Wikipedia de una liga y temporada: los de `futbol-argentino-data` (cada fila trae el
    suyo), los de las copas y los que ya leen los resultados."""
    if uid in fa.LEAGUES.values():
        rows = csv.DictReader(io.StringIO(client.get(fa.url_of(year)).text()))
        urls = {r["source"] for r in rows if fa.league_of(r["tournament"]) == uid and "/wiki/" in r["source"]}
        return sorted(unquote(u.split("/wiki/", 1)[1]).replace("_", " ") for u in urls)
    if uid in CUP_TITLES:
        return [CUP_TITLES[uid].format(year=year)]
    return [t.format(year=year) for _, t in [*lw.LEAGUES.get(uid, []), *HISTORY_TITLES.get(uid, [])]]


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


def scorer_lines(boxes: list[wm.Box], results: list[dict[str, Any]], year: int) -> list[dict[str, Any]]:
    """Una fila por goleador y partido, con los clubes como en los resultados publicados. Vacío si las
    cajas completas cubren menos de `MIN_SCORER_COVERAGE` de los partidos."""
    by_date: dict[str, list[dict[str, Any]]] = {}
    for r in results:
        by_date.setdefault(str(r["match_date"])[:10], []).append(r)

    def same(a: str, b: str) -> bool:
        return bool(_core(a) & _core(b))

    rows: dict[tuple[Any, str, str], dict[str, Any]] = {}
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
            if goal.kind == "autogol":
                row["own_goals"] += 1
            else:
                row["goals"] += 1
                row["penalty_goals"] += goal.kind == "penal"
    played = sum(1 for r in results if r.get("home_goals") is not None)
    if not played or len(matched) < MIN_SCORER_COVERAGE * played:
        return []
    return list(rows.values())


def run(
    manifest: dict[str, Any] | None,
    read: Callable[[str], list[dict[str, Any]]],
    out_dir: Path,
    deadline: float,
    clients: dict[str, PoliteClient],
    bzzoiro: bz.BzzoiroClient | None = None,
    budget: int = BZZOIRO_BUDGET,
) -> list[tuple[str, int]]:
    """Arma lo que falta hasta `deadline` y lo escribe en `out_dir`; devuelve lo escrito."""
    current = current_club_names(manifest, read)
    rows: Tables = {v: [] for v in VIEWS + PLAYER_VIEWS + ["league_scorer"]}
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
        if tables:
            for view, found in tables.items():
                rows[view] += found
            written.append((uid, year))
            print(f"{uid} {year}: {len(tables.get('league_result', []))} partidos.", file=sys.stderr)
    for uid, year in scorer_pending(done(manifest)):
        if time.monotonic() > deadline:
            break
        ruta = f"pais={uid[:3].upper()}/liga={uid}/temporada={year}/league_result.parquet"
        try:
            lines = scorer_lines(
                wiki_boxes(clients[wl.SOURCE], wiki_titles(clients[fa.SOURCE], uid, year), year),
                read(ruta),
                year,
            )
        except Exception:  # un artículo raro no corta las otras ligas
            ex.league_broke(uid)
            continue
        if lines:
            tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
            rows["league_scorer"] += [{**r, **tag} for r in lines]
            written.append((uid, year))
            print(f"{uid} {year}: {len(lines)} goleadores por partido (Wikipedia).", file=sys.stderr)
    for uid, year in player_pending(done(manifest)) if bzzoiro is not None else []:
        if time.monotonic() > deadline or budget < 2 * lp.PAGE:
            print("Sin consultas o sin tiempo: los jugadores que faltan quedan para mañana.", file=sys.stderr)
            break
        try:
            tables, used = season_players(bzzoiro, uid, year, budget)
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
    if written:
        ex.export(lambda view: rows.get(view, []), out_dir, VIEWS + PLAYER_VIEWS + ["league_scorer"])
    return written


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
    with contextlib.ExitStack() as stack:
        clients = {n: stack.enter_context(PoliteClient(n, deadline=deadline)) for n in names}
        written = run(manifest, read, Path(args.out), deadline, clients, bzzoiro)
    print(f"{len(written)} temporadas nuevas.", file=sys.stderr)
    if written and args.push:
        has_private = any((Path(args.out) / "privado").glob("**/*.parquet"))
        ex.push(Path(args.out), repo, private if has_private else None, token)
    return 1 if ex.LEAGUE_ERRORS else 0


if __name__ == "__main__":
    raise SystemExit(main())
