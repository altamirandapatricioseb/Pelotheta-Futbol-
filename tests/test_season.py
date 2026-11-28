"""Temporada en curso (etapa 8)."""

from __future__ import annotations

from datetime import date

import pytest

from pipeline.season import current_season


def test_season_changes_on_february_first(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SEASON_YEAR", raising=False)
    assert current_season(date(2027, 1, 31)) == 2026  # la corrida del 1 de enero cierra la anterior
    assert current_season(date(2027, 2, 1)) == 2027
    assert current_season(date(2026, 11, 28)) == 2026


def test_season_can_be_fixed_by_hand(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SEASON_YEAR", "2024")
    assert current_season(date(2027, 6, 1)) == 2024
