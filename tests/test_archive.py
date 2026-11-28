"""Respaldo anual (etapa 8c): qué temporada entra, el .tar y las cabeceras de Internet Archive."""

from __future__ import annotations

import fnmatch
import tarfile
from pathlib import Path
from urllib.parse import unquote

from scripts import archive


def test_patterns_take_only_the_closed_season() -> None:
    paths = [
        "pais=ARG/liga=primera/temporada=2026/league_match.parquet",
        "pais=ARG/liga=primera/temporada=2027/league_match.parquet",
        "referencia/coverage.parquet",
        "README.md",
    ]
    kept = [p for p in paths if any(fnmatch.fnmatch(p, pat) for pat in archive.patterns(2026))]
    assert kept == [paths[0], paths[2], paths[3]]


def test_pack_keeps_relative_paths_and_skips_the_hub_cache(tmp_path: Path) -> None:
    folder = tmp_path / "publico"
    (folder / "referencia").mkdir(parents=True)
    (folder / "referencia" / "coverage.parquet").write_bytes(b"x")
    (folder / ".cache" / "huggingface").mkdir(parents=True)
    (folder / ".cache" / "huggingface" / "lock").write_bytes(b"")
    assert archive.pack(folder, tmp_path / "a.tar") == 1
    with tarfile.open(tmp_path / "a.tar") as tar:
        assert tar.getnames() == ["referencia/coverage.parquet"]


def test_headers_create_a_public_data_item_with_readable_title() -> None:
    headers = archive.ia_headers(2026, "pelotheta/pelotheta-futbol", 1234, "ak", "sk")
    assert headers["authorization"] == "LOW ak:sk"
    assert headers["x-amz-auto-make-bucket"] == "1"
    assert headers["x-archive-meta-mediatype"] == "data"
    title = headers["x-archive-meta-title"]
    assert title.startswith("uri(") and title.isascii()
    assert unquote(title[4:-1]) == "Pelotheta Θ: fútbol de la Conmebol, temporada 2026"
    assert all(v.isascii() for v in headers.values())  # HTTP no acepta cabeceras con tildes
