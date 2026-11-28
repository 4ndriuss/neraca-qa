"""Antarmuka web modern dan REST API FastAPI untuk Neraca QA.

Cara pakai::

    neraca-web                      # jalankan di http://127.0.0.1:8000
    neraca-web --port 8080          # pilih port lain
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from neraca.web.app import buat_app

__all__ = ["buat_app", "main"]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Jalankan web app & REST API Neraca QA (FastAPI).")
    parser.add_argument("--host", default="127.0.0.1", help="alamat host (bawaan: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="port server (bawaan: 8000)")
    parser.add_argument("--db", type=Path, default=Path("data/processed/neraca.db"),
                        help="path database SQLite (bawaan: data/processed/neraca.db)")
    args = parser.parse_args(argv)

    import uvicorn

    app = buat_app(db=args.db)
    print(f"Neraca QA Web berjalan di http://{args.host}:{args.port}  (API docs: /docs)")
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")
    return 0


if __name__ == "__main__":
    sys.exit(main())
