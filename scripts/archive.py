"""Respaldo anual al cerrar la temporada (etapa 8c de docs/plan-escala-conmebol.md).

Baja de Hugging Face la temporada cerrada del dataset público (más `referencia/`, la tarjeta y el
manifiesto) y la empaqueta en un .tar (el Parquet ya viene comprimido). Ese .tar va a un ítem de
Internet Archive (`pelotheta-futbol-<año>`, público y permanente) y, desde el workflow, a un release
de GitHub. El dataset privado (crudo de fuentes que no permiten redistribuir) nunca va a Internet
Archive: se cifra con age para `config/backup_age_recipient.txt` y va solo al release, que se puede
borrar.

Sin `--upload` no sube nada: arma los archivos, muestra qué subiría y, si hay claves, las prueba.

Uso:
    uv run --with pyrage==1.2.5 python -m scripts.archive --out respaldo [--season 2026] [--upload]
"""

from __future__ import annotations

import argparse
import os
import sys
import tarfile
from pathlib import Path
from urllib.parse import quote

import httpx

from pipeline.season import current_season
from scripts.backup import RECIPIENT, encrypt

IA_S3 = "https://s3.us.archive.org"
PUBLIC_REPO = "pelotheta/pelotheta-futbol"


def item_id(season: int) -> str:
    return f"pelotheta-futbol-{season}"


def patterns(season: int) -> list[str]:
    """Lo de una temporada: sus particiones y lo que no tiene año (referencia, tarjeta, manifiesto)."""
    return [f"*temporada={season}/*", "referencia/*", "README.md", "manifest.json"]


def pack(folder: Path, target: Path) -> int:
    """Un .tar con los archivos de `folder` (rutas relativas, orden fijo); devuelve cuántos tiene."""
    files = sorted(p for p in folder.rglob("*") if p.is_file() and ".cache" not in p.parts)
    with tarfile.open(target, "w") as tar:
        for path in files:
            tar.add(path, arcname=path.relative_to(folder).as_posix())
    return len(files)


def ia_headers(season: int, source: str, size: int, access: str, secret: str) -> dict[str, str]:
    """Cabeceras del S3 de Internet Archive (archive.org/developers/ias3.html). Los metadatos valen
    solo al crear el ítem; los textos con tildes van como `uri(...)`."""

    def text(value: str) -> str:
        return value if value.isascii() else f"uri({quote(value)})"

    return {
        "authorization": f"LOW {access}:{secret}",
        "x-amz-auto-make-bucket": "1",
        "x-archive-keep-old-version": "1",
        "x-archive-queue-derive": "0",
        "x-archive-size-hint": str(size),
        "x-archive-meta-mediatype": "data",
        "x-archive-meta-collection": "opensource_media",
        "x-archive-meta-title": text(f"Pelotheta Θ: fútbol de la Conmebol, temporada {season}"),
        "x-archive-meta-description": text(
            f"Respaldo anual del dataset abierto {source} (Parquet, temporada {season}). "
            "manifest.json y README.md dicen la licencia y las fuentes de cada archivo."
        ),
        "x-archive-meta-date": str(season),
        "x-archive-meta-language": "spa",
        "x-archive-meta-source": f"https://huggingface.co/datasets/{source}",
        "x-archive-meta01-subject": "football",
        "x-archive-meta02-subject": "conmebol",
        "x-archive-meta03-subject": "parquet",
    }


def ia_keys_ok(access: str, secret: str) -> bool:
    """Lista los ítems de la cuenta: prueba las claves sin crear nada."""
    response = httpx.get(IA_S3, headers={"authorization": f"LOW {access}:{secret}"}, timeout=60)
    return response.status_code == 200


def ia_upload(path: Path, season: int, source: str, access: str, secret: str) -> str:
    url = f"{IA_S3}/{item_id(season)}/{path.name}"
    headers = ia_headers(season, source, path.stat().st_size, access, secret)
    with path.open("rb") as handle:
        httpx.put(url, content=handle, headers=headers, timeout=1800).raise_for_status()
    return f"https://archive.org/details/{item_id(season)}"


def download(repo: str, season: int, folder: Path, token: str | None) -> None:
    from huggingface_hub import snapshot_download

    snapshot_download(
        repo, repo_type="dataset", local_dir=folder, allow_patterns=patterns(season), token=token
    )


def build(out: Path, season: int, public: str, private: str | None, token: str | None) -> list[Path]:
    """Arma los archivos del release: el .tar público y, si hay dataset privado, el suyo cifrado."""
    out.mkdir(parents=True, exist_ok=True)
    download(public, season, out / "publico", token)
    if not any((out / "publico").rglob(f"temporada={season}")):
        raise SystemExit(f"{public} no tiene archivos de la temporada {season}.")
    tar = out / f"{item_id(season)}.tar"
    pack(out / "publico", tar)
    files = [tar]
    if private:
        download(private, season, out / "privado", token)
        raw = out / f"{item_id(season)}-privado.tar"
        pack(out / "privado", raw)
        # shortcut: cifra en memoria; alcanza mientras el privado de una temporada pese < 1 GB.
        locked = raw.with_name(raw.name + ".age")
        locked.write_bytes(encrypt(raw.read_bytes(), RECIPIENT.read_text("utf-8").strip()))
        raw.unlink()
        files.append(locked)
    too_big = [f.name for f in files if f.stat().st_size >= 2 * 1024**3]
    if too_big:
        raise SystemExit(f"Pasan los 2 GiB por archivo de un release de GitHub: {too_big}")
    return files


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Respaldo anual de Pelotheta Θ")
    parser.add_argument("--out", type=Path, default=Path("respaldo"))
    parser.add_argument("--season", type=int, help="temporada a respaldar (por defecto, la que cerró)")
    parser.add_argument("--upload", action="store_true", help="subir a Internet Archive")
    args = parser.parse_args(argv)
    season = args.season or current_season() - 1
    public = os.environ.get("HF_DATASET_REPO", "").strip() or PUBLIC_REPO
    private = os.environ.get("HF_PRIVATE_DATASET_REPO", "").strip() or None
    access, secret = os.environ.get("IA_ACCESS_KEY", "").strip(), os.environ.get("IA_SECRET_KEY", "").strip()

    files = build(args.out, season, public, private, os.environ.get("HF_TOKEN") or None)
    for path in files:
        print(f"{path.name}: {path.stat().st_size // 1024} KB")
    if not (access and secret):
        print("Sin IA_ACCESS_KEY e IA_SECRET_KEY: no se sube a Internet Archive.")
        return 1 if args.upload else 0
    if not ia_keys_ok(access, secret):
        raise SystemExit("Internet Archive rechazó las claves (¿copiadas completas?).")
    print("Claves de Internet Archive: válidas.")
    if args.upload:
        print(f"Subido: {ia_upload(files[0], season, public, access, secret)}")
    else:
        print(f"Sin --upload: no se sube nada (iría a https://archive.org/details/{item_id(season)}).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
