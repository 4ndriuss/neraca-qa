"""REST API FastAPI dan server statis untuk antarmuka web Neraca QA.

Membungkus ``neraca.alat.Alat`` (perhitungan Decimal deterministik) dan
``neraca.agen`` (agen LLM Groq) sebagai endpoint JSON lengkap dengan
dokumentasi OpenAPI otomatis di ``/docs``.
"""

from __future__ import annotations

import os
import re
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from neraca.agen import buat_agen
from neraca.agen.groq import MODEL_BAWAAN
from neraca.agen.inti import muat_env
from neraca.alat import RASIO, Alat, GalatAlat

STATIC_DIR = Path(__file__).resolve().parent / "static"
AKAR_REPO = Path(__file__).resolve().parents[3]
DB_BAWAAN = AKAR_REPO / "data" / "processed" / "neraca.db"
RINGKASAN_EVAL = AKAR_REPO / "eval" / "hasil" / "ringkasan.md"

MODEL_GROQ_PILIHAN = [
    MODEL_BAWAAN,
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
]
_MODEL_GROQ_IZIN = frozenset(MODEL_GROQ_PILIHAN)

_SENSITIF = re.compile(r"(?:org_|gsk_|AIza)[A-Za-z0-9_\-]+|Bearer\s+\S+", re.IGNORECASE)
_HOST_BAWAAN = ("127.0.0.1", "localhost", "[::1]", "testserver")
_CSP_APP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com; "
    "img-src 'self' data:; "
    "connect-src 'self'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "frame-ancestors 'none'"
)


def sanitasi_galat(pesan: str) -> str:
    """Hilangkan ID organisasi atau potongan API key dari pesan galat sebelum dikirim ke klien."""
    return _SENSITIF.sub("[disembunyikan]", str(pesan))


@contextmanager
def _buka_alat(db: Path) -> Iterator[Alat]:
    if not db.exists():
        raise HTTPException(
            status_code=503,
            detail=f"Database {db.name} belum tersedia. Jalankan neraca-db terlebih dahulu.",
        )
    uri = f"file:{db.resolve().as_posix()}?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    con.row_factory = sqlite3.Row
    alat = Alat(con)
    try:
        yield alat
    finally:
        con.close()


class PermintaanTanya(BaseModel):
    pertanyaan: str = Field(..., min_length=2, max_length=600)
    model: str | None = Field(default=None, max_length=120)
    api_key: str | None = Field(default=None, max_length=200)


def buat_app(
    db: Path | str = DB_BAWAAN,
    ringkasan_path: Path = RINGKASAN_EVAL,
    allowed_hosts: list[str] | None = None,
) -> FastAPI:
    """Bangun instance FastAPI untuk Neraca QA."""
    db_path = Path(db)
    muat_env(AKAR_REPO / ".env")

    app = FastAPI(
        title="Neraca QA API",
        description=(
            "Tanya-jawab dan kalkulator laporan keuangan emiten BEI dengan perhitungan "
            "terverifikasi (Decimal) dan sitasi halaman PDF / XBRL."
        ),
        version="0.2.0",
    )

    if allowed_hosts is None:
        ekstra = [h.strip() for h in os.environ.get("NERACA_ALLOWED_HOSTS", "").split(",") if h.strip()]
        hosts = [*_HOST_BAWAAN, *ekstra]
        if os.environ.get("VERCEL"):
            hosts.append("*.vercel.app")
            for env_host in ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"):
                val = os.environ.get(env_host, "").strip()
                if val:
                    hosts.append(val)
    else:
        hosts = list(allowed_hosts)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)

    @app.middleware("http")
    async def tambah_header_keamanan(request: Request, call_next):
        resp = await call_next(request)
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Referrer-Policy", "no-referrer")
        path = request.url.path
        if path.startswith("/api/"):
            resp.headers.setdefault("Cache-Control", "no-store")
        if path.startswith(("/docs", "/redoc")):
            resp.headers.setdefault("Content-Security-Policy", "frame-ancestors 'none'")
        else:
            resp.headers.setdefault("Content-Security-Policy", _CSP_APP)
        return resp

    semafor_tanya = threading.BoundedSemaphore(4)

    if STATIC_DIR.exists():
        app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    @app.get("/", include_in_schema=False)
    def halaman_utama() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html")

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        return {"status": "ok", "db_tersedia": db_path.exists()}

    @app.get("/api/meta")
    def meta() -> dict[str, Any]:
        with _buka_alat(db_path) as alat:
            emiten = alat.daftar_emiten()["emiten"]
            pos_info = alat.daftar_pos()
        ringkasan_teks = ringkasan_path.read_text(encoding="utf-8") if ringkasan_path.exists() else ""
        return {
            "emiten": emiten,
            "pos": pos_info["pos"],
            "catatan_pos": pos_info["catatan"],
            "rasio": [
                {"kode": k, "nama": r.nama, "definisi": r.definisi, "persen": r.persen}
                for k, r in RASIO.items()
            ],
            "groq": {
                "model_bawaan": MODEL_BAWAAN,
                "model_pilihan": MODEL_GROQ_PILIHAN,
                "key_terkonfigurasi": bool(os.environ.get("GROQ_API_KEY")),
            },
            "ringkasan_eval": ringkasan_teks,
        }

    @app.get("/api/angka")
    def ambil_angka(
        emiten: str = Query(..., description="Kode saham 4 huruf, mis. BBCA"),
        pos: str = Query(..., description="Kode pos standar, mis. laba_bersih_induk"),
        tahun: int = Query(..., description="Tahun buku, mis. 2024"),
        tahun_laporan: int | None = Query(default=None, description="Opsional: tahun laporan sumber"),
    ) -> dict[str, Any]:
        try:
            with _buka_alat(db_path) as alat:
                return alat.ambil_angka(emiten, pos, tahun, tahun_laporan)
        except GalatAlat as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/pertumbuhan")
    def pertumbuhan(
        emiten: str = Query(...),
        pos: str = Query(...),
        tahun_awal: int = Query(...),
        tahun_akhir: int = Query(...),
        tahun_laporan: int | None = Query(default=None),
    ) -> dict[str, Any]:
        try:
            with _buka_alat(db_path) as alat:
                return alat.pertumbuhan(emiten, pos, tahun_awal, tahun_akhir, tahun_laporan)
        except GalatAlat as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/rasio")
    def rasio(
        emiten: str = Query(...),
        nama: str = Query(..., description="margin_kotor, margin_usaha, margin_bersih, roe, roa, der"),
        tahun: int = Query(...),
        tahun_laporan: int | None = Query(default=None),
    ) -> dict[str, Any]:
        try:
            with _buka_alat(db_path) as alat:
                return alat.rasio(emiten, nama, tahun, tahun_laporan)
        except GalatAlat as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/bandingkan")
    def bandingkan(
        emiten: str = Query(..., max_length=200, description="Daftar kode saham dipisah koma, mis. BBCA,BBRI,BMRI,BRIS"),
        ukuran: str = Query(..., max_length=64, description="Kode pos standar atau nama rasio"),
        tahun: int = Query(...),
        tahun_laporan: int | None = Query(default=None),
    ) -> dict[str, Any]:
        kode = list(dict.fromkeys(e.strip().upper() for e in emiten.split(",") if e.strip()))
        try:
            with _buka_alat(db_path) as alat:
                return alat.bandingkan(kode, ukuran, tahun, tahun_laporan)
        except GalatAlat as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/cari")
    def cari_baris(
        emiten: str = Query(..., max_length=16),
        kata: str = Query(..., min_length=1, max_length=120),
        tahun: int | None = Query(default=None),
        tahun_laporan: int | None = Query(default=None),
        batas: int = Query(default=25, ge=1, le=100),
    ) -> dict[str, Any]:
        try:
            with _buka_alat(db_path) as alat:
                return alat.cari_baris(emiten, kata, tahun=tahun, tahun_laporan=tahun_laporan, batas=batas)
        except GalatAlat as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/tanya")
    def tanya_agen(req: PermintaanTanya) -> dict[str, Any]:
        if not db_path.exists():
            raise HTTPException(status_code=503, detail="Database neraca.db belum tersedia.")
        model = (req.model or "").strip() or MODEL_BAWAAN
        if model not in _MODEL_GROQ_IZIN:
            raise HTTPException(
                status_code=400,
                detail=f"Model tidak didukung. Pilih salah satu: {', '.join(MODEL_GROQ_PILIHAN)}.",
            )
        if not semafor_tanya.acquire(blocking=False):
            raise HTTPException(
                status_code=429,
                detail="Terlalu banyak permintaan agen bersamaan. Silakan coba lagi sebentar.",
            )
        mulai = time.perf_counter()
        try:
            try:
                agen = buat_agen(
                    model=model,
                    db=db_path,
                    percobaan=2,
                    batas_waktu=25.0,
                    penyedia="groq",
                    api_key=(req.api_key or "").strip() or None,
                    read_only=True,
                )
                try:
                    hasil = agen.tanya(req.pertanyaan.strip())
                finally:
                    agen.alat.con.close()
            except RuntimeError as exc:
                raise HTTPException(status_code=400, detail=sanitasi_galat(str(exc))) from exc
            except Exception as exc:
                raise HTTPException(
                    status_code=502,
                    detail="Gagal menghubungi layanan Groq API. Silakan coba lagi beberapa saat lagi.",
                ) from exc
        finally:
            semafor_tanya.release()

        return {
            "teks": hasil.teks,
            "jawaban": hasil.jawaban,
            "jejak": hasil.jejak,
            "langkah": hasil.langkah,
            "token_masuk": hasil.token_masuk,
            "token_keluar": hasil.token_keluar,
            "model": model,
            "durasi_detik": round(time.perf_counter() - mulai, 2),
        }

    return app
