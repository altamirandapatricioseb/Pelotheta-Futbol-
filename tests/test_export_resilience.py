"""Exportar Parquet no se cae después de 3 horas (corrida del 28-nov y la revisión que la siguió). Sin red."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pyarrow.parquet as pq
import pytest

from pipeline import export_parquet as ex


def test_two_games_of_a_player_on_the_same_day_do_not_crash_the_projections() -> None:
    from pipeline import projection_data as pdat

    base = {"player_id": 7, "team_name": "A", "match_date": "2026-03-01", "position": "M"}
    rows = [{**base, "minutes_played": 90, "goals": 1}, {**base, "minutes_played": 58, "rating": 6.8}]
    (season,) = pdat.league_seasons(rows, exclude_team="")  # antes: TypeError al comparar los dict
    assert season.position == "Mediocampista"


def test_backtest_waits_for_enough_games_before_the_last_date() -> None:
    from pipeline import match_predictor as mp
    from pipeline import metrics as m

    teams = [f"Club {i}" for i in range(16)]
    games = [
        m.Game(
            f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}", teams[i % 16], teams[(i * 5 + 3) % 16], i % 3, i % 2
        )
        for i in range(mp.MIN_TRAIN)
    ]  # una fecha por partido: el último tiene 59 anteriores (antes, IndexError en irls)
    assert mp.run(games, teams[0], "liga")["run"]["status"] == "sin_datos"


class FakePages:
    """Cliente de SportsPress: cada ruta da sus páginas en orden; después, el error de WordPress."""

    def __init__(self, pages: dict[str, list[Any]]) -> None:
        self.pages = pages

    def get(self, url: str, params: dict[str, str] | None = None, use_cache: bool = True) -> SimpleNamespace:
        if params is None:  # el artículo de Wikipedia con ciudad y estadio de los clubes: vacío
            return SimpleNamespace(text=lambda: "")
        chunks = self.pages.get(url.rsplit("/", 1)[-1], [[]])
        page = int(params["page"])
        body = chunks[page - 1] if page <= len(chunks) else {"code": "rest_post_invalid_page_number"}
        return SimpleNamespace(text=lambda: json.dumps(body))


def test_sportspress_without_the_season_or_with_an_extra_page_is_a_handled_error() -> None:
    from pipeline import league_wikipedia as lw

    seasons = [{"id": i, "name": str(1900 + i)} for i in range(100)]  # justo 100: pide una página de más
    seasons[-1] = {"id": 114, "name": "2026"}
    client = FakePages({"seasons": [seasons]})
    assert lw.collect_sportspress(client, "ven-primera", 2026) is not None  # type: ignore[arg-type]
    with pytest.raises(lw.ERRORS):  # sin la temporada: ValueError (antes StopIteration mataba la corrida)
        lw.collect_sportspress(client, "ven-primera", 2027)  # type: ignore[arg-type]
    broken = FakePages({"seasons": [seasons], "events": [{"code": "rest_no_route"}]})
    with pytest.raises(ValueError, match="rest_no_route"):  # un error de WordPress no pasa por fin de lista
        lw.collect_sportspress(broken, "ven-primera", 2026)  # type: ignore[arg-type]


def test_parquet_keeps_columns_the_first_row_does_not_have() -> None:
    rows = [{"player_id": 1, "minutes": 90}, {"player_id": 2, "minutes": 80, "goals": 1}]
    assert ex.to_table(rows).to_pylist() == [{**rows[0], "goals": None}, rows[1]]


def test_supabase_retries_a_transient_error_but_not_a_404(monkeypatch) -> None:
    from tenacity import wait_none

    monkeypatch.setattr(ex, "wait_exponential", lambda **_: wait_none())
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path.endswith("missing"):
            return httpx.Response(404)
        return httpx.Response(503) if len(calls) == 1 else httpx.Response(200, json=[{"a": 1}])

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        assert ex.fetch_view("https://x.supabase.co", "k", client, "league_result") == [{"a": 1}]
        calls.clear()
        with pytest.raises(httpx.HTTPStatusError):
            ex.fetch_view("https://x.supabase.co", "k", client, "missing")
    assert len(calls) == 1


def test_a_cut_bzzoiro_cache_file_is_fetched_again(tmp_path: Path, monkeypatch) -> None:
    from sources import bzzoiro as bz

    (tmp_path / "ps_1.json").write_text('{"players": [', encoding="utf-8")  # corrida interrumpida
    monkeypatch.setattr(bz, "MIN_INTERVAL_SECONDS", 0)
    monkeypatch.setattr(bz.httpx, "get", lambda *_, **__: httpx.Response(200, json={"players": []}))
    client = bz.BzzoiroClient("k", cache_dir=tmp_path)
    assert client.get("/x", cache_key="ps_1") == {"players": []}
    monkeypatch.setattr(bz.httpx, "get", lambda *_, **__: httpx.Response(200, text="<html>"))
    with pytest.raises(bz.BzzoiroError):
        client.get("/y")


def test_a_cut_cache_meta_reads_as_missing(tmp_path: Path) -> None:
    from sources.http_client import PoliteClient

    client = PoliteClient("prueba", cache_dir=tmp_path)
    body, meta = client._cache_paths("k")
    body.parent.mkdir(parents=True)
    body.write_bytes(b"<html>")
    meta.write_text('{"url": "https://', encoding="utf-8")
    assert client._read_cache("k") is None


def test_promiedos_asks_each_team_page_once_per_run(monkeypatch) -> None:
    from pipeline import league_promiedos as lpr

    team = {"id": "t1", "name": "A", "url_name": "a"}
    league = {"tables_groups": [{"tables": [{"rows": [{"entity": {"object": team}}]}]}]}
    monkeypatch.setattr(lpr.pd, "next_data", lambda text: {"data": league if "/league/" in text else {}})
    monkeypatch.setattr(lpr.pd, "league_game_refs", lambda *_, **__: [])
    monkeypatch.setattr(lpr.pd, "upcoming_league_games", lambda *_: [])
    asked: list[tuple[str, bool]] = []

    class Client:
        def get(self, url: str, use_cache: bool = True) -> SimpleNamespace:
            asked.append((url, use_cache))
            return SimpleNamespace(text=lambda: url)

    fresh: set[str] = set()
    for _ in range(2):  # la liga y una copa con los mismos clubes
        lpr.collect(Client(), "/league/x/1", "1", 2026, fresh=fresh)  # type: ignore[arg-type]
    assert [use_cache for url, use_cache in asked if "/team/" in url] == [False, True]


PHASES = [
    "league_player_rows",
    "league_scouting_rows",
    "league_fixture_rows",
    "league_situation_rows",
    "league_promiedos_rows",
    "league_wikipedia_rows",
    "league_prediction_rows",
    "league_projection_rows",
    "league_value_rows",
]


@pytest.fixture
def quiet_run(monkeypatch) -> dict[str, Any]:
    """main sin red: fases sanas, Supabase con una fila de Boca y push anotado."""
    from pipeline import run

    monkeypatch.setattr(run, "load_dotenv", lambda: None)
    env = {
        "SUPABASE_URL": "https://x",
        "SUPABASE_SECRET_KEY": "k",
        "HF_TOKEN": "t",
        "HF_DATASET_REPO": "o/pub",
    }
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    monkeypatch.delenv("HF_PRIVATE_DATASET_REPO", raising=False)
    player = {"player_id": 1, "team_name": "A", "competition_uid": "uru-primera", "country_code": "URU"}
    healthy: dict[str, Any] = {
        "league_player_rows": lambda: {"league_player_match": [player], "league_player_profile": []},
        "league_scouting_rows": lambda: {v: [] for v in ex.LEAGUE_PLAYER_VIEWS},
        "league_fixture_rows": list,
        "league_situation_rows": list,
        "league_promiedos_rows": dict,
        "league_wikipedia_rows": dict,
        "league_prediction_rows": lambda results: {},
        "league_projection_rows": lambda raw: [],
        "league_value_rows": lambda clubs: [],
    }
    for name, step in healthy.items():
        monkeypatch.setattr(ex, name, step)
    supabase = {"boca_match": [{"match_id": 1, "match_date": "2026-02-01"}]}
    monkeypatch.setattr(ex, "fetch_view", lambda url, key, client, view: supabase.get(view, []))
    pushed: list[str] = []
    monkeypatch.setattr(ex, "push", lambda out, repo, private, token: pushed.append(repo))
    return {"pushed": pushed}


@pytest.mark.parametrize("phase", PHASES)
def test_a_failing_phase_still_uploads_the_rest_and_ends_with_an_error(
    phase: str, quiet_run: dict[str, Any], tmp_path: Path, monkeypatch
) -> None:
    def broken(*_: Any) -> Any:
        raise TypeError("'<' not supported between instances of 'dict' and 'dict'")  # el del 28 y 29-nov

    monkeypatch.setattr(ex, phase, broken)
    assert ex.main(["--out", str(tmp_path), "--push"]) == 1  # sube y termina con error: se abre el issue
    assert quiet_run["pushed"] == ["o/pub"]
    assert pq.read_table(next((tmp_path / "publico").rglob("boca_match.parquet"))).num_rows == 1


def test_a_healthy_run_ends_well(quiet_run: dict[str, Any], tmp_path: Path) -> None:
    assert ex.main(["--out", str(tmp_path), "--push"]) == 0
    manifest = json.loads((tmp_path / "privado" / "manifest.json").read_text("utf-8"))
    assert "league_player_match" in {f["tabla"] for f in manifest["archivos"]}


def test_without_promiedos_tables_the_published_players_are_kept(
    quiet_run: dict[str, Any], tmp_path: Path, monkeypatch
) -> None:
    def broken() -> Any:
        raise TypeError("rota")

    monkeypatch.setattr(ex, "league_promiedos_rows", broken)
    assert ex.main(["--out", str(tmp_path), "--push"]) == 1
    # sin tablas no se pueden unificar los clubes: no se reescriben los jugadores (quedan los publicados)
    assert not list(tmp_path.rglob("league_player_match.parquet"))


def test_without_promiedos_the_published_liga_profesional_results_are_kept(
    quiet_run: dict[str, Any], tmp_path: Path, monkeypatch
) -> None:
    game = {"source": "promiedos", "match_date": "2026-02-01", "home_team": "A", "away_team": "B"}
    monkeypatch.setattr(ex, "fetch_view", lambda u, k, c, view: [game] if view == "league_result" else [])

    def broken() -> Any:
        raise TypeError("rota")

    monkeypatch.setattr(ex, "league_promiedos_rows", broken)
    assert ex.main(["--out", str(tmp_path), "--push"]) == 1
    # Sin los minutos de gol de Promiedos, el archivo de la Liga Profesional quedaría peor: no se reescribe.
    assert not list(tmp_path.rglob("league_result.parquet"))


def test_push_without_hf_token_fails_before_collecting(
    quiet_run: dict[str, Any], tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.delenv("HF_TOKEN")
    monkeypatch.setattr(ex, "timed", lambda phase, *_, **__: pytest.fail(f"recolectó {phase} sin HF_TOKEN"))
    assert ex.main(["--out", str(tmp_path), "--push"]) == 2


def test_a_broken_league_is_skipped_not_the_phase(monkeypatch) -> None:
    from pipeline import league_promiedos as lpr

    def collect(client: Any, path: str, *_: Any, **__: Any) -> dict[str, list[dict[str, Any]]]:
        if path == lpr.LEAGUES["bra-serie-a"][0]:
            raise TypeError("parser roto")
        return {"league_standing": [{"team_name": "A"}]}

    monkeypatch.setattr(lpr, "collect", collect)
    monkeypatch.setattr(ex, "LEAGUE_ERRORS", [])
    out = ex.league_promiedos_rows()
    assert ex.LEAGUE_ERRORS == ["bra-serie-a"]
    expected = set(lpr.LEAGUES) - {"bra-serie-a", ex.FOCUS_LEAGUE}
    assert {r["competition_uid"] for r in out["league_standing"]} == expected


def test_a_singular_backtest_skips_only_its_league(monkeypatch) -> None:
    from pipeline import match_predictor as mp

    def run(games: list[Any], *_: Any, **__: Any) -> dict[str, Any]:
        if games[0].home == "Roto":
            raise ValueError("matriz singular")
        return {"league_predictions": [{"match_date": games[0].date}]}

    monkeypatch.setattr(mp, "run", run)
    monkeypatch.setattr(ex, "LEAGUE_ERRORS", [])
    results = [
        {"source": "promiedos", "match_date": f"2026-03-{1 + i % 28:02d}", "home_team": home,
         "away_team": "Z", "home_goals": 1, "away_goals": 0, "competition_uid": uid}
        for uid, home in (("chi-primera", "Roto"), ("uru-primera", "Sano"))
        for i in range(mp.MIN_TRAIN)
    ]  # fmt: skip
    out = ex.league_prediction_rows(results)["league_prediction"]
    assert {r["competition_uid"] for r in out} == {"uru-primera"}
    assert ex.LEAGUE_ERRORS == ["chi-primera"]


def test_what_this_run_did_not_write_stays_published(tmp_path: Path) -> None:
    def entry(ruta: str, tabla: str = "league_standing") -> dict[str, Any]:
        return {"ruta": ruta, "tabla": tabla, "atribucion": []}

    first = {"schema_version": ex.SCHEMA_VERSION, "archivos": [entry("a.parquet")]}
    (tmp_path / "manifest.json").write_text(json.dumps(first), "utf-8")
    published = {
        "schema_version": ex.SCHEMA_VERSION,
        "archivos": [entry("a.parquet"), entry("b.parquet"), entry("c.parquet", "tabla_que_ya_no_existe")],
    }
    ex.keep_published(tmp_path, published)
    rutas = [f["ruta"] for f in json.loads((tmp_path / "manifest.json").read_text("utf-8"))["archivos"]]
    assert rutas == ["a.parquet", "b.parquet"]  # b: liga sin turno esta noche; sigue en la web
    ex.keep_published(tmp_path, {**published, "schema_version": ex.SCHEMA_VERSION + 1})  # otro esquema: nada
    assert len(json.loads((tmp_path / "manifest.json").read_text("utf-8"))["archivos"]) == 2


def test_a_closed_season_is_never_overwritten(tmp_path: Path, monkeypatch) -> None:
    from datetime import date

    monkeypatch.delenv("SEASON_YEAR", raising=False)
    closed = "pais=BRA/liga=bra-serie-a/temporada=2026/league_standing.parquet"
    new = closed.replace("standing", "squad")  # cerrada pero nunca publicada: entra
    old = closed.replace("2026", "2019")  # historial: se puede mejorar
    previous = closed.replace("standing", "result_previous")
    current = closed.replace("2026", "2027")

    def entry(ruta: str, filas: int) -> dict[str, Any]:
        return {"ruta": ruta, "tabla": Path(ruta).stem, "filas": filas, "atribucion": []}

    def run(today: date) -> dict[str, int]:
        for ruta in (closed, new, old, previous, current):
            (tmp_path / ruta).parent.mkdir(parents=True, exist_ok=True)
            (tmp_path / ruta).write_bytes(b"x")
        mine = [entry(r, 1) for r in (closed, new, old, previous, current)]
        (tmp_path / "manifest.json").write_text(json.dumps({"archivos": mine}), "utf-8")
        published = [entry(r, 20) for r in (closed, old, previous, current)]
        ex.keep_published(tmp_path, {"schema_version": ex.SCHEMA_VERSION, "archivos": published}, today)
        files = json.loads((tmp_path / "manifest.json").read_text("utf-8"))["archivos"]
        assert len(files) == 5
        return {f["ruta"]: f["filas"] for f in files}

    assert run(date(2027, 1, 1)) == {closed: 20, new: 1, old: 1, previous: 1, current: 1}
    assert not (tmp_path / closed).exists()  # no se sube: el publicado queda
    assert run(date(2026, 12, 31))[closed] == 1  # en curso: se actualiza todas las noches
    team = "pais=ARG/equipo=arg-boca-juniors/temporada=2026/boca_match.parquet"
    assert not ex.is_frozen(team, date(2027, 1, 31))  # la base cierra la temporada el 1 de enero
    assert ex.is_frozen(team, date(2027, 2, 1))
    monkeypatch.setenv("SEASON_YEAR", "2026")
    assert run(date(2027, 3, 1))[closed] == 1  # reproceso a mano


def test_past_its_deadline_the_client_serves_the_cache_and_downloads_nothing(tmp_path: Path) -> None:
    import hashlib

    from sources.http_client import FetchError, FetchResult, PoliteClient

    client = PoliteClient("prueba", cache_dir=tmp_path, deadline=0.0)  # el tope ya pasó
    url = "https://www.promiedos.com.ar/team/a/1"
    key = hashlib.sha256(url.encode()).hexdigest()
    body = b"<html>"
    sha = hashlib.sha256(body).hexdigest()
    client._write_cache(
        key, FetchResult(url, 200, "text/html", body, sha, False, "2026-11-30T00:00:00+00:00")
    )
    assert client.get(url, use_cache=False).body == body  # aunque pida sin caché: no hay tiempo para bajarla
    with pytest.raises(FetchError):  # sin _client: si intentara bajar, sería RuntimeError
        client.get("https://www.promiedos.com.ar/team/b/2")
    body_path, _ = client._cache_paths(key)
    body_path.write_bytes(b"<ht")  # body cortado con el meta de antes: no coincide el hash
    assert client._read_cache(key) is None


def test_promiedos_shares_fresh_and_splits_the_time_among_the_leagues_left(monkeypatch) -> None:
    from pipeline import league_promiedos as lpr

    calls: list[tuple[int, Any]] = []

    def collect(*_: Any, max_new: int, report: dict[str, int], fresh: Any, **__: Any) -> dict[str, Any]:
        calls.append((max_new, fresh))
        return {}

    monkeypatch.setattr(lpr, "collect", collect)
    monkeypatch.setattr(ex, "time_left", lambda phase: 3.5 * ex.PROMIEDOS_BUDGET)
    ex.league_promiedos_rows()
    n = len(lpr.LEAGUES)
    assert [m for m, _ in calls] == [ex.PROMIEDOS_BUDGET // (n - i) for i in range(n)]
    assert all(f is calls[0][1] for _, f in calls)  # el mismo set: una página de equipo, una vez por corrida
    assert list(lpr.LEAGUES)[:3] == ["arg-liga-profesional-argentina", "bra-serie-a", "csa-copa-libertadores"]


def test_scoutingstats_skips_a_bad_page_and_reads_cached_pages_past_the_cap(monkeypatch) -> None:
    from datetime import UTC, datetime

    from pipeline import league_scouting as ls
    from sources import scoutingstats as ss

    class Client:
        def is_cached(self, url: str) -> bool:
            return True

        def get(self, url: str, use_cache: bool = True) -> SimpleNamespace:
            mid = url.rsplit("/", 1)[1]
            return SimpleNamespace(
                text=lambda: mid, url=f"{ss.BASE_URL}/liga-x/{mid}", from_cache=True, status=200
            )

    def parse(text: str) -> dict[str, Any]:
        if text == "1":
            raise ValueError("startDate roto")
        return {"kickoff": datetime(2026, 5, 1, tzinfo=UTC), "players": [{"player_name": "J"}]}

    monkeypatch.setattr(ss, "league_rounds", lambda html: [])
    monkeypatch.setattr(ss, "round_matches", lambda html: [(1, "A", "B", True), (2, "C", "D", True)])
    monkeypatch.setattr(ss, "match_url", lambda slug, home, away, mid: f"{ss.BASE_URL}/{slug}/{mid}")
    monkeypatch.setattr(ss, "parse_league_match", parse)
    monkeypatch.setattr(ls, "slug_of", lambda url: "liga-x")
    # max_new=0: todo está en caché, así que el tope no frena nada; la página 1 rota se saltea sola
    rows = ls.collect(Client(), "/liga", "liga-x", 2026, max_new=0)  # type: ignore[arg-type]
    assert [r["event_id"] for r in rows] == [2]
