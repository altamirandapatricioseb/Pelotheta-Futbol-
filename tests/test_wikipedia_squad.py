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


from sources.wikipedia_squad import parse_es_annex  # noqa: E402

ANNEX = """
=== Plantilla completa ===
{| class="sortable"
|- align=center
!N.º
!Nombre
!Posición
|- bgcolor=#FFFFE0
!'''1'''
|{{Bandera|Ecuador}} [[Máximo Banguera]] {{capBSC}} <small>2°</small>
|rowspan="2"|{{por}} [[Guardameta (fútbol)|Portero]]
|align=center|{{edad|16|12|1985}}
|align=center|0
|align=center|0
| align=left| [[Club Social Espoli|C.S.C.D. Espoli]]
|2021

|-
!'''22'''
|{{Bandera|Ecuador}} '''Kenner Leni'''
|align=center|{{edad|20|04|1996}}
|align=center|0
|align=center|0
| align=left| [[Club Sport Patria|C.S. Patria]]
|2019

|-
!'''3'''
|[[Frickson Erazo]]
|rowspan="1"|[[Defensa (fútbol)|Defensa]] central
|align=center|{{edad|05|05|1988}}
|align=center|0
|align=center|0
|
|2020
|}
"""


def test_anexo_en_espanol_posicion_con_rowspan_y_fecha_de_nacimiento():
    rows = {r["player_name"]: r for r in parse_es_annex(ANNEX, "Barcelona", 2019)}
    assert set(rows) == {"Máximo Banguera", "Kenner Leni", "Frickson Erazo"}
    assert rows["Máximo Banguera"]["shirt"] == 1
    assert rows["Máximo Banguera"]["position_group"] == "Arquero"
    # El rowspan de la posición cubre la fila siguiente: sigue siendo arquero.
    assert rows["Kenner Leni"]["position_group"] == "Arquero"
    assert rows["Frickson Erazo"]["position_group"] == "Defensor"
    assert rows["Kenner Leni"]["birth_date"] == "1996-04-20"
    assert rows["Frickson Erazo"]["age"] == 2019 - 1988


def test_anexo_sin_plantilla_no_tiene_filas():
    assert parse_es_annex("== Pretemporada ==", "Club", 2019) == []


TEMPLATE_ANNEX = """== Plantilla ==
=== Jugadores ===
{{Jugador de fútbol|no=1|nat=ECU|pos=POR|name=[[Adrián Bone]]|edad={{edad|8|9|1988}}
}}
{{Jugador de fútbol
|no=2
|nat=ARG|pos=DEF
|name=[[Pedro Ortiz Angulo|Pedro Ortiz]] {{cap}}
|edad={{edad|19|02|1990}}
}}
{{Jugador de fútbol|num='''9'''|nombre=[[Mauro Quiroga]]|nac=Perú|pos=DEL|edad={{edad|7|12|1989}}}}
"""


def test_anexo_en_espanol_con_plantillas_jugador_de_futbol():
    rows = {r["player_name"]: r for r in parse_es_annex(TEMPLATE_ANNEX, "Independiente del Valle", 2022)}
    assert set(rows) == {"Adrián Bone", "Pedro Ortiz", "Mauro Quiroga"}
    assert rows["Adrián Bone"]["position_group"] == "Arquero"
    assert rows["Adrián Bone"]["birth_date"] == "1988-09-08"
    assert rows["Pedro Ortiz"]["shirt"] == 2  # plantilla en varias líneas
    assert rows["Pedro Ortiz"]["position_group"] == "Defensor"
    assert rows["Mauro Quiroga"]["shirt"] == 9  # `num='''9'''` con apóstrofes y `nombre=`
    assert rows["Mauro Quiroga"]["nationality"] == "Perú"


def test_anexo_en_espanol_tabla_de_una_fila_por_jugador():
    annex = (
        "== Jugadores ==\n"
        '| 25 || {{por}} || {{bandera|Ecuador}} || align="left" | [[Daniel Viteri]]\n'
        "|| 37 || 2018\n"
        "| 2 || {{def}} || {{bandera|Ecuador}} || [[Jorge Guagua|Guagua]]\n"
    )
    rows = {r["player_name"]: r for r in parse_es_annex(annex, "Guayaquil City", 2019)}
    assert rows["Daniel Viteri"]["shirt"] == 25
    assert rows["Daniel Viteri"]["position_group"] == "Arquero"
    assert rows["Jorge Guagua"]["position_group"] == "Defensor"
