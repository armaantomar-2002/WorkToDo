"""Loads the REAL packaged models. Skipped automatically when the installed scikit-learn/pandas do not match the versions the models were
trained with (see requirements.txt) - on Render and on a correct local venv it runs."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
ROOT = Path(__file__).resolve().parents[1]
META = json.loads((ROOT / "models" / "model_metadata.json").read_text())["libraries"]

try:
    import sklearn, pandas
    MATCH = sklearn.__version__ == META["sklearn"] and pandas.__version__ == META["pandas"]
except Exception:                       # noqa: BLE001
    MATCH = False


@unittest.skipUnless(MATCH, f"needs scikit-learn=={META['sklearn']} and pandas=={META['pandas']}")
class RealModels(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from app.main import load_recommender
        cls.rec = load_recommender()

    def test_all_six_models_loaded(self):
        for k in ("ranker", "acceptance", "completion", "feasibility", "interruption", "duration"):
            self.assertIn(k, self.rec.arts)

    def test_scores_are_finite_and_deterministic(self):
        from app import reco_adapter as ra
        req = dict(now="2026-12-04T10:00", tasks=[dict(id="a", category_id=1, priority=4, remaining_minutes=90, splittable=True, min_session_minutes=30, deadline="2026-12-06T10:00", deadline_type="hard", created_at="2026-12-01T09:00"),
                                                  dict(id="b", category_id=32, priority=1, remaining_minutes=120, created_at="2026-12-01T09:00")], fixed=[])
        a, b = ra.rank(self.rec, req), ra.rank(self.rec, req)
        self.assertEqual(a, b)
        import math
        self.assertTrue(all(math.isfinite(s["score"]) for s in a["scores"]))


if __name__ == "__main__":
    unittest.main()
