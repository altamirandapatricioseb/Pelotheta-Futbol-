"""La copia web de las reglas de conclusiones y la regla común de minutos por jugador."""

from __future__ import annotations

from pipeline import conclusions

RULES = conclusions.load_rules()


def test_web_copy_matches_the_catalog() -> None:
    # La web calcula las conclusiones de los clubes con esta copia: si se edita el CSV, hay que
    # regenerarla con `python -m pipeline.conclusions`.
    assert conclusions.WEB_RULES_PATH.read_text(encoding="utf-8") == conclusions.web_rules_json(RULES)


def test_every_player_with_45_minutes_has_a_minutes_conclusion() -> None:
    # Minutos y partidos están en todas las fuentes (planilla, perfil y crudo): no depende de la calificación.
    rule = next(r for r in RULES if r.id == "j_minutos")
    assert (rule.tipo, rule.clave_num, rule.clave_den, rule.alcance, rule.minimo) == (
        "jugador",
        "minutes",
        "appearances",
        "plantel",
        0,
    )
    assert all("{jugador}" in t for t in (rule.texto_alto, rule.texto_medio, rule.texto_bajo))
    assert rule.tono_alto and rule.tono_medio and rule.tono_bajo
