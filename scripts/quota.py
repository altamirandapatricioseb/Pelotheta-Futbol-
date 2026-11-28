"""Cuotas de los servicios gratuitos (etapa 8): aviso al 80 % antes de llegar al límite.

- Supabase Free: 500 MB de base (último `db_size_bytes` de `api.pipeline_run_metrics`).
- Hugging Face: 100 GB del dataset privado (suma de los archivos del repo).

Sale con código 1 si alguna pasa el 80 %: el workflow `quota.yml` abre o comenta un issue.
"""

from __future__ import annotations

import os
import sys
from collections.abc import Iterable

import httpx

SUPABASE_LIMIT = 500 * 1024**2
HF_PRIVATE_LIMIT = 100 * 1024**3
WARN_AT = 0.8


def check(name: str, used: int | None, limit: int) -> tuple[str, bool]:
    """Línea del informe y si pasa el umbral. `used` None: no se pudo medir (no alarma)."""
    if used is None:
        return f"{name}: sin dato", False
    share = used / limit
    return f"{name}: {used / 1024**2:,.0f} MB de {limit / 1024**2:,.0f} MB ({share:.0%})", share >= WARN_AT


def supabase_size(url: str, key: str) -> int | None:
    response = httpx.get(
        f"{url.rstrip('/')}/rest/v1/pipeline_run_metrics",
        params={"select": "db_size_bytes", "order": "finished_at.desc", "limit": "1"},
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept-Profile": "api"},
        timeout=30,
    )
    rows = response.json() if response.status_code == 200 else []
    return int(rows[0]["db_size_bytes"]) if rows and rows[0].get("db_size_bytes") is not None else None


def repo_size(sizes: Iterable[int | None]) -> int:
    return sum(s or 0 for s in sizes)


def hf_size(repo: str, token: str) -> int | None:
    from huggingface_hub import HfApi

    info = HfApi(token=token).dataset_info(repo, files_metadata=True)
    return repo_size(f.size for f in info.siblings or [])


def main() -> int:
    url, key = os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SECRET_KEY", "")
    token, private = os.environ.get("HF_TOKEN", ""), os.environ.get("HF_PRIVATE_DATASET_REPO", "")
    lines = [
        check("Supabase (base)", supabase_size(url, key) if url and key else None, SUPABASE_LIMIT),
        check(
            "Hugging Face (dataset privado)",
            hf_size(private, token) if private and token else None,
            HF_PRIVATE_LIMIT,
        ),
    ]
    for text, _ in lines:
        print(text)
    return 1 if any(alarm for _, alarm in lines) else 0


if __name__ == "__main__":
    sys.exit(main())
