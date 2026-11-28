"""Temporada en curso (etapa 8: cierre de temporada automático).

Las ligas de la Conmebol van por año calendario y arrancan entre fines de enero y marzo: la temporada
cambia el 1 de febrero, así la corrida del 1 de enero todavía cierra la anterior. `SEASON_YEAR` en el
entorno la fija a mano (por ejemplo, para reprocesar un año).
"""

from __future__ import annotations

import os
from datetime import date


def current_season(today: date | None = None) -> int:
    fixed = os.environ.get("SEASON_YEAR", "").strip()
    if fixed:
        return int(fixed)
    today = today or date.today()
    return today.year if today.month >= 2 else today.year - 1


SEASON_YEAR = current_season()
