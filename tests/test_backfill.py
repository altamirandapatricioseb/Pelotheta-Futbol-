"""Historial de temporadas pasadas (etapas 7 y 9): lectores abiertos y recorrido reanudable, sin red."""

from __future__ import annotations

import json
import re
import time
from datetime import date
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq
import pytest

from pipeline import backfill as bf
from pipeline.export_parquet import OPEN_SOURCES
from pipeline.season import SEASON_YEAR
from sources import futbol_argentino as fa
from sources import openfootball as of
from sources import sportspress as sp
from sources import wikipedia_matches as wm
from sources.wikipedia_league import WikiGame

OPENFOOTBALL = """= Colombia Primera A 2023

# Matches    3

▪ Apertura, Matchday 1
  Fri Dec 29 2023
    19:30  Santa Fe                v Deportes Tolima          0-0
  Mon Jan 1
    18:00  Once Caldas             v Fortaleza FC             2-1 (1-1)
▪ Apertura, Matchday 2
  Tue Jan 2
           Millonarios             v Santa Fe                 3-2
"""


def test_openfootball_carries_the_year_and_the_phase() -> None:
    games = of.parse(OPENFOOTBALL, 2023)
    assert [(ph, g.round, g.match_date, g.kickoff) for ph, g in games] == [
        ("Apertura", 1, date(2023, 12, 29), "19:30"),
        ("Apertura", 1, date(2024, 1, 1), "18:00"),
        ("Apertura", 2, date(2024, 1, 2), None),
    ]
    once = games[1][1]
    assert (once.home_team, once.away_team, once.home_goals, once.away_goals) == (
        "Once Caldas",
        "Fortaleza FC",
        2,
        1,
    )
    assert of.complete(OPENFOOTBALL, games)
    assert not of.complete(OPENFOOTBALL.replace("Matches    3", "Matches    380"), games)
    assert of.url_of("bra-serie-b", 2025) is None and of.url_of("bra-serie-a", 2018)


ARG_CSV = (
    "date,time,home_team,away_team,home_score,away_score,home_pens,away_pens,tournament,season,phase,group,"
    "matchday,venue,neutral,source,status\n"
    "2024-02-01,19:00,Boca Juniors,River Plate,1,0,,,Primera Division - Apertura,2024,zonas,Zona A,Fecha 3,"
    "La Bombonera,false,https://es.wikipedia.org/wiki/X,\n"
    "2024-02-02,,Atlanta,Almagro,2,2,,,Primera Nacional,2024,,,Octavos,,false,https://es.wikipedia.org/wiki/Y,\n"
    "2024-02-03,,Tigre,Lanús,1,1,,,Primera Division - Apertura,2024,,,Fecha 4,,false,"
    "https://es.wikipedia.org/wiki/X + https://www.rsssf.org/,\n"
    "2024-02-04,,Tigre,Lanús,0,0,,,Primera Division - Apertura,2024,,,Fecha 5,,false,"
    "https://es.wikipedia.org/wiki/X,suspendido\n"
    "2024-02-05,,Comunicaciones,Colegiales,1,0,,,Primera B,2024,,,Fecha 1,,false,https://es.wikipedia.org/wiki/Z,\n"
)


def test_futbol_argentino_takes_only_whole_wikipedia_rows_of_its_league(monkeypatch) -> None:
    monkeypatch.setattr(fa, "MAX_MISSING", 0.5)  # la fila de RSSSF es 1 de 3 de la liga
    ((phase, g),) = fa.parse(ARG_CSV, "arg-liga-profesional-argentina")  # sin RSSSF ni suspendidos
    assert (
        phase == "Apertura · Zona A" and g.round == 3 and g.venue == "La Bombonera" and g.kickoff == "19:00"
    )
    ((phase, g),) = fa.parse(ARG_CSV, "arg-primera-nacional")
    assert phase == "Primera Nacional · Octavos" and g.round is None
    assert len(fa.parse(ARG_CSV, "arg-primera-b")) == 1
    assert fa.league_of("Primera B Nacional") is None and fa.league_of("Primera B") == "arg-primera-b"
    assert fa.league_of("Torneo Argentino A - Zona 1") == "arg-federal-a"


def test_futbol_argentino_drops_a_season_that_misses_rows() -> None:
    assert fa.parse(ARG_CSV, "arg-liga-profesional-argentina") == []  # 1 de 3 filas sin Wikipedia


COPA = """# Matches    3

▪ Round 1
  Tue Jan 22 2019
    21:30  Delfín SC (ECU)         v Club Nacional (PAR)      3-0 (2-0)

▪ Gruppe 2
  Tue Mar 5
           Flamengo (BRA)          v San José (BOL)           6-1

▪ Round of 16
  Wed Jul 24
           Boca Juniors (ARG)      v Athletico PR (BRA)       2-0
"""


def test_openfootball_reads_the_cup_phases_without_the_country() -> None:
    games = of.parse(COPA, 2019)
    assert [(p, g.round) for p, g in games] == [(None, 1), ("Grupo 2", None), ("Octavos de final", None)]
    assert games[0][1].home_team == "Delfín SC" and games[2][1].away_team == "Athletico PR"
    assert of.complete(COPA, games)


def test_openfootball_does_not_jump_a_year_when_a_cup_goes_back_in_the_calendar() -> None:
    text = """▪ Gruppe 7
  Tue Mar 3 2020
    19:15  A v B  1-0
  Tue Sep 15
    19:15  B v A  0-0
▪ Gruppe 8
  Tue Mar 3
    21:30  C v D  0-3
  Sat Jan 30
    17:00  C v A  1-0
"""
    dates = [g.match_date for _, g in of.parse(text, 2020)]
    assert dates == [date(2020, 3, 3), date(2020, 9, 15), date(2020, 3, 3), date(2020, 1, 30)]


def test_ligafutve_keeps_the_first_division_phases_of_the_year() -> None:
    seasons = [
        {"id": 235, "name": "Temporada 2022 Liga FUTVE Fase Regular"},
        {"id": 239, "name": "Temporada 2022 Liga FUTVE 2 Grupo Centro Oriental"},
        {"id": 288, "name": "Cuadrangular A - Torneo Apertura Temporada 2024"},
    ]
    assert sp.ligafutve_phases(seasons, 2022) == {235: "Fase Regular"}
    assert sp.ligafutve_phases(seasons, 2024) == {288: "Cuadrangular A - Apertura"}


def test_names_take_todays_spelling_only_when_unambiguous() -> None:
    current = {"Flamengo", "Vasco da Gama", "Atlético Mineiro", "Atlético Paranaense"}
    alias = bf.current_names({"Flamengo RJ", "Vasco da Gama RJ", "Paraná Clube", "Atlético MG"}, current)
    assert alias == {"Flamengo RJ": "Flamengo", "Vasco da Gama RJ": "Vasco da Gama"}
    assert bf.current_names({"Botafogo SP"}, {"Botafogo", "Botafogo-SP"}) == {}  # dos candidatos: ninguno


def _file(uid: str, year: int, tabla: str) -> dict[str, str]:
    return {"ruta": f"pais={uid[:3].upper()}/liga={uid}/temporada={year}/{tabla}.parquet", "tabla": tabla}


def test_pending_skips_what_is_published_and_the_current_season() -> None:
    published = bf.done(
        {
            "archivos": [
                _file("bra-serie-a", 2024, "league_result"),
                _file("bra-serie-b", 2015, "league_standing"),
                _file("per-liga-1", 2022, "league_standing"),
            ]
        }
    )
    jobs = bf.pending(published, last_year=2024)
    assert ("bra-serie-a", 2024) not in jobs and ("bra-serie-b", 2024) in jobs
    assert ("bra-serie-b", 2015) not in jobs  # sin fuente de resultados ese año: la tabla alcanza
    assert ("per-liga-1", 2022) in jobs  # Wikipedia da sus resultados: falta league_result
    assert jobs[0][1] == 2024 and all(year <= 2024 for _, year in jobs)
    assert all(year < SEASON_YEAR for _, year in bf.pending({}))
    old = {(uid, year) for uid, year in bf.pending({}) if year < bf.WIKI_FROM}
    assert ("arg-liga-profesional-argentina", 2000) in old and ("arg-federal-a", 2010) in old
    assert all(uid.startswith("arg-") for uid, _ in old)  # antes de 2014 solo Argentina tiene fuente
    assert min(year for _, year in old) == 1985


def test_a_season_published_by_half_is_fetched_again_until_it_has_more_games() -> None:
    file = _file("bol-primera", 2022, "league_result")
    half = bf.done({"archivos": [{**file, "filas": 192}]})
    assert ("bol-primera", 2022) in bf.pending(half)
    assert ("bol-primera", 2022) not in bf.pending(bf.done({"archivos": [{**file, "filas": 320}]}))


def test_history_titles_follow_the_name_of_each_year() -> None:
    assert bf.history_titles("uru-primera", 2014) == [
        (None, "Campeonato Uruguayo de Primera División 2014-15")
    ]
    assert [phase for phase, _ in bf.history_titles("uru-primera", 2021)] == ["Apertura", "Clausura"]
    assert [phase for phase, _ in bf.history_titles("chi-primera", 2017)] == ["Clausura", "Transición"]
    assert bf.history_titles("bra-serie-b", 2015) == []


def test_run_writes_each_season_in_its_partition_and_resumes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    games: bf.Games = [
        ("Fase", WikiGame(1, date(2024, 3, 1), "Flamengo RJ", "Santos FC", 2, 0, None)),
        ("Fase", WikiGame(2, date(2025, 1, 8), "Santos FC", "Flamengo RJ", 1, 1, None)),  # cruza el año
    ]
    source = bf._from_games("openfootball", lambda client, uid, year: games)
    monkeypatch.setattr(bf, "RESULT_SOURCES", [("openfootball", lambda uid, year: year == 2024, source)])
    monkeypatch.setattr(bf, "pending", lambda published: [] if published else [("bra-serie-a", 2024)])

    def read(ruta: str) -> list[dict[str, str]]:
        return [{"team_name": "Flamengo"}, {"team_name": "Santos"}]

    today = {"archivos": [_file("bra-serie-a", SEASON_YEAR, "league_standing")]}
    clients = {"openfootball": None}
    assert bf.run(today, read, tmp_path, time.monotonic() + 60, clients) == []  # type: ignore[arg-type]
    written = bf.run(None, read, tmp_path, time.monotonic() + 60, clients)  # type: ignore[arg-type]
    assert written == [("bra-serie-a", 2024)]
    files = {
        f["ruta"]: f
        for f in json.loads((tmp_path / "publico" / "manifest.json").read_text("utf-8"))["archivos"]
    }
    part = "pais=BRA/liga=bra-serie-a/temporada=2024"
    assert {f"{part}/{v}.parquet" for v in ("league_result", "league_standing", "league_situation")} <= set(
        files
    )
    assert files[f"{part}/league_result.parquet"]["fuentes"] == ["openfootball"]
    assert files[f"{part}/league_match_info.parquet"]["filas"] == 2
    standing = pq.read_table(tmp_path / "publico" / part / "league_standing.parquet").to_pylist()
    assert [(r["team_name"], r["points"]) for r in standing] == [("Flamengo RJ", 4), ("Santos FC", 1)]
    # Sin tiempo no empieza ninguna liga.
    monkeypatch.setattr(bf, "pending", lambda published: [("bra-serie-a", 2024)])
    assert bf.run(None, read, tmp_path / "b", time.monotonic() - 1, clients) == []  # type: ignore[arg-type]


def test_old_names_take_todays_spelling_of_the_same_league(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    games: bf.Games = [("Fase", WikiGame(1, date(2024, 3, 1), "Flamengo RJ", "Santos FC", 2, 0, None))]
    source = bf._from_games("openfootball", lambda client, uid, year: games)
    monkeypatch.setattr(bf, "RESULT_SOURCES", [("openfootball", lambda uid, year: True, source)])
    out = bf.partition({"openfootball": None}, "bra-serie-a", 2024, {"Flamengo", "Santos"})  # type: ignore[dict-item]
    assert {(r["home_team"], r["away_team"]) for r in out["league_result"]} == {("Flamengo", "Santos")}
    assert {r["team_name"] for r in out["league_standing"]} == {"Flamengo", "Santos"}
    assert {r["competition_uid"] for rows in out.values() for r in rows} == {"bra-serie-a"}


def test_every_system_league_with_open_history_is_walked() -> None:
    assert {"arg-federal-a", "bra-serie-b", "ven-primera", "bol-primera", "col-primera-a"} <= set(
        bf.leagues()
    )


def test_sources_of_new_rows_are_publishable() -> None:
    assert {name for name, _, _ in bf.RESULT_SOURCES} <= set(OPEN_SOURCES)


def test_the_workflow_shares_the_export_lock_and_uploads_before_the_timeout() -> None:
    workflow = Path(".github/workflows/backfill.yml").read_text("utf-8")
    assert "group: export-parquet" in workflow  # las dos reescriben el manifest
    timeout = int(re.search(r"timeout-minutes: (\d+)", workflow).group(1))
    default = int(re.search(r"default: '(\d+)'", workflow).group(1))
    assert default + 30 <= timeout  # margen para escribir y subir


class FakeBzzoiro:
    """Seis partidos de 2024 con un jugador de 90 minutos; cuenta las consultas."""

    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir, self.calls = cache_dir, 0

    def get(self, path: str, params: Any = None, cache_key: str | None = None) -> dict[str, Any]:
        self.calls += 1
        if path == "/api/v2/events/":
            year = int(params["date_from"][:4])
            ev = [
                {"id": i, "event_date": f"{year}-03-0{i}T20:00:00+00:00", "status": "finished"}
                for i in range(1, 7)
            ]
            return {"results": ev if year == 2024 else [], "next": None}
        if path.endswith("/lineups/"):
            side = {"team_name": "Flamengo", "players": [{"id": 7, "name": "Pedro", "position": "F"}]}
            return {"lineups": {"home": side}}
        return {"player_stats": [{"player_id": 7, "minutes_played": 90, "goals": 1, "touches": 30}]}


def test_players_of_a_past_season_go_whole_with_the_raw_private(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(bf, "pending", lambda published: [])
    monkeypatch.setattr(bf, "PLAYER_LEAGUES", ["bra-serie-a"])
    client = FakeBzzoiro(tmp_path / "cache")
    # Sin consultas para la temporada entera no se pide ningún partido: solo la lista.
    assert bf.season_players(client, "bra-serie-a", 2024, budget=12) == ({}, 1)  # type: ignore[arg-type]
    assert bf.run(None, lambda r: [], tmp_path / "a", time.monotonic() + 60, {}, client, budget=10) == []  # type: ignore[arg-type]
    assert client.calls == 1
    written = bf.run(None, lambda r: [], tmp_path, time.monotonic() + 60, {}, client)  # type: ignore[arg-type]
    assert written == [("bra-serie-a", 2024)]
    part = "pais=BRA/liga=bra-serie-a/temporada=2024"
    profile = pq.read_table(tmp_path / "publico" / part / "league_player_profile.parquet").to_pylist()
    assert [(p["player_name"], p["minutes"]) for p in profile] == [("Pedro", 540)]
    assert (tmp_path / "privado" / part / "league_player_match.parquet").exists()
    assert not (tmp_path / "publico" / part / "league_player_match.parquet").exists()
    published = {("bra-serie-a", 2024): {"league_player_profile"}}
    assert ("bra-serie-a", 2024) not in bf.player_pending(published)
    assert bf.player_pending({})[-1] == ("bra-serie-a", bf.PLAYERS_FROM)


BOX = """== Fecha 1 ==
{{Partido
| local = [[Club Atlético Vélez Sarsfield|Vélez Sarsfield]]
| resultado = 2:1''' (0:0)
| visita = [[Club Atlético Aldosivi|Aldosivi]]
| fecha = 13 de febrero de 2015, 18:00
| goleslocal =
* [[Milton Caraglio|Caraglio]] {{gol|18}} {{penalti|84}}
| golesvisita =
* [[Fabián Cubero (futbolista)|Cubero]] {{autogol|60}}
}}
{{Partidos
| local = [[Club Atlético Boca Juniors|Boca Juniors]]
| resultado = 1:0
| visita = [[Racing Club]]
| fecha = {{fecha|14|2|2015}}, 19:00
| goleslocal =
| golesvisita =
}}
"""


def test_wikipedia_boxes_give_each_goal_with_its_scorer_and_side() -> None:
    first, second = wm.parse_boxes(BOX, 2015)
    assert (first.match_date, first.home, first.away) == (date(2015, 2, 13), "Vélez Sarsfield", "Aldosivi")
    assert [(s, g.player, g.minute, g.kind) for s, g in first.goals] == [
        ("home", "Milton Caraglio", 18, "gol"),
        ("home", "Milton Caraglio", 84, "penal"),
        ("away", "Fabián Cubero", 60, "autogol"),
    ]
    assert second.match_date == date(2015, 2, 14)
    assert wm.complete(first) and not wm.complete(second)  # al 1-0 le falta el goleador


def test_scorers_cross_the_published_results_and_need_coverage() -> None:
    boxes = wm.parse_boxes(BOX, 2015)
    results = [
        {"ext_id": "a", "match_date": "2015-02-13", "home_team": "Vélez", "away_team": "Aldosivi",
         "home_goals": 2, "away_goals": 1},
    ]  # fmt: skip
    found, events = bf.scorer_lines(boxes, results, 2015)
    lines = {(r["team_name"], r["player_name"]): r for r in found}
    assert lines[("Vélez", "Milton Caraglio")]["goals"] == 2
    assert lines[("Vélez", "Milton Caraglio")]["penalty_goals"] == 1
    # El gol en contra figura en la lista de Aldosivi, pero lo hizo un jugador de Vélez.
    assert lines[("Vélez", "Fabián Cubero")]["own_goals"] == 1
    assert lines[("Vélez", "Fabián Cubero")]["goals"] == 0
    # Un segundo partido de Vélez sin caja deja su cobertura en la mitad: sus goleadores no van (los
    # totales de la temporada mentirían), pero las incidencias del partido con caja sí.
    other = {**results[0], "ext_id": "b", "match_date": "2015-02-20", "away_team": "Racing"}
    partial, partial_events = bf.scorer_lines(boxes, [*results, other], 2015)
    assert partial == [] and len(partial_events) == 3
    assert [(e["team"], e["minute"], e["kind"]) for e in events] == [
        ("Vélez", 18, "gol"),
        ("Vélez", 84, "penal"),
        ("Vélez", 60, "gol_en_contra"),
    ]
    # Con los minutos de las incidencias, el equipo suma goles por tramo; el gol en contra es de Aldosivi.
    result = {**results[0], "source": "wikipedia", "season": 2015, "home_goal_minutes": "[]"}
    rows = {r["team_name"]: r["stats"] for r in bf.team_matches([result], events)}
    assert rows["Vélez"]["points"] == 3 and rows["Aldosivi"]["goals_for"] == 1
    assert rows["Vélez"]["goals_for_16_30"] == 1 and rows["Vélez"]["goals_for_76_90"] == 1
    assert rows["Aldosivi"]["goals_for_46_60"] == 1
    # Sin minutos, solo lo que sale del resultado.
    assert "goals_for_00_15" not in bf.team_matches([result], [])[0]["stats"]


class FakeWiki:
    def get(self, url: str, **kwargs: Any) -> Any:
        return type("R", (), {"text": lambda self: BOX})()


def test_club_season_articles_of_the_teams_in_the_league() -> None:
    pages = {
        "Argentine_football_club_seasons": '<a title="Category:Club Atlético Boca Juniors seasons">'
        '<a title="Category:Club Atlético Vélez Sarsfield seasons">',
        "Club_Atl%C3%A9tico_Boca_Juniors_seasons": '<a title="2015 Club Atlético Boca Juniors season">'
        '<a title="2014–15 Club Atlético Boca Juniors season">'
        '<a title="2016 Club Atlético Boca Juniors season">',
    }

    class Wiki:
        def get(self, url: str, **kwargs: Any) -> Any:
            page = next(v for k, v in pages.items() if url.endswith(k))
            return type("R", (), {"text": lambda self: page})()

    bf._club_cats.clear()
    titles = bf.club_season_titles(Wiki(), "arg-liga-profesional-argentina", 2015, {"Boca Juniors"})  # type: ignore[arg-type]
    assert titles == ["2015 Club Atlético Boca Juniors season", "2014–15 Club Atlético Boca Juniors season"]
    bf._club_cats.clear()


def test_run_publishes_the_scorers_of_a_covered_season(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(bf, "pending", lambda published: [])
    monkeypatch.setattr(bf, "wiki_titles", lambda client, uid, year: ["Torneo"])
    uid = "arg-liga-profesional-argentina"
    result = {"ext_id": "a", "match_date": "2015-02-13", "home_team": "Vélez", "away_team": "Aldosivi",
              "home_goals": 2, "away_goals": 1, "source": "wikipedia", "season": 2015}  # fmt: skip
    today = {"archivos": [_file(uid, 2015, "league_result"), _file(uid, 2009, "league_result")]}
    clients = {"wikipedia": FakeWiki(), "futbol_argentino_data": None}

    def read(ruta: str) -> list[dict[str, Any]]:
        return [{**result, "season": int(ruta.split("temporada=")[1][:4])}]

    written = bf.run(today, read, tmp_path, time.monotonic() + 60, clients)  # type: ignore[arg-type]
    # 2009: antes de los anexos con goleadores no se pregunta a Wikipedia; sí suma lo propio del equipo.
    assert written == [(uid, 2015), (uid, 2009)]
    team = pq.read_table(
        tmp_path / "publico" / f"pais=ARG/liga={uid}/temporada=2015/league_team_match.parquet"
    )
    assert team.num_rows == 2
    part = f"pais=ARG/liga={uid}/temporada=2015/league_scorer.parquet"
    lines = pq.read_table(tmp_path / "publico" / part).to_pylist()
    assert sorted((r["player_name"], r["goals"]) for r in lines) == [
        ("Fabián Cubero", 0),
        ("Milton Caraglio", 2),
    ]
