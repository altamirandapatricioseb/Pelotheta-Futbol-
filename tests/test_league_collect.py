"""Recorridos completos con clientes de mentira (sin red): la liga de Promiedos, la de ScoutingStats,
las filas de Bzzoiro y la corrida de modelos."""

from __future__ import annotations

import json
import random
from datetime import UTC, date, datetime
from types import SimpleNamespace
from typing import Any

import pytest

from pipeline import analytics, league_promiedos, league_scouting, match_predictor
from sources import bzzoiro as bz
from sources import scoutingstats as ss
from sources.http_client import FetchError
from tests.test_models import _league_players, _player
from tests.test_promiedos import BOCA, RIVAL, game


def _page(data: dict[str, Any]) -> SimpleNamespace:
    body = json.dumps({"props": {"pageProps": data}})
    html = f'<script id="__NEXT_DATA__" type="application/json">{body}</script>'
    return SimpleNamespace(text=lambda: html)


class PromiedosClient:
    """Liga de dos clubes: g1 sale de la página del equipo, g0 del historial de g1 y g2 no responde."""

    def is_cached(self, url: str) -> bool:
        return False

    def get(self, url: str, use_cache: bool = True) -> SimpleNamespace:
        if "/league/" in url:
            rows = [
                {"num": i, "entity": {"object": {**t, "url_name": t["id"]}}, "values": []}
                for i, t in enumerate((BOCA, RIVAL), 1)
            ]
            return _page(
                {"data": {"tables_groups": [{"name": "Liga", "tables": [{"table": {"rows": rows}}]}]}}
            )
        if "/team/" in url:

            def last(gid: str) -> dict[str, Any]:
                g = {"id": gid, "url_name": gid, "start_time": "28-04-2026 21:30", "teams": [BOCA, RIVAL]}
                return {"game": g, "values": [{"key": "result", "value": "2-1"}]}

            stadium = {"name": "La Bombonera", "coordinates": "-34.63,-58.36"}
            stadium["info"] = [{"name": "Ciudad", "value": "Buenos Aires"}]  # type: ignore[assignment]
            return _page(
                {"data": {"games": {"last": {"rows": [last("g1"), last("g2")]}}, "stadium": stadium}}
            )
        if "g2" in url:
            raise FetchError("caída")
        old = {"id": "g0", "url_name": "g0", "start_time": "01-02-2026 20:00", "status": {"enum": 3}}
        raw = (
            game(id="g0", start_time="01-02-2026 20:00", events=[])
            if "g0" in url
            else game(head_to_head={"games": [{**old, "league": {"id": "hc"}}]})
        )
        return _page({"initialData": {"game": raw}})


class Weather:
    def weather(self, lat: float, lon: float, when: datetime) -> dict[str, float]:
        return {"temperature_c": 18.5, "precipitation_mm": 0.0}


def test_promiedos_league_is_collected_from_its_pages() -> None:
    report: dict[str, int] = {}
    out = league_promiedos.collect(
        PromiedosClient(),  # type: ignore[arg-type]
        "/league/x/hc",
        "hc",
        2026,
        report=report,
        league_uid="arg-x",
        weather=Weather(),  # type: ignore[arg-type]
    )
    assert {r["ext_id"] for r in out["league_result"]} == {"g0", "g1"}  # g2 falló y no cortó la liga
    assert report == {"partidos": 2, "pendientes": 0, "consultas_nuevas": 3}
    info = next(i for i in out["league_match_info"] if i["ext_id"] == "g1")
    assert (info["city"], info["temperature_c"], info["kickoff"]) == ("Buenos Aires", 18.5, "21:30")
    assert {e["team"] for e in out["league_match_event"]} == {"Boca Juniors", "Rival FC"}
    top = next(r for r in out["league_leader"] if r["stat"] == "goles" and r["rank"] == 1)
    assert (top["player_name"], top["value"], top["source"]) == ("Carlos Nueve", 2.0, "pelotheta")


def test_promiedos_page_budget_leaves_the_rest_pending() -> None:
    report: dict[str, int] = {}
    out = league_promiedos.collect(
        PromiedosClient(),  # type: ignore[arg-type]
        "/league/x/hc",
        "hc",
        2026,
        max_new=0,
        report=report,
    )
    assert out["league_result"] == [] and report["pendientes"] == 2


def test_own_leaders_share_the_rank_and_replace_a_stale_table() -> None:
    lines = [
        {"player_name": n, "team_name": "A", "goals": g} for n, g in (("x", 3), ("y", 2), ("z", 2), ("w", 1))
    ]
    own = league_promiedos.own_leaders(lines, 2026)
    assert [r["rank"] for r in own["goles"]] == [1, 2, 2, 4]
    stale = [{"stat": "goles", "value": 2.0, "player_name": "x"}]
    fresh = [{"stat": "goles", "value": 5.0, "player_name": "x"}]
    assert league_promiedos.best_leaders(stale, own) == own["goles"]
    assert league_promiedos.best_leaders(fresh, own) == fresh


@pytest.mark.parametrize(
    ("country", "month", "hours"),
    [("ci", 1, -3), ("ci", 6, -4), ("ci", 10, -3), ("baj", 6, -5), ("??", 6, None)],
)
def test_utc_offset_follows_each_country(country: str, month: int, hours: int | None) -> None:
    assert league_promiedos.utc_offset(country, datetime(2026, month, 15, tzinfo=UTC)) == hours


def test_scoutingstats_league_skips_what_is_not_a_match_page(monkeypatch: pytest.MonkeyPatch) -> None:
    slug = "primera-division"

    class Client:
        def is_cached(self, url: str) -> bool:
            return False

        def get(self, url: str, use_cache: bool = True) -> SimpleNamespace:
            if "/matches" in url:
                return SimpleNamespace(text=lambda: "lista", from_cache=False)
            if url == "m3":
                raise FetchError("caída")
            where = "https://x/otra/" if url == "m2" else "https://x/primera-divisi%C3%B3n/p"
            return SimpleNamespace(text=lambda: url, status=200, url=where)

    parsed = {
        "home": "Local",
        "away": "Visita",
        "kickoff": datetime(2026, 5, 2, 23, 0, tzinfo=UTC),
        "team_stats": {"shots_total": (10.0, 4.0)},
        "momentum": [(1, "home", 0.5), (2, "away", 0.25)],
        "half_time": (1, 0),
        "formations": ("4-4-2", "4-3-3"),
        "players": [{"player_name": "Uno"}],
        "events": [
            {
                "side": "a",
                "minute": 95,
                "added_minute": None,
                "kind": "gol",
                "player_name": "Dos",
                "other_name": None,
            }
        ],
    }
    listed = [(i, "a", "b", i != 5) for i in (1, 2, 3, 4, 5)]  # el 5 no se jugó
    monkeypatch.setattr(ss, "league_rounds", lambda _: [7])
    monkeypatch.setattr(ss, "round_matches", lambda _: listed)
    monkeypatch.setattr(ss, "match_url", lambda _slug, _h, _a, i: f"m{i}")
    monkeypatch.setattr(ss, "parse_league_match", lambda text: parsed if text == "m1" else None)
    extras: dict[str, list[dict[str, Any]]] = {}
    report: dict[str, int] = {}
    uid = next(iter(league_scouting.NO_OPEN_EVENTS))
    rows = league_scouting.collect(
        Client(),  # type: ignore[arg-type]
        "/liga",
        slug,
        2026,
        report=report,
        extras=extras,
        league_uid=uid,
    )
    assert [r["event_id"] for r in rows] == [1] and report["partidos"] == 1
    against = [r for r in extras["league_team_match_adv"] if r["stat_key"] == "shots_total_against"]
    assert [(r["team"], r["value"]) for r in against] == [("Local", 4.0), ("Visita", 10.0)]
    assert [m["value"] for m in extras["league_match_momentum"]] == [50.0, -25.0]
    assert (extras["league_match_event"][0]["team"], extras["league_match_event"][0]["period"]) == (
        "Visita",
        3,
    )
    assert extras["league_match_info"][0]["away_formation"] == "4-3-3"


def test_bzzoiro_incidents_keep_the_promiedos_kinds() -> None:
    event = SimpleNamespace(
        event_id=9, home="Local", away="Visita", kickoff=datetime(2026, 5, 2, 23, 0, tzinfo=UTC), data={}
    )
    base = {"minute": 50, "is_home": True, "player": "Uno", "player_id": 1}
    incidents = [
        {**base, "type": "goal", "goal_type": "penalty"},
        {**base, "type": "card", "card_type": "yellowRed", "is_home": False},
        {**base, "type": "card", "card_type": "red", "rescinded": True},  # anulada: no va
        {**base, "type": "substitution", "player_in": "Entra", "player_out": "Sale", "minute": 92},
        {**base, "type": "varDecision", "decision": "goalNotAwarded"},
        {**base, "type": "penalty_missed"},
        {**base, "type": "goal", "minute": None},  # sin minuto: no va
    ]
    rows = bz.incident_rows({"incidents": incidents}, event, "arg-x", {1: "Uno Completo"})  # type: ignore[arg-type]
    kinds = ["penal", "segunda_amarilla", "cambio", "var_anulado", "penal_errado"]
    assert [r["kind"] for r in rows] == kinds
    assert (rows[0]["player_name"], rows[0]["team"], rows[1]["team"]) == ("Uno Completo", "Local", "Visita")
    assert (rows[2]["period"], rows[2]["other_name"]) == (3, "Sale")


def test_bzzoiro_result_needs_a_score_and_squad_computes_the_age() -> None:
    def event(**data: Any) -> Any:
        when = datetime(2026, 5, 2, 23, 0, tzinfo=UTC)
        return SimpleNamespace(event_id=9, home="Local", away="Visita", kickoff=when, data=data)

    assert bz.result_row(event(home_score=1), "arg-x", 2026) is None
    row = bz.result_row(event(home_score=1, away_score=0, is_local_derby=True), "arg-x", 2026)
    assert row is not None and (row["home_goals"], row["derby"], row["match_date"]) == (1, True, "2026-05-02")
    players = [
        {"name": "Uno", "date_of_birth": "2000-12-31", "position": "G", "jersey_number": 1},
        {"name": "Dos", "date_of_birth": "sin dato"},
        {"name": None},
    ]
    squad = bz.squad_rows({"players": players}, "Local", date(2026, 12, 15))
    assert [(p["age"], p["position_group"]) for p in squad] == [(25, "Arquero"), (None, None)]


def test_models_run_end_to_end_without_the_open_dataset(monkeypatch: pytest.MonkeyPatch) -> None:
    rng = random.Random(1)  # noqa: S311
    players = [{**_player(i, rng), "full_name": f"Jugador {i}"} for i in range(1, 25)]
    clubs = ["Boca Juniors", "River Plate", "Racing", "Lanús", "Huracán", "Banfield"]
    results = [
        {
            "source": "promiedos",
            "season": year,
            "match_date": f"{year}-{month:02d}-{10 + i}",
            "home_team": home,
            "away_team": clubs[(i + month) % 6],
            "home_goals": rng.randint(0, 3),
            "away_goals": rng.randint(0, 2),
        }
        for year in (2025, 2026)
        for month in (2, 3, 4, 5, 7)
        for i, home in enumerate(clubs)
        if home != clubs[(i + month) % 6]
    ]
    cup = {"competition_code": next(iter(match_predictor.COMPETITIONS)), "opponent": "Colo Colo"}
    tables: dict[str, list[dict[str, Any]]] = {
        "player_master": players,
        "player_market_value": [{"player_id": 1, "as_of": "2026-01-01", "value_eur": 1_000_000}],
        "player_pool": [],
        "league_result": results,
        "team_match_master": [cup, cup],
        "team_country": [{"team_name": "Colo Colo", "country": "ci"}],
    }
    sent: dict[str, Any] = {}

    def down(*_: Any) -> None:
        raise FetchError("sin dataset")

    def send_models(payload: dict[str, Any], *_: Any) -> int:
        sent.update(payload)
        return 1

    monkeypatch.setattr(analytics.om, "_fetch", lambda table, *_: tables[table])
    monkeypatch.setattr(analytics.tmd, "fetch", down)
    monkeypatch.setattr(analytics, "league_stats", lambda *_: {})
    monkeypatch.setattr(analytics.load, "send_market_values", lambda *_: None)
    monkeypatch.setattr(analytics.load, "send_player_pool", lambda *_: None)
    monkeypatch.setattr(analytics.load, "send_models", send_models)
    summary = analytics.run("https://x", "k")
    assert "transfermarkt-datasets no disponible" in summary["avisos"][0]
    assert summary["partidos_liga"] == len(results) and summary["rivales_de_copa"] == 1
    assert sent["team_slug"] == "boca-juniors" and len(sent["runs"]) == 3
    analytics.run("https://x", "k", dry_run=True)


def test_league_value_rows_use_the_table_name_of_each_club(monkeypatch: pytest.MonkeyPatch) -> None:
    from pipeline import export_parquet as ex
    from sources import transfermarkt_datasets as tmd

    pool = _league_players()
    uid = next(iter(tmd.LEAGUES.values()))[1]
    monkeypatch.setattr(tmd, "LEAGUES", {"ARG1": ("ARG", uid)})
    monkeypatch.setattr(tmd, "read_csv", lambda *_: [])
    monkeypatch.setattr(tmd, "parse_players", lambda *_: [object()])
    monkeypatch.setattr(tmd, "history_rows", lambda *_: [{"team_name": "Club 1", "value_eur": 5}])
    monkeypatch.setattr(analytics, "league_rows", lambda *_: pool)
    standings = [{"competition_uid": uid, "team_name": f"Club {i}"} for i in range(6)]
    out = ex.league_value_rows({"standings": standings}, date(2026, 11, 18))
    assert {r["team_name"] for r in out["league_market_value"]} <= {f"Club {i}" for i in range(6)}
    assert out["league_market_value"] and out["league_market_value_history"][0]["competition_uid"] == uid
