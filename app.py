"""Entrypoint ASGI FastAPI untuk deployment Vercel."""

from __future__ import annotations

import sys
from pathlib import Path

_AKAR = Path(__file__).resolve().parent
_SRC = _AKAR / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from neraca.web.app import buat_app  # noqa: E402

app = buat_app(
    db=_AKAR / "data" / "processed" / "neraca.db",
    ringkasan_path=_AKAR / "eval" / "hasil" / "ringkasan.md",
)
