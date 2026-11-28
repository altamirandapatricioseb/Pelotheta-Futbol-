"""Configuración común de los tests."""

import os

# Los datos de prueba son de 2026: la temporada queda fija para que la suite no cambie sola el 1-feb-2027.
os.environ.setdefault("SEASON_YEAR", "2026")
