import json
import time
from pathlib import Path

import pytest

from pipeline import backfill
from sources import api_football as af
from sources.http_client import DeadlineError, PoliteClient, RateLimitedFetchError

FIXTURE = {"fixture_id": 7, "match_date": "2023-05-01", "league_name": "Primera División"}
PLAYERS = {
    "response": [
        {
            "team": {"name": "Nacional"},
            "players": [
                {
                    "player": {"id": 1, "name": "Juan"},
                    "statistics": [
                        {
                            "games": {"minutes": 90, "position": "M", "rating": "7.1"},
                            "goals": {"total": 1, "assists": None, "conceded": 0, "saves": None},
                            "passes": {"total": 40, "key": 2, "accuracy": "33"},
                            "duels": {"total": 10, "won": 6},
                        }
                    ],
                },
                {"player": {"id": 2, "name": "Suplente"}, "statistics": [{"games": {"minutes": None}}]},
            ],
        }
    ]
}
QUOTA_BODY = json.dumps({"errors": {"rateLimit": "Too many requests"}, "response": []}).encode()
PLAN_BODY = json.dumps({"errors": {"plan": "Free plans do not have access to this season"}}).encode()


def test_player_rows_maps_fields_and_skips_who_did_not_play():
    (row,) = af.player_rows(PLAYERS, FIXTURE)
    assert row["player_id"] == "af-1" and row["team_name"] == "Nacional"
    assert row["minutes_played"] == 90 and row["rating"] == 7.1 and row["goals"] == 1
    assert row["goal_assist"] == 0 and row["accurate_pass"] == 33
    assert row["duel_won"] == 6 and row["duel_lost"] == 4 and row["total_shots"] is None


class Resp:
    def __init__(self, body, status=200):
        self.status, self.body = status, json.dumps(body).encode() if isinstance(body, dict) else body


def fixtures_body(country="Uruguay", name="Primera División", n=3):
    return {
        "response": [
            {
                "fixture": {"id": i, "date": "2023-05-01T20:00:00+00:00", "status": {"short": "FT"}},
                "league": {"name": name, "country": country},
            }
            for i in range(1, n + 1)
        ]
    }


class FakeClient:
    def __init__(self, cached=(), fixtures=None):
        self.cached, self.calls = set(cached), []
        self.fixtures = fixtures

    def is_cached(self, url):
        return url in self.cached

    def get(self, url, params=None, headers=None, check_robots=None, cache_if=None):
        self.calls.append(params)
        self.cached.add(f"{url}?" + "&".join(f"{k}={v}" for k, v in params.items()))
        body = PLAYERS if "fixture" in params else (self.fixtures or fixtures_body())
        return Resp(body)


def test_season_rows_waits_for_all_games_and_resumes_from_cache():
    client = FakeClient(fixtures=fixtures_body("Venezuela"))
    rows, used = af.season_rows(client, "k", "ven-primera", 2023, budget=2)
    assert rows is None and used == 2  # lista y un partido: faltan dos
    rows, used = af.season_rows(client, "k", "ven-primera", 2023, budget=5)
    assert used == 2 and rows is not None and len(rows) == 3


def test_medio_anio_no_se_publica_como_temporada_entera():
    client = FakeClient(fixtures=fixtures_body("Venezuela", "Primera División - Apertura"))
    with pytest.raises(af.ApiFootballError, match="medio año"):
        af.season_rows(client, "k", "ven-primera", 2023, budget=9)


def test_paraguay_acepta_division_profesional():
    client = FakeClient(fixtures=fixtures_body("Paraguay", "Division Profesional - Apertura"))
    assert len(af.fixtures(client, "k", 250, 2023, "Paraguay")) == 3


def test_af_pending_skips_published_profiles():
    jobs = backfill.af_pending({("uru-primera", 2024): {"league_player_profile"}})
    assert ("uru-primera", 2024) not in jobs and jobs[0][1] == 2024 and ("uru-primera", 2022) in jobs


def test_liga_de_otro_pais_corta_en_rojo_sin_publicar():
    client = FakeClient(fixtures=fixtures_body(country="Argentina"))
    with pytest.raises(af.ApiFootballError, match="se esperaba la Primera División de Uruguay"):
        af.season_rows(client, "k", "uru-primera", 2023, budget=5)


def _real_client(tmp_path: Path) -> PoliteClient:
    return PoliteClient(
        af.SOURCE, cache_dir=tmp_path, manifest_path=tmp_path / "m.jsonl", respect_robots=False
    )


def test_error_no_queda_en_cache_y_se_vuelve_a_pedir(tmp_path, monkeypatch):
    client = _real_client(tmp_path)
    respuestas = [
        (200, "application/json", QUOTA_BODY),
        (200, "application/json", json.dumps(fixtures_body()).encode()),
    ]
    monkeypatch.setattr(client, "_fetch_with_retries", lambda url, headers: (*respuestas.pop(0), url))
    with pytest.raises(af.ApiFootballQuotaError):
        af._get(client, "k", "/fixtures", league=268, season=2023)
    assert not af.is_cached(client, "/fixtures", league=268, season=2023)  # el error no quedó fijo
    assert af._get(client, "k", "/fixtures", league=268, season=2023)["response"]
    assert af.is_cached(client, "/fixtures", league=268, season=2023)  # la respuesta buena sí


def test_sin_cache_if_el_cliente_guarda_como_antes(tmp_path, monkeypatch):
    client = _real_client(tmp_path)
    monkeypatch.setattr(client, "_fetch_with_retries", lambda url, headers: (500, "text/plain", b"x", url))
    client.get("https://example.com/a")  # otras fuentes: sin cache_if se guarda toda respuesta
    assert client.is_cached("https://example.com/a")


def test_error_real_no_es_cuota(tmp_path, monkeypatch):
    client = _real_client(tmp_path)
    monkeypatch.setattr(
        client, "_fetch_with_retries", lambda url, headers: (200, "application/json", PLAN_BODY, url)
    )
    with pytest.raises(af.ApiFootballError, match="plan"):
        af._get(client, "k", "/fixtures", league=268, season=2025)


def test_429_que_no_se_va_es_cuota():
    class Client:
        def get(self, *a, **k):
            raise RateLimitedFetchError("HTTP 429")

    with pytest.raises(af.ApiFootballQuotaError):
        af._get(Client(), "k", "/fixtures", league=1, season=2023)


def test_tiempo_agotado_es_cuota_y_no_error():
    class Client:
        def get(self, *a, **k):
            raise DeadlineError("Sin tiempo")

    with pytest.raises(af.ApiFootballQuotaError):
        af._get(Client(), "k", "/fixtures", league=1, season=2023)


def _sin_bajada(monkeypatch, temporadas):
    monkeypatch.setattr(backfill, "current_club_names", lambda m, r: {})
    monkeypatch.setattr(backfill, "done", lambda m: {})
    monkeypatch.setattr(backfill, "pending", lambda p: [])
    monkeypatch.setattr(backfill, "scorer_pending", lambda p: [])
    monkeypatch.setattr(backfill, "team_pending", lambda p: [])
    monkeypatch.setattr(backfill, "player_pending", lambda p: [])
    monkeypatch.setattr(backfill, "af_pending", lambda p: temporadas)


def test_corte_por_cuota_conserva_lo_bajado_y_no_marca_error(monkeypatch):
    _sin_bajada(monkeypatch, [("uru-primera", 2023), ("uru-primera", 2022)])
    rotos: list[str] = []
    monkeypatch.setattr(backfill.ex, "league_broke", rotos.append)
    llamadas = []

    def season_rows(*args):
        llamadas.append(args[2:4])
        raise af.ApiFootballQuotaError("cuota del día")

    monkeypatch.setattr(af, "season_rows", season_rows)
    written = backfill.run(
        None, lambda r: [], Path("x"), time.monotonic() + 600, {}, None, api_football=(FakeClient(), "k")
    )
    assert written == [] and rotos == [] and llamadas == [("uru-primera", 2023)]  # corta, no sigue


def test_error_real_queda_en_rojo_y_sigue_con_otras_temporadas(monkeypatch):
    _sin_bajada(monkeypatch, [("uru-primera", 2023), ("uru-primera", 2022)])
    rotos: list[str] = []
    monkeypatch.setattr(backfill.ex, "league_broke", rotos.append)

    def season_rows(*args):
        if args[3] == 2023:
            raise af.ApiFootballError("plan no permite la temporada")
        return None, 0

    monkeypatch.setattr(af, "season_rows", season_rows)
    backfill.run(
        None, lambda r: [], Path("x"), time.monotonic() + 600, {}, None, api_football=(FakeClient(), "k")
    )
    assert rotos == ["uru-primera"]
