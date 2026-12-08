"""Exportador a Parquet (sin red): ida y vuelta, licencias, partición y manifiesto."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

from pipeline import export_parquet as ex

TEAM = "publico/pais=ARG/equipo=arg-boca-juniors"
LEAGUE = "pais=ARG/liga=arg-liga-profesional-argentina"
ROWS: dict[str, list[dict[str, Any]]] = {
    "boca_match": [
        {"match_id": 1, "match_date": "2026-02-01", "season_year": 2026, "opponent": "River", "goals_for": 2},
        {
            "match_id": 2,
            "match_date": "2025-11-01",
            "season_year": 2025,
            "opponent": "Racing",
            "goals_for": 0,
        },
    ],
    "match_lineup": [{"match_id": 1, "player_id": 9, "started": True, "minute_out": None}],
    "league_result": [
        {"source": "promiedos", "season": "2026", "home_team": "A", "home_goals": 1},
        {"source": "strikerapi", "season": "2026", "home_team": "B", "home_goals": 3},
    ],
    "player_match_value": [{"match_id": 1, "player_id": 9, "key": "passes", "value": 41}],
    "team_strength": [{"team_slug": "boca", "attack_home": 1.2, "features": {"a": 1}}],
    "coverage": [{"competition_uid": "arg-liga", "season_year": 2026, "level": "parcial"}],
}


def run(tmp_path: Path) -> dict[str, dict[str, Any]]:
    return ex.export(lambda view: ROWS[view], tmp_path, list(ROWS))


def test_round_trip_keeps_rows_and_nulls(tmp_path: Path) -> None:
    run(tmp_path)
    table = pq.read_table(tmp_path / TEAM / "temporada=2026/boca_match.parquet")
    assert table.to_pylist() == [ROWS["boca_match"][0]]
    lineup = pq.read_table(tmp_path / TEAM / "temporada=2026/match_lineup.parquet")
    assert lineup.to_pylist()[0]["minute_out"] is None  # el faltante sigue siendo null, no 0


def test_restricted_never_lands_in_public(tmp_path: Path) -> None:
    manifests = run(tmp_path)
    public = manifests["publico"]["archivos"]
    assert "player_match_value" not in {f["tabla"] for f in public}
    assert all("strikerapi" not in f["fuentes"] for f in public)
    assert not list((tmp_path / "publico").rglob("player_match_value.parquet"))
    private = pq.read_table(tmp_path / "privado" / LEAGUE / "temporada=2026/league_result.parquet")
    assert private.column("source").to_pylist() == ["strikerapi"]


def test_metadata_and_manifest_hash(tmp_path: Path) -> None:
    manifests = run(tmp_path)
    entry = next(f for f in manifests["publico"]["archivos"] if f["tabla"] == "league_result")
    path = tmp_path / "publico" / entry["ruta"]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == entry["sha256"]
    meta = pq.read_schema(path).metadata
    assert meta[b"schema_version"] == str(ex.SCHEMA_VERSION).encode()
    assert meta[b"licencia"] == b"abierta"
    assert entry["atribucion"] == [ex.OPEN_SOURCES["promiedos"]]
    on_disk = json.loads((tmp_path / "publico/manifest.json").read_text("utf-8"))
    assert on_disk["schema_version"] == ex.SCHEMA_VERSION


def test_json_columns_and_reference_partition(tmp_path: Path) -> None:
    run(tmp_path)
    strength = pq.read_table(tmp_path / "publico" / LEAGUE / "temporada=2026/team_strength.parquet")
    assert json.loads(strength.to_pylist()[0]["features"]) == {"a": 1}
    assert (tmp_path / "publico/referencia/coverage.parquet").exists()
    assert "Promiedos" in (tmp_path / "publico/README.md").read_text("utf-8")


def test_league_rows_go_to_their_own_country_and_league(tmp_path: Path) -> None:
    rows = {
        "league_player_profile": [
            {"player_name": "A", "season_year": 2026},  # sin país ni liga: la Liga Profesional
            {
                "player_name": "B",
                "season_year": 2026,
                "country_code": "URU",
                "competition_uid": "uru-primera",
            },
        ]
    }
    manifests = ex.export(lambda view: rows.get(view, []), tmp_path, ["league_player_profile"])
    paths = sorted(f["ruta"] for f in manifests["publico"]["archivos"])
    assert paths == [
        f"{LEAGUE}/temporada=2026/league_player_profile.parquet",
        "pais=URU/liga=uru-primera/temporada=2026/league_player_profile.parquet",
    ]


def test_descriptive_source_column_does_not_split_rows(tmp_path: Path) -> None:
    rows = {**ROWS, "stat_catalog": [{"stat_id": "xg", "source": "statshub|bzzoiro"}]}
    manifests = ex.export(lambda view: rows[view], tmp_path, ["boca_match", "stat_catalog"])
    assert [f["tabla"] for f in manifests["privado"]["archivos"]] == []
    entry = next(f for f in manifests["publico"]["archivos"] if f["tabla"] == "boca_match")
    assert entry["atribucion"] == [ex.OPEN_SOURCES["promiedos"]]


def test_unify_club_names_per_league() -> None:
    from pipeline.export_parquet import unify_club_names

    standings = [
        {"competition_uid": "uru-primera", "team_name": n} for n in ("Cerro", "Cerro Largo", "Nacional")
    ] + [{"competition_uid": "bra-serie-a", "team_name": n} for n in ("Bragantino", "Sport")]
    rows = [
        {"competition_uid": "uru-primera", "team_name": "Cerro Largo"},
        {"competition_uid": "uru-primera", "team_name": "Cerro"},
        {"competition_uid": "bra-serie-a", "team_name": "Red Bull Bragantino"},
        {"competition_uid": "bra-serie-a", "team_name": "Sport Recife"},
        {"competition_uid": "col-primera-a", "team_name": "Atlético Nacional"},  # su liga no tiene tabla
    ]
    assert [r["team_name"] for r in unify_club_names(rows, standings)] == [
        "Cerro Largo",
        "Cerro",
        "Bragantino",
        "Sport",
        "Atlético Nacional",
    ]


def test_within_time_caps_by_budget_and_by_the_clock(monkeypatch) -> None:
    from pipeline import export_parquet as ep

    monkeypatch.setattr(ep, "_START", ep.time.monotonic())
    assert ep.within_time("bzzoiro", 50, 1.0) == 50  # con tiempo de sobra manda el tope
    monkeypatch.setattr(ep, "_START", ep.time.monotonic() - 71 * 60)
    assert ep.within_time("bzzoiro", 50, 1.0) == 0  # pasado su minuto límite no baja nada nuevo
    assert ep.within_time("promiedos", 10_000, 3.5) < 10_000  # el reloj recorta un tope grande


def test_results_take_the_official_table_names_and_the_last_pair_matches() -> None:
    from pipeline.export_parquet import same_names_as_table

    out = {
        "league_standing": [
            {"competition_uid": "ven-primera", "team_name": n}
            for n in ("Metropolitanos", "Universidad Central")
        ],
        "league_result": [
            {"competition_uid": "ven-primera", "home_team": "Metropolitanos FC", "away_team": "UCV FC"},
        ],
        "league_situation": [{"competition_uid": "ven-primera", "team_name": "UCV FC"}],
    }
    fixed = same_names_as_table(out)
    assert (fixed["league_result"][0]["home_team"], fixed["league_result"][0]["away_team"]) == (
        "Metropolitanos",
        "Universidad Central",  # el único que sobra en cada lado
    )
    assert fixed["league_situation"][0]["team_name"] == "Universidad Central"


def test_export_only_tables_never_go_to_supabase() -> None:
    asked: list[str] = []

    def supabase(view: str) -> list[dict[str, Any]]:
        asked.append(view)
        return [{"from": "supabase"}]

    fetch = ex.supabase_fetch(
        supabase,
        {"league_fixture": [{"id": 1}]},
        {"league_team_match": [{"id": 2}], "league_result": [{"id": 3}]},
    )
    for view in ex.EXPORT_ONLY_VIEWS:
        fetch(view)
    assert asked == []  # la de la corrida del 28-nov: league_team_match daba 404
    assert fetch("league_team_match") == [{"id": 2}]
    assert fetch("league_result") == [{"from": "supabase"}, {"id": 3}]


def test_liga_profesional_takes_goal_minutes_and_missing_games_from_promiedos_once_per_game() -> None:
    asked: list[str] = []
    supabase_rows = [
        {"source": "promiedos", "ext_id": "a", "match_date": "2026-03-01", "home_team": "Sarmiento Junín",
         "away_team": "River Plate", "home_goals": 1, "away_goals": 2},
        {"source": "promiedos", "ext_id": "b", "match_date": "2026-03-08", "home_team": "River Plate",
         "away_team": "Talleres de Córdoba", "home_goals": 0, "away_goals": 0},
    ]  # fmt: skip

    def supabase(view: str) -> list[dict[str, Any]]:
        asked.append(view)
        return supabase_rows if view == "league_result" else []

    tag = {"source": "promiedos", "competition_uid": ex.FOCUS_LEAGUE, "country_code": "ARG"}
    crawl = [
        {**tag, "ext_id": "a", "match_date": "2026-03-01",
         "home_team": "Sarmiento", "away_team": "River Plate",
         "home_goals": 1, "away_goals": 2, "home_goal_minutes": [10], "away_goal_minutes": [30, 80]},
        {**tag, "ext_id": "b", "match_date": "2026-03-08",
         "home_team": "River Plate", "away_team": "Talleres",
         "home_goals": 1, "away_goals": 0, "home_goal_minutes": [5], "away_goal_minutes": []},
        {**tag, "ext_id": "x", "match_date": "2026-03-08",
         "home_team": "River Plate", "away_team": "Talleres",
         "home_goals": 0, "away_goals": 0, "home_goal_minutes": [], "away_goal_minutes": []},
        {**tag, "ext_id": "c", "match_date": "2026-03-15",
         "home_team": "Talleres", "away_team": "Sarmiento",
         "home_goals": 2, "away_goals": 1, "home_goal_minutes": [3, 9], "away_goal_minutes": [44]},
    ]  # fmt: skip
    uru = {"source": "promiedos", "ext_id": "u", "competition_uid": "uru-primera", "home_team": "Peñarol"}
    line = {**tag, "team_name": "Talleres", "opponent": "Sarmiento", "player_name": "Uno"}
    fetch = ex.supabase_fetch(supabase, {}, {"league_result": [*crawl, uru], "league_player_line": [line]})
    rows = fetch("league_result")
    assert rows[0]["home_goal_minutes"] == [10] and rows[0]["home_team"] == "Sarmiento Junín"
    assert "home_goal_minutes" not in rows[1]  # otro marcador en Promiedos: no se pegan minutos ajenos
    # El que falta en Supabase se suma con sus nombres; el mismo partido con otro id, no: uno por partido.
    assert [(r["ext_id"], r["home_team"], r.get("away_team")) for r in rows[2:]] == [
        ("c", "Talleres de Córdoba", "Sarmiento Junín"),
        ("u", "Peñarol", None),
    ]
    (player,) = fetch("league_player_line")
    assert (player["team_name"], player["opponent"]) == ("Talleres de Córdoba", "Sarmiento Junín")
    fetch("league_result")
    assert asked == ["league_result"]  # una sola consulta a Supabase por corrida


def test_a_game_supabase_has_from_another_source_is_not_added_again() -> None:
    game = {"match_date": "2026-03-15", "home_team": "Talleres", "away_team": "Sarmiento"}
    base = [{**game, "source": "otra", "ext_id": "999"}]
    assert ex.merge_results(base, [{**game, "source": "promiedos", "ext_id": "c"}]) == base


def test_the_liga_profesional_takes_from_promiedos_only_what_supabase_lacks(monkeypatch) -> None:
    from pipeline import league_promiedos as lpr

    views = ("league_standing", "league_leader", *ex.FOCUS_NAMES)
    monkeypatch.setattr(lpr, "collect", lambda *_, **__: {v: [{"team_name": "A"}] for v in views})
    monkeypatch.setattr(ex, "LEAGUE_ERRORS", [])
    out = ex.league_promiedos_rows()
    focus = {v for v, rows in out.items() if any(r["competition_uid"] == ex.FOCUS_LEAGUE for r in rows)}
    assert focus == set(ex.FOCUS_NAMES)


def test_export_only_matches_the_supabase_views() -> None:
    sql = "\n".join(p.read_text("utf-8") for p in Path("supabase/migrations").glob("*.sql"))
    views = set(re.findall(r"create (?:or replace )?view api\.(\w+)", sql))
    declared = {t.view for t in ex.TABLES}
    assert declared - ex.EXPORT_ONLY_VIEWS <= views  # todo lo que se pide a Supabase existe
    assert not ex.EXPORT_ONLY_VIEWS & views
    assert declared >= ex.EXPORT_ONLY_VIEWS


def test_promiedos_names_only_take_promiedos_names_of_the_last_season() -> None:
    base = [
        {"source": "promiedos", "season": 2026, "home_team": "Sarmiento Junín", "away_team": "Boca"},
        {"source": "promiedos", "season": 2025, "home_team": "Talleres Viejo", "away_team": "Boca"},
        {"source": "strikerapi", "season": 2026, "home_team": "Talleres (Córdoba)", "away_team": "Boca"},
    ]
    rows = [{"team_name": "Sarmiento", "opponent": "Talleres"}, {"team_name": "Boca", "opponent": "Talleres"}]
    out = ex.with_names_of(rows, ("team_name", "opponent"), base)[:1]
    # «Talleres» no tiene par en Promiedos 2026: queda igual, sin la grafía de StrikerAPI ni la vieja.
    assert out == [{"team_name": "Sarmiento Junín", "opponent": "Talleres"}]


def test_past_its_minute_a_source_starts_no_new_league(monkeypatch) -> None:
    from pipeline import league_promiedos as lpr

    caps: list[tuple[int, float | None]] = []

    def collect(client: Any, *_: Any, max_new: int, **__: Any) -> dict[str, list[dict[str, Any]]]:
        caps.append((max_new, client.deadline))
        return {}

    monkeypatch.setattr(lpr, "collect", collect)
    monkeypatch.setattr(ex, "LEAGUE_ERRORS", [])
    monkeypatch.setattr(ex, "_START", ex.time.monotonic() - 171 * 60)
    assert ex.league_promiedos_rows() == {}
    # Promiedos sigue con cada liga, pero solo con la caché: ni partidos nuevos ni un cliente que baje algo
    assert caps and all(m == 0 and d is not None and d < ex.time.monotonic() for m, d in caps)
    assert ex.LEAGUE_ERRORS == []
    assert ex.league_fixture_rows() == [] and ex.league_situation_rows() == []
    assert ex.out_of_time("bzzoiro", "x") and not ex.out_of_time("modelos", "x")
    monkeypatch.setattr(ex, "_START", ex.time.monotonic() - 206 * 60)
    games = [
        {"source": "promiedos", "match_date": f"2026-03-{d:02d}", "home_team": "A", "away_team": "B",
         "home_goals": 1, "away_goals": 0, "competition_uid": "uru-primera"}
        for d in range(1, 29)
    ]  # fmt: skip
    assert not any(ex.league_prediction_rows(games).values())  # pasado el de los modelos, tampoco backtest


def test_every_phase_ends_before_the_workflow_timeout() -> None:
    workflow = Path(".github/workflows/export.yml").read_text("utf-8")
    timeout = int(re.search(r"timeout-minutes: (\d+)", workflow).group(1))
    assert max(ex.PHASE_END_MINUTES.values()) + 30 <= timeout  # margen para Supabase, escribir y subir


def test_the_private_match_tables_of_bzzoiro_go_out_tagged_with_their_league(monkeypatch) -> None:
    from pipeline import league_players as lp
    from sources import bzzoiro as bz

    def collect(*_: Any, extras: dict[str, list[dict[str, Any]]], **__: Any) -> list[dict[str, Any]]:
        extras["league_match_momentum"] = [{"minute": 1, "value": 40.0}]
        return []

    monkeypatch.setenv("BZZOIRO_API_KEY", "x")
    monkeypatch.setattr(bz, "LEAGUES", {"ecu-serie-a": 1})
    monkeypatch.setattr(lp, "collect", collect)
    monkeypatch.setattr(lp, "profiles", lambda raw, season: [])
    out = ex.league_player_rows()
    assert out["league_match_momentum"] == [
        {"minute": 1, "value": 40.0, "country_code": "ECU", "competition_uid": "ecu-serie-a"}
    ]
    assert {"league_match_momentum", "league_match_shot", "league_team_match_adv"} <= ex.EXPORT_ONLY_VIEWS
