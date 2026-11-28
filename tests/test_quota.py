"""Alertas de cuota (etapa 8)."""

from __future__ import annotations

from scripts.quota import SUPABASE_LIMIT, check, repo_size


def test_quota_warns_from_80_percent_and_not_without_data() -> None:
    assert check("Base", int(SUPABASE_LIMIT * 0.79), SUPABASE_LIMIT)[1] is False
    text, alarm = check("Base", int(SUPABASE_LIMIT * 0.8), SUPABASE_LIMIT)
    assert alarm and "80%" in text
    assert check("Base", None, SUPABASE_LIMIT) == ("Base: sin dato", False)
    assert repo_size([10, None, 5]) == 15
