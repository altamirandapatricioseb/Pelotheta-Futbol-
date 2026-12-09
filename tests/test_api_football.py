import json

from pipeline import backfill
from sources import api_football as af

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


def test_player_rows_maps_fields_and_skips_who_did_not_play():
    (row,) = af.player_rows(PLAYERS, FIXTURE)
    assert row["player_id"] == "af-1" and row["team_name"] == "Nacional"
    assert row["minutes_played"] == 90 and row["rating"] == 7.1 and row["goals"] == 1
    assert row["goal_assist"] == 0 and row["accurate_pass"] == 33
    assert row["duel_won"] == 6 and row["duel_lost"] == 4 and row["total_shots"] is None


class FakeClient:
    def __init__(self, cached=()):
        self.cached, self.calls = set(cached), []

    def is_cached(self, url):
        return url in self.cached

    def get(self, url, params=None, headers=None, check_robots=None):
        self.calls.append(params)
        self.cached.add(f"{url}?" + "&".join(f"{k}={v}" for k, v in params.items()))
        if "fixture" in params:
            body = PLAYERS
        else:
            body = {"response": [
                {"fixture": {"id": i, "date": "2023-05-01T20:00:00+00:00", "status": {"short": "FT"}},
                 "league": {"name": "Primera"}} for i in (1, 2, 3)
            ]}  # fmt: skip

        class R:
            def text(self):
                return json.dumps(body)

        return R()


def test_season_rows_waits_for_all_games_and_resumes_from_cache():
    client = FakeClient()
    rows, used = af.season_rows(client, "k", "uru-primera", 2023, budget=2)
    assert rows is None and used == 2  # lista y un partido: faltan dos
    rows, used = af.season_rows(client, "k", "uru-primera", 2023, budget=5)
    assert used == 2 and rows is not None and len(rows) == 3


def test_af_pending_skips_published_profiles():
    jobs = backfill.af_pending({("uru-primera", 2024): {"league_player_profile"}})
    assert ("uru-primera", 2024) not in jobs and jobs[0][1] == 2024 and ("uru-primera", 2022) in jobs
