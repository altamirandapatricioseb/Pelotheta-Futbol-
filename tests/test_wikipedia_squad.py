from sources.wikipedia_squad import parse_squad

SAMPLE = """
=== Squad information ===
{{Fs start}}
{{Fs player|no=1|nat=Brazil|pos=GK|name=[[Fernando Prass]]|other=vice-captain}}
{{Fs player|no=9|nat=Colombia|pos=FW|name=[[Miguel Borja]]}}
{{Fs player|no=25|pos=DF|nat=Brazil|name={{sortname|Antônio|Carlos}}}}
{{Fs player|no=x|nat=Chile|pos=MF|name=Plain Name}}
{{Fs player|no=30|pos=MF|nat=Brazil|name=}}
{{Fs end}}
"""


def test_extrae_jugadores_con_posicion_y_numero():
    rows = {r["player_name"]: r for r in parse_squad(SAMPLE, "Palmeiras")}
    assert set(rows) == {"Fernando Prass", "Miguel Borja", "Antônio Carlos", "Plain Name"}
    assert rows["Fernando Prass"]["shirt"] == 1
    assert rows["Fernando Prass"]["position_group"] == "Arquero"
    assert rows["Miguel Borja"]["position_group"] == "Delantero"
    assert rows["Antônio Carlos"]["position_group"] == "Defensor"


def test_numero_invalido_queda_en_none_y_sin_nombre_no_entra():
    rows = {r["player_name"]: r for r in parse_squad(SAMPLE, "Palmeiras")}
    assert rows["Plain Name"]["shirt"] is None
    assert rows["Plain Name"]["position_group"] == "Mediocampista"
    assert all(r["team_name"] == "Palmeiras" and r["source"] == "wikipedia" for r in rows.values())


def test_sin_plantilla_no_hay_filas():
    assert parse_squad("== Statistics ==\n{| wikitable |}", "Club") == []
