"""HTTP contract of the ranking service with a stub recommender (skipped when FastAPI is not installed)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    from fastapi.testclient import TestClient
    from app.main import create_app
    from app.errors import ModelLoadError
    HAVE = True
except Exception:                       # noqa: BLE001
    HAVE = False


class Stub:
    reasons = staticmethod(lambda r: ["good overall fit for now"])
    def score(self, df):
        import numpy as np
        return dict(final=np.arange(len(df), dtype=float)[::-1], ranker=np.zeros(len(df)), p_accept=None, p_complete_7d=None)


BODY = {"now": "2026-12-04T10:00", "tasks": [{"id": "a", "category_id": 1, "priority": 3, "remaining_minutes": 60, "created_at": "2026-12-01T09:00"}], "fixed": []}


@unittest.skipUnless(HAVE, "fastapi not installed")
class Api(unittest.TestCase):
    def test_rank_ok(self):
        with TestClient(create_app(loader=lambda d: Stub())) as c:
            self.assertEqual(c.get("/health").status_code, 200)
            r = c.post("/v2/rank", json=BODY); self.assertEqual(r.status_code, 200); self.assertEqual(r.json()["scores"][0]["id"], "a")

    def test_validation_error_is_422_with_fields(self):
        with TestClient(create_app(loader=lambda d: Stub())) as c:
            r = c.post("/v2/rank", json={**BODY, "tasks": [{"id": "a", "category_id": 99, "priority": 3, "remaining_minutes": 60}]})
            self.assertEqual(r.status_code, 422); self.assertEqual(r.json()["error"], "validation_error")

    def test_models_missing_gives_503_not_a_crash(self):
        def bad(d): raise ModelLoadError("model_load_failed", "version mismatch")
        with TestClient(create_app(loader=bad)) as c:
            self.assertEqual(c.get("/health").status_code, 503)
            r = c.post("/v2/rank", json=BODY); self.assertEqual(r.status_code, 503); self.assertEqual(r.json()["error"], "service_unavailable")


if __name__ == "__main__":
    unittest.main()
