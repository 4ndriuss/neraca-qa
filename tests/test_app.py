"""Tes REST API dan antarmuka web FastAPI Neraca QA (tanpa jaringan/API eksternal)."""

import sys
import unittest
from pathlib import Path

AKAR = Path(__file__).resolve().parents[1]
DB = AKAR / "data" / "processed" / "neraca.db"

sys.path.insert(0, str(AKAR / "src"))


class TesWebFastAPI(unittest.TestCase):
    def setUp(self):
        try:
            from fastapi.testclient import TestClient  # noqa: F401
        except ImportError:
            self.skipTest("fastapi/httpx belum terpasang")
        if not DB.exists():
            self.skipTest("data/processed/neraca.db belum dibuat")
        from fastapi.testclient import TestClient
        from neraca.web.app import buat_app

        self.client = TestClient(buat_app(db=DB))

    def test_halaman_utama_dan_aset_statis(self):
        r = self.client.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("Neraca QA", r.text)
        self.assertIn('role="tablist"', r.text)
        self.assertIn('hidden="until-found"', r.text)

        css = self.client.get("/static/styles.css")
        self.assertEqual(css.status_code, 200)
        self.assertIn("--brand: #0f766e", css.text)

        js = self.client.get("/static/app.js")
        self.assertEqual(js.status_code, 200)
        self.assertIn("beforematch", js.text)

    def test_health_dan_meta(self):
        h = self.client.get("/api/health").json()
        self.assertEqual(h, {"status": "ok", "db_tersedia": True})

        m = self.client.get("/api/meta").json()
        self.assertEqual(len(m["emiten"]), 12)
        self.assertEqual(len(m["pos"]), 36)
        self.assertGreaterEqual(len(m["rasio"]), 6)
        self.assertNotIn("api_key", m["groq"])

    def test_endpoint_kalkulator_dan_pengaman(self):
        angka = self.client.get("/api/angka", params={"emiten": "BBCA", "pos": "laba_bersih_induk", "tahun": 2024})
        self.assertEqual(angka.status_code, 200)
        self.assertTrue(angka.json()["tersedia"])
        self.assertEqual(angka.json()["nilai"], "54836305000000")

        tumbuh = self.client.get(
            "/api/pertumbuhan",
            params={"emiten": "BBCA", "pos": "laba_bersih_induk", "tahun_awal": 2023, "tahun_akhir": 2024},
        )
        self.assertEqual(tumbuh.status_code, 200)
        self.assertEqual(tumbuh.json()["persen"], "12.74")

        rasio = self.client.get("/api/rasio", params={"emiten": "BBRI", "nama": "roe", "tahun": 2024})
        self.assertEqual(rasio.status_code, 200)
        self.assertEqual(rasio.json()["nilai"], "18.97")

        # Perbandingan 4 bank berhasil
        band = self.client.get(
            "/api/bandingkan",
            params={"emiten": "BBCA,BBRI,BMRI,BRIS", "ukuran": "laba_bersih_induk", "tahun": 2024},
        )
        self.assertEqual(band.status_code, 200)
        self.assertEqual(band.json()["peringkat"][0]["emiten"], "BBRI")

        # Pengaman lintas mata uang USD vs IDR
        lintas = self.client.get(
            "/api/bandingkan",
            params={"emiten": "ADRO,PTBA", "ukuran": "laba_bersih_induk", "tahun": 2024},
        )
        self.assertEqual(lintas.status_code, 200)
        self.assertFalse(lintas.json()["tersedia"])

        # Pencarian baris PDF
        cari = self.client.get("/api/cari", params={"emiten": "BBCA", "kata": "kas", "tahun": 2024})
        self.assertEqual(cari.status_code, 200)
        self.assertGreater(cari.json()["jumlah"], 0)

        # Argumen tidak valid -> HTTP 400
        bad = self.client.get("/api/angka", params={"emiten": "XXXX", "pos": "total_aset", "tahun": 2024})
        self.assertEqual(bad.status_code, 400)

    def test_sanitasi_galat(self):
        from neraca.web.app import sanitasi_galat

        bersih = sanitasi_galat(
            "Rate limit in org_01_abc999 using gsk_secret_123-456, Bearer tok_xyz, and AIzaSyTestKey1234567890"
        )
        self.assertNotIn("org_01_abc999", bersih)
        self.assertNotIn("gsk_secret_123-456", bersih)
        self.assertNotIn("tok_xyz", bersih)
        self.assertNotIn("AIzaSyTestKey1234567890", bersih)

    def test_pengaman_keamanan_web(self):
        # Header keamanan & CSP terpasang pada halaman utama dan API
        r = self.client.get("/")
        self.assertEqual(r.headers.get("x-frame-options"), "DENY")
        self.assertEqual(r.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(r.headers.get("referrer-policy"), "no-referrer")
        self.assertIn("frame-ancestors 'none'", r.headers.get("content-security-policy", ""))

        h = self.client.get("/api/health")
        self.assertEqual(h.headers.get("cache-control"), "no-store")

        # TrustedHost menolak Host tidak dikenal (mitigasi DNS rebinding lokal)
        bad_host = self.client.get("/api/health", headers={"Host": "evil-rebinding.example:8000"})
        self.assertEqual(bad_host.status_code, 400)

        # Model Groq di luar daftar izin ditolak
        bad_model = self.client.post("/api/tanya", json={"pertanyaan": "Laba BBCA 2024?", "model": "model-liar"})
        self.assertEqual(bad_model.status_code, 400)

        # Duplikasi emiten pada /api/bandingkan dideduplikasi (tidak memicu fan-out)
        dup = self.client.get(
            "/api/bandingkan",
            params={"emiten": ",".join(["BBCA"] * 10), "ukuran": "roe", "tahun": 2024},
        )
        self.assertEqual(dup.status_code, 400)

        # Koneksi database pada jalur read-only menolak operasi tulis
        from neraca.db import koneksi
        import sqlite3

        con = koneksi(DB, read_only=True)
        try:
            with self.assertRaises(sqlite3.OperationalError):
                con.execute("CREATE TABLE uji_tulis (id INTEGER)")
        finally:
            con.close()


if __name__ == "__main__":
    unittest.main()
