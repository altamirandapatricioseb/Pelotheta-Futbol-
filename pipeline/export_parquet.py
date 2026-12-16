"""Exportador a Parquet de la capa fría (etapa 3 de docs/plan-escala-conmebol.md).

Lee las vistas `api` (lo mismo que ya muestra la web), las parte por país, equipo o liga y
temporada, y escribe Parquet con zstd más un `manifest.json` con versión, filas, hash y licencia
de cada archivo. Separa lo publicable de lo que no se puede redistribuir:

- `publico/`: tablas de licencia abierta y filas de fuentes que permiten compartir con atribución.
- `privado/`: el resto (estadísticas crudas de fuentes que prohíben redistribuirlas). Nunca va a
  un repositorio público; `push` lo sube solo a un dataset privado.

Formato versionado: cada Parquet lleva `schema_version` en sus metadatos. Si cambia una columna,
sube SCHEMA_VERSION y se anota la migración en docs/formato-parquet.md.

Uso:
    uv run python -m pipeline.export_parquet --out <carpeta>          # solo escribe
    uv run python -m pipeline.export_parquet --out <carpeta> --push   # y sube a Hugging Face
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import traceback
import unicodedata
from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import httpx
import pyarrow as pa
import pyarrow.parquet as pq
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from pipeline.season import SEASON_YEAR

SCHEMA_VERSION = 1
TIMEOUT = 60
PAGE = 1000

# Fuentes cuyas filas se pueden redistribuir (con la atribución del manifiesto).
OPEN_SOURCES = {
    "promiedos": "Promiedos (promiedos.com.ar): «puede ser compartida libremente … "
    "siempre y cuando sea citada su fuente»",
    "transfermarkt_datasets": "transfermarkt-datasets (CC0)",
    "wikipedia": "Wikipedia (CC BY-SA 4.0)",
    "comunidadfutve": "Comunidad FUTVE (comunidadfutve.com): resultados de la Liga FUTVE, citando la fuente",
    "wikidata": "Wikidata (CC0)",
    "openfootball": "OpenFootball (CC0)",
    "ligafutve": "Liga FUTVE (ligafutve.org): resultados de la Liga FUTVE, citando la fuente",
    "futbol_argentino_data": "futbol-argentino-data (github.com/rhinoah/futbol-argentino-data), "
    "de Wikipedia en español (CC BY-SA 4.0)",
    "pelotheta": "Cálculo propio de Pelotheta Θ",
}

# shortcut: hoy solo hay datos de Boca y de la Liga Profesional; en la etapa 5 salen de api.team_identity.
COUNTRY, FOCUS_TEAM, FOCUS_LEAGUE = "ARG", "arg-boca-juniors", "arg-liga-profesional-argentina"


@dataclass(frozen=True)
class Table:
    view: str
    scope: str  # "equipo", "liga" o "referencia"
    license: str  # "abierta" o "restringida"
    note: str
    sources: tuple[str, ...] = ("pelotheta",)  # origen cuando la vista no trae columna `source`
    row_source: bool = True  # False si `source` describe el dato y no de dónde salió la fila


TABLES = [
    Table("boca_match", "equipo", "abierta", "Resultados de Promiedos", ("promiedos",)),
    Table("match_lineup", "equipo", "abierta", "Alineaciones de Promiedos", ("promiedos",)),
    Table("boca_formation", "equipo", "abierta", "Formaciones por fuente"),
    Table("boca_absence", "equipo", "abierta", "Bajas de Promiedos"),
    Table("player_summary", "equipo", "abierta", "Minutos, goles y tarjetas desde Promiedos", ("promiedos",)),
    Table("situational_match", "equipo", "abierta", "Situaciones: cálculo propio sobre resultados"),
    Table("situational_result", "equipo", "abierta", "Situaciones: cálculo propio sobre resultados"),
    Table("player_alternative", "equipo", "abierta", "Alternativas: salida de modelo propio"),
    Table("match_prediction", "equipo", "abierta", "Predictor: salida de modelo propio"),
    Table("team_strength", "liga", "abierta", "Fuerza de equipos: parámetros de modelo propio"),
    Table("league_result", "liga", "abierta", "Resultados de liga (filas por fuente)"),
    Table("league_standing", "liga", "abierta", "Tablas (filas por fuente)"),
    Table("league_leader", "liga", "abierta", "Goleadores y líderes (filas por fuente)"),
    Table("club_rating", "liga", "abierta", "Elo (filas por fuente)"),
    Table("coverage", "referencia", "abierta", "Cobertura por época: cálculo propio"),
    Table("team_identity", "referencia", "abierta", "Ids estables y alias: propio"),
    Table("stat_catalog", "referencia", "abierta", "Catálogo de estadísticas: propio", row_source=False),
    # Estadísticas crudas o casi crudas de fuentes que prohíben redistribuirlas como dataset.
    Table(
        "player_match_value",
        "equipo",
        "restringida",
        "Stats por jugador",
        ("bzzoiro", "statshub", "scoutingstats"),
    ),
    Table("team_match_value", "equipo", "restringida", "Stats de equipo", ("scoutingstats",)),
    Table("stat_match_value", "equipo", "restringida", "Valores por partido derivados 1 a 1 del crudo"),
    Table("boca_shot", "equipo", "restringida", "Tiros con coordenadas (StrikerAPI)"),
    Table("boca_momentum", "equipo", "restringida", "Momentum (ScoutingStats)"),
    Table("player_pool", "liga", "restringida", "Mercado: valores CC0 con stats de fuentes cerradas"),
    Table("player_style", "equipo", "restringida", "Estilos: incluye features crudas por 90"),
    Table("market_value_prediction", "equipo", "restringida", "Valor: incluye features crudas"),
    Table("club_season_stat", "liga", "restringida", "Promedios de clubes (StrikerAPI)"),
    # El resto de lo que la base muestra de Boca: al cerrar la temporada, la base pasa a la siguiente y
    # esto queda en su partición. Privado: mezcla fuentes cerradas. Los demás clubes tienen lo mismo en
    # las tablas `league_*`.
    *(
        Table(view, "equipo", "restringida", note)
        for view, note in (
            ("team_match_master", "Partidos con todas sus estadísticas"),
            ("player_master", "Tabla maestra del plantel"),
            ("player_profile", "Fichas de jugadores"),
            ("player_position", "Posición más jugada"),
            ("player_shot_totals", "Remates por jugador y competición"),
            ("player_stat_totals", "Totales por jugador y competición"),
            ("team_window_value", "Métricas de equipo por competición"),
            ("stat_value_detail", "Detalle de los índices propios"),
            ("stat_test", "Pruebas estadísticas"),
            ("conclusion", "Conclusiones de la temporada"),
            ("boca_weather", "Clima por partido"),
            ("boca_penalty", "Penales"),
            ("match_context", "Técnicos y estadio por partido"),
            ("boca_competition_metric", "Métricas por competición"),
            ("market_value_coef", "Coeficientes del modelo de valor"),
        )
    ),
    Table("referee_stats", "liga", "restringida", "Árbitros de la liga"),
    Table("league_absences", "liga", "restringida", "Lesionados y suspendidos por club"),
    # Toda la liga desde Bzzoiro (no pasan por Supabase: no entran en 500 MB).
    Table("league_player_match", "liga", "restringida", "Crudo por jugador y partido", ("bzzoiro",)),
    Table("league_player_profile", "liga", "abierta", "Percentiles por posición: cálculo propio"),
    Table("league_fixture", "liga", "abierta", "Próximos partidos de la liga (Promiedos)"),
    Table("league_team_match", "liga", "abierta", "Estadísticas de equipo por partido (Promiedos)"),
    Table("league_prediction", "liga", "abierta", "Backtest del predictor: modelo propio"),
    Table("league_player_projection", "liga", "abierta", "Rendimiento, Mejoría y Potencial: cálculo propio"),
    Table(
        "league_player_line", "liga", "abierta", "Minutos, goles y tarjetas por jugador y partido (Promiedos)"
    ),
    Table("league_scorer", "liga", "abierta", "Goleadores por partido de temporadas pasadas (Wikipedia)"),
    Table(
        "league_situation",
        "liga",
        "abierta",
        "Situaciones por club: cálculo propio sobre resultados y minutos de gol",
        ("promiedos", "pelotheta"),
    ),
    Table(
        "league_market_value",
        "liga",
        "abierta",
        "Valor esperado por un modelo propio sobre valores CC0",
        ("transfermarkt_datasets", "pelotheta"),
    ),
    Table("model_run", "liga", "abierta", "Parámetros y métricas de modelos propios", row_source=False),
    Table(
        "league_player_projection_series",
        "liga",
        "abierta",
        "Rendimiento, Mejoría y Potencial a la fecha de cada partido: cálculo propio",
    ),
    Table(
        "league_market_value_coef",
        "liga",
        "abierta",
        "Coeficientes del modelo de valor de cada liga: cálculo propio",
        ("transfermarkt_datasets", "pelotheta"),
    ),
    Table(
        "league_market_value_history",
        "liga",
        "abierta",
        "Historial de valuaciones de transfermarkt-datasets (CC0)",
        ("transfermarkt_datasets",),
    ),
    # Aparte de league_result: los lectores de la temporada en curso no filtran por año.
    Table("league_result_previous", "liga", "abierta", "Resultados de liga de la temporada anterior"),
    # Ficha, incidencias, bajas y plantel de cualquier club (Promiedos, Wikipedia, FUTVE; clima: Open-Meteo).
    Table(
        "league_match_info",
        "liga",
        "abierta",
        "Ficha del partido (Promiedos, Wikipedia, FUTVE; clima de Open-Meteo, CC BY 4.0)",
    ),
    Table("league_match_event", "liga", "abierta", "Incidencias con minuto (Promiedos)"),
    Table("league_match_absence", "liga", "abierta", "Bajas por partido con motivo (Promiedos)"),
    Table("league_squad", "liga", "abierta", "Plantel de cada club (Promiedos)"),
    # Del mismo partido que ya se baja para los jugadores: estadísticas con xG, remates y momentum.
    Table(
        "league_team_match_adv",
        "liga",
        "restringida",
        "Estadísticas de equipo por partido con xG",
        ("bzzoiro", "scoutingstats"),
    ),
    Table("league_match_shot", "liga", "restringida", "Remates con coordenadas y xG", ("bzzoiro",)),
    Table(
        "league_match_momentum", "liga", "restringida", "Momentum por minuto", ("bzzoiro", "scoutingstats")
    ),
]
# Tablas que no son vistas de Supabase: las arma `pipeline.league_players` desde Bzzoiro.
LEAGUE_PLAYER_VIEWS = {"league_player_match", "league_player_profile"}
# Privadas de cada partido que salen de las mismas fuentes (`extras` de Bzzoiro y ScoutingStats).
LEAGUE_MATCH_VIEWS = {"league_team_match_adv", "league_match_shot", "league_match_momentum"}
# Las que arma solo el exportador (fuentes web y cálculos propios): pedirlas a Supabase da 404.
EXPORT_ONLY_VIEWS = (
    LEAGUE_PLAYER_VIEWS
    | LEAGUE_MATCH_VIEWS
    | {
        "league_fixture",
        "league_team_match",
        "league_prediction",
        "league_player_projection",
        "league_player_line",
        "league_scorer",
        "league_situation",
        "league_market_value",
        "league_result_previous",
        "league_player_projection_series",
        "league_market_value_coef",
        "league_market_value_history",
        "league_match_info",
        "league_match_event",
        "league_match_absence",
        "league_squad",
    }
)
BY_VIEW = {t.view: t for t in TABLES}

Fetch = Callable[[str], list[dict[str, Any]]]


def _transient(exc: BaseException) -> bool:
    """Error de Supabase que vale reintentar: red, 429 o 5xx. Un 4xx es un bug y falla enseguida."""
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code == 429 or exc.response.status_code >= 500
    return isinstance(exc, httpx.TransportError)


def fetch_view(url: str, key: str, client: httpx.Client, view: str) -> list[dict[str, Any]]:
    @retry(retry=retry_if_exception(_transient), wait=wait_exponential(multiplier=2, max=30),
           stop=stop_after_attempt(4), reraise=True)  # fmt: skip
    def page_at(offset: int) -> list[dict[str, Any]]:
        response = client.get(
            f"{url.rstrip('/')}/rest/v1/{view}",
            params={"select": "*", "limit": str(PAGE), "offset": str(offset)},
            headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept-Profile": "api"},
        )
        response.raise_for_status()
        page: list[dict[str, Any]] = response.json()
        return page

    rows: list[dict[str, Any]] = []
    while True:
        page = page_at(len(rows))
        rows.extend(page)
        if len(page) < PAGE:
            return rows


def year_of(row: dict[str, Any], match_years: dict[Any, int]) -> int | None:
    for col in ("season_year", "season"):
        value = row.get(col)
        if value not in (None, "") and str(value)[:4].isdigit():
            return int(str(value)[:4])
    if row.get("match_id") in match_years:
        return match_years[row["match_id"]]
    for col in ("match_date", "as_of"):
        if row.get(col):
            return int(str(row[col])[:4])
    return None


def partition(table: Table, year: int | None, row: dict[str, Any] | None = None) -> str:
    """Carpeta de la fila. Las tablas de toda una liga (etapa 5j) traen su país (`country_code`, FIFA)
    y su competición (`competition_uid`) en cada fila; las que no, son de Boca y la Liga Profesional."""
    if table.scope == "referencia":
        return "referencia"
    row = row or {}
    country = row.get("country_code") or COUNTRY
    league = row.get("competition_uid") or FOCUS_LEAGUE
    owner = f"equipo={FOCUS_TEAM}" if table.scope == "equipo" else f"liga={league}"
    return f"pais={country}/{owner}/temporada={year if year is not None else 'sin-fecha'}"


def is_open(table: Table, row: dict[str, Any]) -> bool:
    """Una fila es publicable si su tabla es abierta y, si trae fuente, la fuente lo permite."""
    if table.license != "abierta":
        return False
    source = row.get("source") if table.row_source else None
    return source is None or source in OPEN_SOURCES


def to_table(rows: list[dict[str, Any]]) -> pa.Table:
    # Los jsonb (stats, features…) van como texto JSON: esquema estable aunque cambien sus claves.
    flat = [
        {k: json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v for k, v in r.items()}
        for r in rows
    ]
    # from_pylist toma las columnas de la primera fila: se arman con todas las claves, en orden de aparición.
    cols = list(dict.fromkeys(k for r in flat for k in r))
    return pa.Table.from_pydict({c: [r.get(c) for r in flat] for c in cols})


def write_file(path: Path, rows: list[dict[str, Any]], table: Table, visibility: str) -> dict[str, Any]:
    data = to_table(rows)
    from_rows = {str(r["source"]) for r in rows if r.get("source")} if table.row_source else set()
    sources = sorted(from_rows) or list(table.sources)
    data = data.replace_schema_metadata(
        {
            "schema_version": str(SCHEMA_VERSION),
            "tabla": table.view,
            "licencia": table.license if visibility == "publico" else "restringida",
            "fuentes": ",".join(sources),
        }
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(data, path, compression="zstd", compression_level=9)
    body = path.read_bytes()
    return {
        "tabla": table.view,
        "filas": len(rows),
        "bytes": len(body),
        "sha256": hashlib.sha256(body).hexdigest(),
        "licencia": table.license if visibility == "publico" else "restringida",
        "fuentes": sources,
        "atribucion": [OPEN_SOURCES[s] for s in sources if s in OPEN_SOURCES],
        "nota": table.note,
    }


def export(fetch: Fetch, out: Path, views: Iterable[str] | None = None) -> dict[str, dict[str, Any]]:
    """Escribe `out/publico` y `out/privado`; devuelve el manifiesto de cada uno."""
    chosen = [BY_VIEW[v] for v in views] if views else TABLES
    cache: dict[str, list[dict[str, Any]]] = {}

    def rows_of(view: str) -> list[dict[str, Any]]:
        if view not in cache:
            cache[view] = fetch(view)
        return cache[view]

    match_years = {
        r["match_id"]: int(str(r["match_date"])[:4]) for r in rows_of("boca_match") if r.get("match_date")
    }
    # shortcut: lo que no trae fecha (agregados de la temporada) va a la temporada en curso;
    # en la etapa 5 cada agregado se calcula y se guarda con su temporada.
    current = max(match_years.values(), default=None)
    manifests: dict[str, dict[str, Any]] = {}
    files: dict[str, list[dict[str, Any]]] = {"publico": [], "privado": []}
    for table in chosen:
        groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        for row in rows_of(table.view):
            visibility = "publico" if is_open(table, row) else "privado"
            year = year_of(row, match_years)
            groups[(visibility, partition(table, current if year is None else year, row))].append(row)
        for (visibility, part), rows in sorted(groups.items()):
            rel = f"{part}/{table.view}.parquet"
            entry = write_file(out / visibility / rel, rows, table, visibility)
            files[visibility].append({"ruta": rel, **entry})
    now = datetime.now(UTC).isoformat(timespec="seconds")
    for visibility, entries in files.items():
        manifest = {
            "schema_version": SCHEMA_VERSION,
            "generado": now,
            "visibilidad": visibility,
            "archivos": entries,
        }
        (out / visibility).mkdir(parents=True, exist_ok=True)
        (out / visibility / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8"
        )
        manifests[visibility] = manifest
    (out / "publico" / "README.md").write_text(dataset_card(manifests["publico"]), "utf-8")
    return manifests


def dataset_card(manifest: dict[str, Any]) -> str:
    """Tarjeta del dataset (Hugging Face la exige): licencia, atribuciones y formato."""
    credits = sorted({a for f in manifest["archivos"] for a in f["atribucion"]})
    return "\n".join(
        [
            "---",
            "license: other",
            "license_name: mixta-con-atribucion",
            "language: [es]",
            "tags: [football, soccer, conmebol, parquet]",
            "---",
            "",
            "# Pelotheta Θ: archivo de fútbol de la Conmebol",
            "",
            f"Formato Parquet (zstd), `schema_version` {manifest['schema_version']}, particionado "
            "`pais=/equipo=|liga=/temporada=/tabla.parquet`. `manifest.json` lista cada archivo con filas, "
            "hash SHA-256, licencia y fuentes.",
            "",
            "Los datos faltantes son `null`, nunca `0`: la tabla `referencia/coverage.parquet` dice qué hay "
            "en cada competición y temporada.",
            "",
            "## Fuentes y atribución",
            "",
            *[f"- {c}" for c in credits],
            "",
            "Las estadísticas de fuentes que no permiten redistribuir sus datos no están en este dataset.",
            "",
        ]
    )


# Desde esta temporada los datos se juntan en vivo: son más que los que el historial puede volver a pedir.
LIVE_SINCE = 2026


def is_frozen(ruta: str, today: date) -> bool:
    """Partición de una temporada en vivo que ya cerró: lo publicado no se pisa más. Cierra el 1 de enero
    y no el 1 de febrero porque en enero las fuentes ya pasan a la temporada nueva y vaciarían la vieja.
    Lo de `equipo=` sale de la base, que recién cierra la temporada con la actualización del 1 de enero:
    se congela el 1 de febrero, cuando la base cambia de temporada.
    Con `SEASON_YEAR` fijo en el entorno se puede reprocesar ese año a mano."""
    found = re.search(r"/temporada=(\d{4})/", ruta)
    if not found or ruta.endswith("/league_result_previous.parquet"):
        return False
    year = int(found[1])
    current = today.year - 1 if "/equipo=" in ruta and today.month < 2 else today.year
    return LIVE_SINCE <= year < current and os.environ.get("SEASON_YEAR", "").strip() != str(year)


def keep_published(folder: Path, published: dict[str, Any] | None, today: date | None = None) -> None:
    """Las temporadas cerradas (`is_frozen`) quedan como se publicaron. Además, lo que esta
    corrida no reescribió (una liga sin turno o con error, una fase caída) sigue en el
    manifest con el archivo de la corrida anterior, que sigue en el repo: la web no lo pierde por una
    noche mala. Solo con la misma versión de esquema y tablas que todavía existen."""
    if not published or published.get("schema_version") != SCHEMA_VERSION:
        return
    path = folder / "manifest.json"
    manifest = json.loads(path.read_text("utf-8"))
    today = today or date.today()
    frozen = {r for f in published.get("archivos", []) if is_frozen(r := str(f.get("ruta")), today)}
    for f in manifest["archivos"]:
        if f["ruta"] in frozen:
            (folder / f["ruta"]).unlink(missing_ok=True)  # si no, la subida pisa el publicado
    manifest["archivos"] = [f for f in manifest["archivos"] if f["ruta"] not in frozen]
    written = {f["ruta"] for f in manifest["archivos"]}
    manifest["archivos"] += [
        f for f in published.get("archivos", []) if f.get("ruta") not in written and f.get("tabla") in BY_VIEW
    ]
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8")
    if (folder / "README.md").exists():
        (folder / "README.md").write_text(dataset_card(manifest), "utf-8")


def published_manifest(repo: str, token: str | None) -> dict[str, Any] | None:
    """El manifest que está hoy en el repo de Hugging Face; None si todavía no hay."""
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import EntryNotFoundError, RepositoryNotFoundError

    try:
        path = hf_hub_download(repo, "manifest.json", repo_type="dataset", token=token)
    except (EntryNotFoundError, RepositoryNotFoundError):
        return None
    manifest: dict[str, Any] = json.loads(Path(path).read_text("utf-8"))
    return manifest


def push(out: Path, public_repo: str, private_repo: str | None, token: str) -> None:
    from huggingface_hub import HfApi

    api = HfApi(token=token)
    # Primero el privado: el manifest público es el checkpoint del historial, y una temporada que figura
    # ahí sin su crudo no se vuelve a pedir.
    if private_repo:
        if not api.repo_info(private_repo, repo_type="dataset").private:
            raise SystemExit(f"{private_repo} no es privado: no se sube el crudo restringido")
        keep_published(out / "privado", published_manifest(private_repo, token))
        api.upload_folder(
            repo_id=private_repo,
            repo_type="dataset",
            folder_path=out / "privado",
            commit_message=f"Exportación schema_version {SCHEMA_VERSION}",
        )
    keep_published(out / "publico", published_manifest(public_repo, token))
    api.upload_folder(
        repo_id=public_repo,
        repo_type="dataset",
        folder_path=out / "publico",
        commit_message=f"Exportación schema_version {SCHEMA_VERSION}",
    )


# El workflow corta a los 240 minutos: cada fase trabaja solo hasta su minuto límite desde el arranque
# (no empieza ligas nuevas ni baja partidos nuevos) y deja el resto para la próxima corrida. Con topes
# por cantidad, una corrida lenta (la del 26-nov) llegó al corte sin subir nada. Los 35 minutos que
# quedan después de los modelos son para Supabase, escribir los Parquet y subirlos.
PHASE_END_MINUTES = {
    "bzzoiro": 70,
    "scoutingstats": 110,
    "promiedos": 170,
    "wikipedia": 185,
    "mercado": 195,
    "modelos": 205,
}
_START = time.monotonic()


def time_left(phase: str) -> float:
    """Segundos que le quedan a la fase hasta su minuto límite."""
    return _START + PHASE_END_MINUTES[phase] * 60 - time.monotonic()


def within_time(source: str, budget: int, seconds_each: float) -> int:
    """Páginas nuevas que entran en el tiempo que le queda a la fuente, sin pasar su tope."""
    return max(0, min(budget, int(time_left(source) / seconds_each)))


def out_of_time(phase: str, uid: str) -> bool:
    """Pasado el minuto límite de la fase no se empieza otra liga: queda para la próxima corrida."""
    if time_left(phase) > 0:
        return False
    print(f"{uid}: sin tiempo para {phase}, queda para la próxima corrida.", file=sys.stderr)
    return True


def phase_end(phase: str) -> float:
    """Instante (time.monotonic) del minuto límite de la fase: el tope de su PoliteClient."""
    return _START + PHASE_END_MINUTES[phase] * 60


# Ligas con un error inesperado (un bug, no la red): se saltean, se sube lo demás y main termina con 1.
LEAGUE_ERRORS: list[str] = []


def league_broke(uid: str) -> None:
    """Una liga que falla por un bug no se lleva puesta la fase: queda el error en stderr y se sigue."""
    traceback.print_exc()
    print(f"Aviso: {uid} falló; se exporta sin esa liga.", file=sys.stderr)
    LEAGUE_ERRORS.append(uid)


def timed(phase: str, step: Callable[[], Any], failed: list[str] | None = None, fallback: Any = None) -> Any:
    """Corre una fase y deja en stderr cuánto tardó y en qué minuto de la corrida terminó.

    Con `failed`, una fase que falla no corta la corrida: deja el error en stderr, se anota y devuelve
    `fallback`. Así se suben las demás tablas y `main` termina con error para que se abra el issue."""
    began = time.monotonic()
    try:
        result = step()
    except Exception:
        if failed is None:
            raise
        traceback.print_exc()
        print(f"Aviso: falló la fase {phase}; se exporta sin ella.", file=sys.stderr)
        failed.append(phase)
        result = fallback
    now = time.monotonic()
    print(f"Fase {phase}: {(now - began) / 60:.1f} min (minuto {(now - _START) / 60:.0f})", file=sys.stderr)
    return result


def supabase_fetch(
    supabase: Fetch,
    league_rows: dict[str, list[dict[str, Any]]],
    other_leagues: dict[str, list[dict[str, Any]]],
) -> Fetch:
    """Filas de cada tabla: las vistas de Supabase o lo armado acá, más lo de las otras ligas. Lo que sale
    de Promiedos de la Liga Profesional va con los nombres de sus clubes en Supabase."""
    cached: list[list[dict[str, Any]]] = []

    # Una sola consulta de resultados: la piden el backtest, el Parquet y los nombres.
    def results() -> list[dict[str, Any]]:
        if not cached:
            cached.append(supabase("league_result"))
        return cached[0]

    def fetch(view: str) -> list[dict[str, Any]]:
        own = view in league_rows or view in EXPORT_ONLY_VIEWS
        rows = league_rows.get(view, []) if own else results() if view == "league_result" else supabase(view)
        extra = other_leagues.get(view, [])
        focus = [r for r in extra if r.get("competition_uid") == FOCUS_LEAGUE]
        if not focus or view not in FOCUS_NAMES:
            return rows + extra
        rest = [r for r in extra if r.get("competition_uid") != FOCUS_LEAGUE]
        focus = with_names_of(focus, FOCUS_NAMES[view], results())
        return (merge_results(rows, focus) if view == "league_result" else rows + focus) + rest

    return fetch


# De la Liga Profesional, Supabase trae resultados, tablas, líderes y próximos de la corrida diaria. Promiedos
# suma lo que la base no guarda de los 30 clubes: estadísticas de equipo, jugadores por partido y minutos
# de gol.
FOCUS_NAMES = {
    "league_result": ("home_team", "away_team"),
    "league_team_match": ("team_name", "opponent"),
    "league_player_line": ("team_name", "opponent"),
    # Ficha, incidencias, bajas y plantel de los 30 clubes: la base los guarda solo de Boca.
    "league_match_info": ("home_team", "away_team"),
    "league_match_event": ("home_team", "away_team", "team"),
    "league_match_absence": ("team",),
    "league_squad": ("team_name",),
}
GOAL_MINUTES = ("home_goal_minutes", "away_goal_minutes")


def with_names_of(
    rows: list[dict[str, Any]], cols: tuple[str, ...], base: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Filas de Promiedos con el nombre de cada club en los resultados de Supabase («Sarmiento» →
    «Sarmiento Junín», «Estudiantes» → «Estudiantes RC»): un club, un nombre en todas las tablas."""
    # Solo los nombres de Promiedos de la última temporada: las grafías de StrikerAPI («Talleres (Córdoba)»)
    # nunca cruzan exacto y atraerían por una palabra a clubes que no tienen par.
    own = [r for r in base if r.get("source") == "promiedos"]
    last = max((r.get("season") or 0 for r in own), default=0)
    recent = [r for r in own if (r.get("season") or 0) == last]
    targets = {r[c] for r in recent for c in ("home_team", "away_team") if r.get(c)}
    alias = match_club_names({r[c] for r in rows for c in cols if r.get(c)}, targets)
    return [{**r, **{c: alias.get(r[c], r[c]) for c in cols if r.get(c)}} for r in rows]


def merge_results(base: list[dict[str, Any]], crawl: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Resultados de Supabase con los minutos de gol de Promiedos (mismo partido y mismo marcador), más los
    partidos que la base todavía no tiene. Una fila de Promiedos por partido: se cruzan por id y por fecha
    y clubes (con los nombres ya unificados)."""

    def game(r: dict[str, Any]) -> tuple[str, Any, Any]:
        return str(r.get("match_date"))[:10], r.get("home_team"), r.get("away_team")

    by_id = {r["ext_id"]: r for r in crawl if r.get("ext_id")}
    ids = {r.get("ext_id") for r in base if r.get("source") == "promiedos"}
    games = {game(r) for r in base}  # de cualquier fuente: el partido ya está aunque lo traiga otra
    out = []
    for r in base:
        hit = by_id.get(r.get("ext_id")) if r.get("source") == "promiedos" else None
        score = (r.get("home_goals"), r.get("away_goals"))
        if hit and (hit.get("home_goals"), hit.get("away_goals")) == score:
            out.append({**r, **{c: hit.get(c) for c in GOAL_MINUTES if r.get(c) is None}})
        else:
            out.append(r)
    return out + [r for r in crawl if r.get("ext_id") not in ids and game(r) not in games]


# Tope de consultas nuevas a Bzzoiro por exportación: la cuota es de 7 500 por día y la corrida diaria
# usa una parte. Una temporada entera de las 13 competiciones son ~6 600; se completa en pocas corridas.
BZZOIRO_BUDGET = 3000


def league_player_rows(season_year: int = SEASON_YEAR) -> dict[str, list[dict[str, Any]]]:
    """Crudo y perfiles de jugadores de todas las competiciones de Bzzoiro en la Conmebol (etapa 5j-2).

    Cada fila lleva su país y su competición: el exportador la guarda en su liga. Los percentiles se
    calculan dentro de cada competición. Vacío (con aviso) sin clave o sin red."""
    from pipeline import league_players as lp
    from sources import bzzoiro as bz

    out: dict[str, list[dict[str, Any]]] = {v: [] for v in LEAGUE_PLAYER_VIEWS}
    key = os.environ.get("BZZOIRO_API_KEY", "")
    if not key:
        print("Aviso: sin BZZOIRO_API_KEY no se exportan los jugadores de las ligas.", file=sys.stderr)
        return out
    client, budget = bz.BzzoiroClient(api_key=key), BZZOIRO_BUDGET
    for uid, league_id in bz.LEAGUES.items():
        if out_of_time("bzzoiro", uid):
            continue
        report: dict[str, int] = {}
        extras: dict[str, list[dict[str, Any]]] = {}
        try:
            raw = lp.collect(
                client,
                league_id,
                season_year,
                max_new=within_time("bzzoiro", budget, 1.2),
                report=report,
                extras=extras,
                league_uid=uid,
            )
            profiles = lp.profiles(raw, season_year)
        except bz.BzzoiroError as exc:
            print(f"Aviso: Bzzoiro no respondió en {uid} ({exc}).", file=sys.stderr)
            continue
        except Exception:
            league_broke(uid)
            continue
        finally:
            budget -= report.get("consultas_nuevas", 0)
        if report.get("pendientes"):
            print(f"{uid}: {report['pendientes']} partidos quedan para la próxima corrida.", file=sys.stderr)
        tag = {"country_code": bz.country_of(uid), "competition_uid": uid}
        for view, rows in extras.items():
            out.setdefault(view, []).extend({**r, **tag} for r in rows)
        out["league_player_match"] += [{**r, **tag} for r in raw]
        out["league_player_profile"] += [{**p, **tag} for p in profiles]
    return out


# Tope de páginas nuevas de ScoutingStats por exportación (3 s cada una: ~30 minutos).
SCOUTING_BUDGET = 600


def league_scouting_rows(season_year: int = SEASON_YEAR) -> dict[str, list[dict[str, Any]]]:
    """Crudo y perfiles de las ligas que solo cubre ScoutingStats (etapa 5j-3), con país y liga."""
    from pipeline import league_players as lp
    from pipeline import league_scouting as ls
    from sources import scoutingstats as ss
    from sources.http_client import FetchError, PoliteClient, RetryableFetchError

    out: dict[str, list[dict[str, Any]]] = {v: [] for v in LEAGUE_PLAYER_VIEWS}
    budget = SCOUTING_BUDGET
    with PoliteClient(ss.SOURCE, deadline=phase_end("scoutingstats")) as client:
        for uid, (path, slug) in ss.LEAGUES.items():
            if out_of_time("scoutingstats", uid):
                continue
            report: dict[str, int] = {}
            extras: dict[str, list[dict[str, Any]]] = {}
            try:
                raw = ls.collect(
                    client,
                    path,
                    slug,
                    season_year,
                    max_new=within_time("scoutingstats", budget, 3.5),
                    report=report,
                    extras=extras,
                    league_uid=uid,
                )
                profiles = lp.profiles(raw, season_year)
            except (FetchError, RetryableFetchError) as exc:
                print(f"Aviso: ScoutingStats no respondió en {uid} ({exc}).", file=sys.stderr)
                continue
            except Exception:
                league_broke(uid)
                continue
            finally:
                budget -= report.get("consultas_nuevas", 0)
            if report.get("pendientes"):
                print(
                    f"{uid}: {report['pendientes']} partidos quedan para la próxima corrida.", file=sys.stderr
                )
            tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
            for view, rows in extras.items():
                out.setdefault(view, []).extend({**r, **tag} for r in rows)
            # La fuente va en el crudo (restringido); los perfiles son cálculo propio y se publican.
            out["league_player_match"] += [{**r, **tag, "source": ss.SOURCE} for r in raw]
            out["league_player_profile"] += [{**p, **tag} for p in profiles]
    return out


# Tope de páginas de partido nuevas de Promiedos por exportación (3 s cada una: ~75 minutos).
PROMIEDOS_BUDGET = 1500
# Open-Meteo: un pedido por estadio y día nuevo (~1 s). La carga inicial de toda la temporada se reparte en
# varias noches; después son ~60 por noche. Pasado el tope solo sirve lo que tiene en caché.
WEATHER_SECONDS = 8 * 60


def league_promiedos_rows(season_year: int = SEASON_YEAR) -> dict[str, list[dict[str, Any]]]:
    """Resultados, tablas, líderes, próximos partidos y situaciones de las demás ligas que publica
    Promiedos (etapa 5j-4), con país y liga en cada fila. Una liga que falla no frena a las otras."""
    from pipeline import league_promiedos as lpr
    from sources import openmeteo as om
    from sources import promiedos as pd
    from sources.http_client import PoliteClient

    out: dict[str, list[dict[str, Any]]] = {}
    budget, fresh = PROMIEDOS_BUDGET, set[str]()
    weather = om.OpenMeteoClient(deadline=time.monotonic() + WEATHER_SECONDS)
    # Pasado el minuto límite las ligas que faltan se arman solo con la caché (el cliente no baja nada más):
    # su tabla sigue y los jugadores de esa liga se siguen unificando con los clubes de la tabla.
    with PoliteClient(pd.SOURCE, deadline=phase_end("promiedos")) as client:
        for i, (uid, (path, league_id)) in enumerate(lpr.LEAGUES.items()):
            if time_left("promiedos") <= 0:
                print(f"{uid}: sin tiempo para promiedos, solo lo que está en caché.", file=sys.stderr)
            report: dict[str, int] = {}
            try:
                tables = lpr.collect(
                    client,
                    path,
                    league_id,
                    season_year,
                    # El tiempo se reparte entre las ligas que faltan: una liga atrasada no se lo come entero
                    # (el 28-nov Federal A dejó sin turno a Brasil, Uruguay, Chile, Colombia y las copas).
                    max_new=within_time("promiedos", budget, 3.5) // (len(lpr.LEAGUES) - i),
                    report=report,
                    feeders=tuple(lpr.LEAGUES[f][0] for f in lpr.FEEDERS.get(uid, [])),
                    fresh=fresh,
                    league_uid=uid,
                    weather=weather,
                )
            except lpr.ERRORS as exc:
                print(f"Aviso: Promiedos no respondió en {uid} ({exc}).", file=sys.stderr)
                continue
            except Exception:
                league_broke(uid)
                continue
            budget -= report.get("consultas_nuevas", 0)
            if report.get("pendientes"):
                print(
                    f"{uid}: {report['pendientes']} partidos quedan para la próxima corrida.", file=sys.stderr
                )
            tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
            for view, rows in tables.items():
                if uid == FOCUS_LEAGUE and view not in FOCUS_NAMES:
                    continue  # el resto de la Liga Profesional ya sale de Supabase
                if uid in lpr.CUPS and view in lpr.CUP_SKIP:
                    continue
                out.setdefault(view, []).extend({**r, **tag} for r in rows)
    return out


def league_wikipedia_rows(season_year: int = SEASON_YEAR) -> dict[str, list[dict[str, Any]]]:
    """Lo que publica Wikipedia de las ligas sin otra fuente abierta, con país y liga en cada fila:
    resultados, tabla calculada y situaciones (Bolivia y Ecuador, 5j-7 y 5j-9) y la tabla oficial
    (Perú, Venezuela y Brasil B, 5j-12). Una liga que falla no frena a las otras."""
    from functools import partial

    from pipeline import league_wikipedia as lw
    from sources import openmeteo as om
    from sources import wikipedia_league as wl
    from sources.http_client import PoliteClient

    out: dict[str, list[dict[str, Any]]] = {}
    # Clima solo de la temporada en curso: la anterior se pide para el gráfico de resultados.
    weather = om.OpenMeteoClient(deadline=time.monotonic() + WEATHER_SECONDS / 4)
    wx = {"weather": weather} if season_year == SEASON_YEAR else {}
    with PoliteClient(wl.SOURCE, deadline=phase_end("wikipedia")) as client:
        jobs = (
            [(uid, partial(lw.collect, **wx)) for uid in lw.LEAGUES]
            + [(uid, lw.collect_tables) for uid in lw.EN_TABLES]
            + [(uid, partial(lw.collect_sportspress, **wx)) for uid in lw.SPORTSPRESS]
        )
        for uid, collect in jobs:
            if out_of_time("wikipedia", uid):
                continue
            try:
                tables = collect(client, uid, season_year)
            except lw.ERRORS as exc:
                print(f"Aviso: Wikipedia no respondió en {uid} ({exc}).", file=sys.stderr)
                continue
            except Exception:
                league_broke(uid)
                continue
            tag = {"country_code": uid[:3].upper(), "competition_uid": uid}
            for view, rows in tables.items():
                out.setdefault(view, []).extend({**r, **tag} for r in rows)
    return same_names_as_table(out)


def same_names_as_table(out: dict[str, list[dict[str, Any]]]) -> dict[str, list[dict[str, Any]]]:
    """Resultados y situaciones con el nombre de cada club en la tabla oficial de su liga, cuando
    vienen de otra fuente («Metropolitanos FC» → «Metropolitanos»): un club, una ficha."""
    targets: dict[Any, set[str]] = defaultdict(set)
    for r in out.get("league_standing", []):
        targets[r["competition_uid"]].add(r["team_name"])
    names: dict[Any, set[str]] = defaultdict(set)
    for r in out.get("league_result", []):
        names[r["competition_uid"]].update((r["home_team"], r["away_team"]))
    alias = {uid: match_club_names(names[uid], targets[uid]) for uid in names if uid in targets}
    for view, cols in (
        ("league_result", ("home_team", "away_team")),
        ("league_situation", ("team_name",)),
        ("league_match_info", ("home_team", "away_team")),
        ("league_fixture", ("home_team", "away_team")),
        ("league_leader", ("team_name",)),
    ):
        out[view] = [
            {**r, **{c: alias.get(r["competition_uid"], {}).get(r[c], r[c]) for c in cols}}
            for r in out.get(view, [])
        ]
    return out


# Palabras que no distinguen clubes («Club», «Deportes», «FC»…): se comparan las demás.
GENERIC_NAME_WORDS = {
    "club", "ca", "cd", "fc", "sc", "ec", "ac", "cf", "sa", "clube", "de", "da", "do", "del", "la",
    "el", "los", "futbol", "football", "esporte", "sport", "sporting", "deportes", "deportivo",
    "atletico", "athletico", "associacao", "asociacion", "corporacion", "sad",
}  # fmt: skip


def _name_words(name: str) -> tuple[set[str], set[str]]:
    """(palabras que distinguen, todas las palabras) de un nombre de club."""
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    words = set(re.findall(r"[a-z0-9]+", plain))
    return words - GENERIC_NAME_WORDS, words


def match_club_names(names: Iterable[str], targets: Iterable[str]) -> dict[str, str]:
    """Cada nombre con el club de `targets` que más palabras comparte, de a uno por club
    («Red Bull Bragantino» → «Bragantino», «Colo-Colo» → «Colo Colo»). Sin palabra en común, nada."""
    pairs = []
    for name in set(names):
        for target in set(targets):
            (a, a_all), (b, b_all) = _name_words(name), _name_words(target)
            if not (a and b):  # un nombre hecho solo de palabras genéricas («Sport»): se comparan todas
                a, b = a_all, b_all
            if a & b:
                pairs.append((len(a & b) / len(a | b), name, target))
    out: dict[str, str] = {}
    for _, name, target in sorted(pairs, reverse=True):
        if name not in out and target not in out.values():
            out[name] = target
    # Si en la liga sobra un solo nombre y un solo club («UCV FC» y «Universidad Central»), son el mismo.
    left_names = set(names) - set(out)
    left_targets = set(targets) - set(out.values())
    if len(left_names) == 1 and len(left_targets) == 1:
        out[left_names.pop()] = left_targets.pop()
    return out


def unify_club_names(rows: list[dict[str, Any]], standings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """El club de cada fila de jugador con el nombre de la tabla de su misma liga (Promiedos o
    Wikipedia), para que la ficha encuentre su plantel. Ligas sin tabla quedan como vienen."""
    targets: dict[Any, set[str]] = defaultdict(set)
    for r in standings:
        targets[r.get("competition_uid")].add(r["team_name"])
    names: dict[Any, set[str]] = defaultdict(set)
    for r in rows:
        if r.get("team_name"):
            names[r.get("competition_uid")].add(r["team_name"])
    alias = {
        (uid, name): target
        for uid, own in names.items()
        if uid in targets
        for name, target in match_club_names(own, targets[uid]).items()
    }
    return [
        {**r, "team_name": alias.get((r.get("competition_uid"), r.get("team_name")), r.get("team_name"))}
        for r in rows
    ]


def _projection_leagues(raw: list[dict[str, Any]]) -> dict[tuple[Any, Any], list[dict[str, Any]]]:
    by_league: dict[tuple[Any, Any], list[dict[str, Any]]] = defaultdict(list)
    for r in raw:
        uid = r.get("competition_uid") or ""
        if "-copa-" not in uid and "eliminatorias" not in uid and r.get("team_name"):
            by_league[(uid, r.get("country_code"))].append(r)
    return by_league


def league_projection_rows(raw: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Rendimiento, Mejoría y Potencial (sección 6.1) de cada jugador de cada liga, contra los de su
    posición en el resto de la liga, igual que los de Boca. Se publica el índice, no el crudo. El
    Potencial sale si la fila trae `age` (ver `projection_data.with_ages`)."""
    from pipeline import projection_data as pdat

    out: list[dict[str, Any]] = []
    for (uid, country), rows in _projection_leagues(raw).items():
        if out_of_time("modelos", uid):
            continue
        try:
            out += _league_projection(pdat, rows, uid, country)
        except Exception:
            league_broke(uid)
    return out


def _league_projection(pdat: Any, rows: list[dict[str, Any]], uid: str, country: Any) -> list[dict[str, Any]]:
    # Los ids de ScoutingStats son texto («ss123»): se numeran para el cálculo y se devuelven.
    ids = {pid: i for i, pid in enumerate(sorted({str(r["player_id"]) for r in rows}), start=1)}
    back = {i: pid for pid, i in ids.items()}
    numbered = [{**r, "player_id": ids[str(r["player_id"])]} for r in rows]
    out: list[dict[str, Any]] = []
    for team in sorted({r["team_name"] for r in rows}):
        own = [r for r in numbered if r["team_name"] == team]
        matches = len({r["event_id"] for r in own})
        players = pdat.league_seasons(own, exclude_team="")
        others = pdat.league_seasons(numbered, exclude_team=team)
        out += [
            {
                "player_id": back[-row["entity_id"]],
                "team_name": team,
                "stat_id": row["stat_id"],
                "value": row["value"],
                # Componentes, partes y rango (texto JSON), como el detalle de Boca.
                "detail": {**row.get("detail", {}), **{k: row[k] for k in ("low", "high") if k in row}}
                or None,
                "competition_uid": uid,
                "country_code": country,
            }
            for row in pdat.projection_rows(players, matches, others)
        ]
    return out


def league_projection_series_rows(raw: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Las mismas métricas «a la fecha» de cada partido (gráfico 80 y estadística desglosada), por liga."""
    from pipeline import projection_data as pdat

    out: list[dict[str, Any]] = []
    for (uid, country), rows in _projection_leagues(raw).items():
        if out_of_time("modelos", uid):
            continue
        try:
            out += [{**r, "competition_uid": uid, "country_code": country} for r in pdat.league_series(rows)]
        except Exception:
            league_broke(uid)
    return out


# Cómo llama el predictor al país y a la liga de sus clubes (los selectores de la web); las demás ligas:
# «Primera División».
COUNTRY_NAMES = {
    "ARG": "Argentina", "BRA": "Brasil", "URU": "Uruguay", "CHI": "Chile", "COL": "Colombia",
    "PAR": "Paraguay", "ECU": "Ecuador", "PER": "Perú", "BOL": "Bolivia", "VEN": "Venezuela",
}  # fmt: skip
LEAGUE_LABELS = {
    "arg-liga-profesional-argentina": "Liga Profesional",
    "arg-primera-nacional": "Primera Nacional", "arg-primera-b": "Primera B",
    "arg-federal-a": "Torneo Federal A",
    "bra-serie-a": "Série A", "col-primera-a": "Primera A", "ecu-serie-a": "Serie A", "per-liga-1": "Liga 1",
    "ven-primera": "Liga FUTVE",
    "bra-serie-b": "Série B", "bra-serie-c": "Série C", "chi-primera-b": "Primera B",
    "col-primera-b": "Primera B", "ecu-serie-b": "Serie B", "par-intermedia": "División Intermedia",
    "per-liga-2": "Liga 2", "uru-segunda": "Segunda División", "ven-segunda": "Segunda División",
}  # fmt: skip
MODEL_VIEWS = ("league_prediction", "team_strength", "model_run")


def league_prediction_rows(results: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Predictor de cada liga (5k-6) con el mismo modelo que la web: el backtest (cada partido pronosticado
    solo con los anteriores), la fuerza de cada club y el run con sus β. Sin columna `source`: es cálculo
    propio y se publica. De la Liga Profesional, solo el backtest (fuerza y run son los de Boca)."""
    from pipeline import match_predictor as mp
    from pipeline import metrics as m

    by_league: dict[tuple[str, str], list[m.Game]] = defaultdict(list)
    for r in results:
        if r.get("source") not in ("promiedos", "wikipedia", "comunidadfutve") or r.get("home_goals") is None:
            continue
        uid = r.get("competition_uid") or FOCUS_LEAGUE
        if "-copa-" in uid or r.get("away_goals") is None:
            continue  # en las copas los equipos no se cruzan lo suficiente para el modelo de liga
        game = m.Game(
            str(r["match_date"])[:10],
            r["home_team"],
            r["away_team"],
            int(r["home_goals"]),
            int(r["away_goals"]),
        )
        by_league[(uid, r.get("country_code") or COUNTRY)].append(game)
    out: dict[str, list[dict[str, Any]]] = {v: [] for v in MODEL_VIEWS}
    for (uid, country), games in by_league.items():
        if len(games) < mp.MIN_TRAIN or out_of_time("modelos", uid):
            continue
        try:
            run = mp.run(
                games,
                games[0].home,
                "liga",
                league_country=COUNTRY_NAMES.get(country, country),
                league_name=LEAGUE_LABELS.get(uid, "Primera División"),
            )
        except Exception:  # por ejemplo, matriz singular con pocos partidos útiles
            league_broke(uid)
            continue
        tag: dict[str, Any] = {"competition_uid": uid, "country_code": country}
        out["league_prediction"] += [{**row, **tag} for row in run.get("league_predictions", [])]
        if uid == FOCUS_LEAGUE or run.get("run", {}).get("status") != "ok":
            continue
        tag["season_year"] = int(max(g.date for g in games)[:4])
        out["team_strength"] += [{**row, **tag} for row in run.get("strengths", [])]
        trained = datetime.now(UTC).isoformat(timespec="seconds")
        # `team_name` sería un club cualquiera (el primero de la lista): el run es de toda la liga.
        params = {k: v for k, v in run["run"]["params"].items() if k != "team_name"}
        out["model_run"].append({**run["run"], "params": params, "trained_at": trained, **tag})
    return out


MARKET_VIEWS = ("league_market_value", "league_market_value_coef", "league_market_value_history")


def league_value_rows(inputs: dict[str, Any], today: date | None = None) -> dict[str, list[dict[str, Any]]]:
    """Valor real y esperado por el modelo propio de cada jugador, liga por liga, con los coeficientes:
    transfermarkt-datasets (CC0, público, con historial) en las ligas de `tmd.LEAGUES` y en las demás el
    valor del crudo de Bzzoiro (solo al dataset privado). `inputs`: tablas (`standings`), crudo con edad
    (`raw`) y planteles de Promiedos (`people`). El club va con el nombre de la tabla de su liga."""
    from pipeline import analytics
    from pipeline import market_value as mv
    from sources import transfermarkt_datasets as tmd
    from sources.http_client import FetchError, PoliteClient, RetryableFetchError

    today = today or date.today()
    out: dict[str, list[dict[str, Any]]] = {v: [] for v in MARKET_VIEWS}
    if out_of_time("mercado", "valor de mercado"):
        return out
    try:
        with PoliteClient(source=tmd.SOURCE, deadline=phase_end("mercado")) as client:
            players, valuations = tmd.read_csv(client, "players"), tmd.read_csv(client, "player_valuations")
    except (FetchError, RetryableFetchError, OSError, ValueError) as exc:
        print(f"Aviso: sin transfermarkt-datasets ({exc}).", file=sys.stderr)
        players, valuations = [], []
    latest = tmd.latest_valuations(valuations)
    leagues: dict[Any, tuple[Any, list[dict[str, Any]], list[str], str | None]] = {}
    history: dict[Any, list[dict[str, Any]]] = {}
    for code, (country, uid) in tmd.LEAGUES.items():
        if dataset := tmd.parse_players(players, latest, today, (code,)):
            pool = analytics.league_rows(dataset, lambda _: None, "", {})
            leagues[uid] = (country, pool, list(mv.NAMES), None)
            history[uid] = tmd.history_rows(valuations, dataset)
    people: dict[Any, list[dict[str, Any]]] = defaultdict(list)
    for r in inputs.get("people", []):
        people[r.get("competition_uid")].append(r)
    for (uid, country), rows in _projection_leagues(inputs.get("raw", [])).items():
        if uid not in leagues:
            pool = mv.raw_league_rows(rows, people[uid], COUNTRY_NAMES.get(country))
            leagues[uid] = (country, pool, mv.raw_names(pool), "bzzoiro")
    clubs: dict[Any, set[str]] = defaultdict(set)
    for r in inputs.get("standings", []):
        if r.get("team_name"):
            clubs[r.get("competition_uid") or FOCUS_LEAGUE].add(r["team_name"])
    for uid, (country, pool, names, source) in leagues.items():
        if out_of_time("mercado", uid):
            continue
        coefs: list[dict[str, Any]] = []
        try:
            values = mv.league_values(pool, today, names, coefs)
        except Exception:
            league_broke(uid)
            continue
        targets, teams = sorted(clubs[uid]), {str(p["team"]) for p in pool}
        alias = match_club_names(teams, targets)
        name = {t: analytics.club_match(t, targets) or alias.get(t, t) for t in teams}
        tag = {"competition_uid": uid, "country_code": country, "season_year": today.year}
        if source:  # el valor real del crudo no se redistribuye: la fila va al privado
            tag["source"] = source
        out["league_market_value"] += [{**r, "team_name": name[r["team_name"]], **tag} for r in values]
        out["league_market_value_coef"] += [{**c, **tag} for c in coefs]
        out["league_market_value_history"] += [
            {**h, "team_name": name[h["team_name"]], **tag} for h in history.get(uid, [])
        ]
    return out


def league_situation_rows(season_year: int | None = None) -> list[dict[str, Any]]:
    """Situaciones de los clubes de la liga con los partidos de Promiedos (los mismos que recorre la
    corrida diaria; en caché salvo las páginas de equipo). Vacío si Promiedos falla."""
    from pipeline import league_situations
    from pipeline.run import crawl
    from sources import promiedos as pd
    from sources.http_client import FetchError, PoliteClient, RetryableFetchError

    season = season_year or SEASON_YEAR
    if out_of_time("promiedos", "situaciones de la liga"):
        return []
    try:
        with PoliteClient(pd.SOURCE, deadline=phase_end("promiedos")) as client:
            league_games = crawl(client, season)[5]
    except (FetchError, RetryableFetchError, ValueError, KeyError) as exc:
        print(f"Aviso: sin situaciones de la liga ({exc}).", file=sys.stderr)
        return []
    return league_situations.situations(league_games, season)


def league_fixture_rows() -> list[dict[str, Any]]:
    """Próximos partidos entre clubes de la liga: la tabla de la liga (ids y nombres) y la lista
    «próximos» de cada página de equipo de Promiedos (~31 páginas a 3 s). Vacío si Promiedos falla."""
    from pipeline.run import LEAGUE_PATH, league_team_names, league_team_paths
    from sources import promiedos as pd
    from sources.http_client import FetchError, PoliteClient, RetryableFetchError

    seen: dict[str, dict[str, Any]] = {}
    if out_of_time("promiedos", "próximos partidos"):
        return []
    try:
        with PoliteClient(pd.SOURCE, deadline=phase_end("promiedos")) as client:
            league = pd.next_data(client.get(pd.BASE_URL + LEAGUE_PATH, use_cache=False).text())["data"]
            names = league_team_names(league)
            for path in [*league_team_paths(league), pd.BOCA_TEAM_PATH]:
                team = pd.next_data(client.get(pd.BASE_URL + path, use_cache=False).text())["data"]
                seen.update({g["ext_id"]: g for g in pd.upcoming_league_games(team, names)})
    except (FetchError, RetryableFetchError, ValueError, KeyError) as exc:
        print(f"Aviso: sin próximos partidos de Promiedos ({exc}).", file=sys.stderr)
    return sorted(seen.values(), key=lambda g: g["kickoff_at"])


def main(argv: list[str] | None = None) -> int:
    from pipeline import projection_data as pdat
    from pipeline.run import load_dotenv, secret_key

    parser = argparse.ArgumentParser(description="Exporta las vistas api a Parquet")
    parser.add_argument("--out", required=True, help="carpeta temporal de salida")
    parser.add_argument(
        "--push", action="store_true", help="subir a Hugging Face (HF_TOKEN, HF_DATASET_REPO)"
    )
    args = parser.parse_args(argv)
    load_dotenv()
    url, key = os.environ.get("SUPABASE_URL", "").strip(), secret_key()
    if not (url and key):
        print("Faltan SUPABASE_URL o la clave secreta.", file=sys.stderr)
        return 2
    token, repo = os.environ.get("HF_TOKEN", ""), os.environ.get("HF_DATASET_REPO", "")
    if args.push and not (token and repo):  # antes de las 3 horas de recolección, no después
        print("Faltan HF_TOKEN o HF_DATASET_REPO.", file=sys.stderr)
        return 2
    out = Path(args.out)
    # Una fase o una liga que falla sale vacía y la corrida sigue: lo que no se reescribe queda publicado
    # como estaba (keep_published) y main termina con 1 para que se abra el issue.
    failed: list[str] = []
    LEAGUE_ERRORS.clear()
    no_players = {v: [] for v in LEAGUE_PLAYER_VIEWS}
    bzzoiro = timed("Bzzoiro", league_player_rows, failed, no_players)
    scouting = timed("ScoutingStats", league_scouting_rows, failed, no_players)
    league_rows = {
        **{v: bzzoiro.get(v, []) + scouting.get(v, []) for v in LEAGUE_PLAYER_VIEWS | LEAGUE_MATCH_VIEWS},
        "league_fixture": timed("próximos partidos", league_fixture_rows, failed, []),
        "league_situation": timed("situaciones", league_situation_rows, failed, []),
    }

    # Las demás ligas de Promiedos (etapa 5j-4) se suman a las tablas de liga de la Liga Profesional.
    other_leagues = timed("Promiedos", league_promiedos_rows, failed, {})
    for view, rows in timed("Wikipedia", league_wikipedia_rows, failed, {}).items():
        other_leagues.setdefault(view, []).extend(rows)
    # Resultados, fichas, incidencias y planteles de las ligas sin Promiedos ni FUTVE abiertos.
    for found in (bzzoiro, scouting):
        for view, rows in found.items():
            if view not in LEAGUE_PLAYER_VIEWS | LEAGUE_MATCH_VIEWS:
                other_leagues.setdefault(view, []).extend(rows)
    # Resultados de la temporada anterior (gráfico 76): Wikipedia la publica con el año en la página. Si
    # falla no saca jugadores de la liga ni marca la corrida: es un gráfico de contexto.
    broken = list(LEAGUE_ERRORS)
    previous = timed("Wikipedia anterior", lambda: league_wikipedia_rows(SEASON_YEAR - 1), [], {})
    LEAGUE_ERRORS[:] = broken
    other_leagues["league_result_previous"] = previous.get("league_result", [])
    # Sin las tablas de Promiedos o Wikipedia, los jugadores quedarían con el club como lo escribe Bzzoiro
    # y pisarían los archivos buenos: se dejan los publicados. Igual con los de una liga que falló.
    names_missing = {"Promiedos", "Wikipedia"} & set(failed)
    for view in LEAGUE_PLAYER_VIEWS:
        rows = [r for r in league_rows[view] if r.get("competition_uid") not in LEAGUE_ERRORS]
        league_rows[view] = (
            [] if names_missing else unify_club_names(rows, other_leagues.get("league_standing", []))
        )
    projections = {"league_player_projection", "league_player_projection_series"}
    skip = LEAGUE_PLAYER_VIEWS | projections if names_missing else set()
    # Los resultados de la Liga Profesional suman minutos de gol y partidos de Promiedos: si esa liga no
    # llegó, su archivo saldría peor que el publicado y se lo deja como estaba.
    if "Promiedos" in failed or FOCUS_LEAGUE in LEAGUE_ERRORS:
        skip = skip | {"league_result"}

    with httpx.Client(timeout=TIMEOUT) as client:
        fetch = supabase_fetch(lambda view: fetch_view(url, key, client, view), league_rows, other_leagues)
        standings = fetch("league_standing")
        models = timed("backtest", lambda: league_prediction_rows(fetch("league_result")), failed, {})
        league_rows["league_prediction"] = models.get("league_prediction", [])
        # Fuerza y run de las demás ligas se suman a los de la Liga Profesional (Supabase, el modelo de Boca).
        for view in ("team_strength", "model_run"):
            other_leagues.setdefault(view, []).extend(models.get(view, []))
        # Edad de la planilla y el plantel de Promiedos (Bzzoiro no la trae): sin ella no hay Potencial.
        people = [*other_leagues.get("league_squad", []), *other_leagues.get("league_player_line", [])]
        raw = league_rows["league_player_match"]
        aged = timed("edades", lambda: pdat.with_ages(raw, pdat.ages_of(people, date.today())), failed, raw)
        league_rows["league_player_projection"] = timed(
            "proyecciones", lambda: league_projection_rows(aged), failed, []
        )
        league_rows["league_player_projection_series"] = timed(
            "proyecciones por partido", lambda: league_projection_series_rows(aged), failed, []
        )
        market = {"standings": standings, "raw": aged, "people": people}
        league_rows.update(timed("valor de mercado", lambda: league_value_rows(market), failed, {}) or {})
        views = [t.view for t in TABLES if t.view not in skip]
        manifests = timed("Supabase y Parquet", lambda: export(fetch, out, views))
    for visibility, manifest in manifests.items():
        total = sum(f["bytes"] for f in manifest["archivos"])
        print(f"{visibility}: {len(manifest['archivos'])} archivos, {total / 1024:.0f} KB")
    if args.push:
        timed(
            "Hugging Face", lambda: push(out, repo, os.environ.get("HF_PRIVATE_DATASET_REPO") or None, token)
        )
    failed += [f"liga {uid}" for uid in dict.fromkeys(LEAGUE_ERRORS)]
    if failed:
        print(f"Se subió sin esto (ver los errores arriba): {', '.join(failed)}.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
