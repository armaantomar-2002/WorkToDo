"""Adapter tests. The REAL scikit-learn models are not needed for the world / feature building (that is pure numpy/pandas on the engine's own
code), so these run anywhere. Scoring uses a stand-in with the same interface; tests/test_models_real.py runs the real models when the
exact library versions are installed."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
from app import reco_adapter as ra
import wt_core as core


class Stub:
    """Same interface as WorkToDoRecommender.score/reasons: scores by priority only (so ordering assertions are about the plumbing)."""
    @staticmethod
    def reasons(r):
        return ["high priority"] if r.get("priority", 0) >= 4 else ["good overall fit for now"]

    def score(self, df):
        s = df.priority.values.astype(float)
        z = (s - s.mean()) / (s.std() or 1.0)
        return dict(final=z, ranker=s, p_accept=None, p_complete_7d=None)


def task(i, **kw):
    d = dict(id=f"t{i}", title=f"Task {i}", category_id=1, priority=3, remaining_minutes=60, splittable=False, deadline=None, deadline_type="none",
             created_at="2026-12-01T09:00", available_from=None)
    d.update(kw)
    return d


REQ = dict(now="2026-12-04T10:00", tasks=[task(1), task(2, priority=5, deadline="2026-12-05T18:00", deadline_type="hard"), task(3, category_id=33, priority=1, remaining_minutes=120, splittable=True, min_session_minutes=30)],
           fixed=[dict(start="2026-12-04T13:00", end="2026-12-04T15:00")])


class AdapterTests(unittest.TestCase):
    def test_every_open_task_gets_one_row_with_all_model_features(self):
        W, t, _ = ra.build_world(REQ)
        df, _ctx = ra.feature_table(W, t)
        self.assertEqual(sorted(df.task_id), ["t1", "t2", "t3"])
        for c in core.CAND_FEATURE_NAMES + core.SESSION_FEATURE_NAMES:
            self.assertIn(c, df.columns, c)

    def test_complexity_is_neutral_and_importance_follows_priority(self):
        W, t, _ = ra.build_world(REQ)
        df, _ = ra.feature_table(W, t)
        self.assertTrue((df.complexity == 3).all())
        self.assertEqual(int(df[df.task_id == "t2"].importance.iloc[0]), 5)

    def test_history_and_preference_inputs_are_empty_so_the_user_is_scored_as_a_new_user(self):
        W, t, _ = ra.build_world(REQ)
        df, _ = ra.feature_table(W, t)
        self.assertTrue((df.user_hist_n_responses == 0).all() and (df.user_hist_n_attempts == 0).all())
        self.assertTrue((df.is_favourite_domain == 0).all() and df.pref_hour_gap.isna().all())
        self.assertTrue((df.n_postponements == 0).all() and (df.n_rejections == 0).all())

    def test_deadline_features_come_from_the_task_and_clock(self):
        W, t, _ = ra.build_world(REQ)
        df, _ = ra.feature_table(W, t)
        r = df[df.task_id == "t2"].iloc[0]
        self.assertEqual(int(r.has_deadline), 1); self.assertAlmostEqual(float(r.hours_to_deadline), 32.0, places=1); self.assertEqual(r.deadline_type, "hard")
        self.assertEqual(int(df[df.task_id == "t1"].has_deadline.iloc[0]), 0)

    def test_session_context_uses_the_fixed_task(self):
        W, t, _ = ra.build_world(REQ)
        df, ctx = ra.feature_table(W, t)
        self.assertEqual(ctx["free_minutes_now"], 180)          # 10:00 -> 13:00 until the fixed task starts
        self.assertEqual(int(df.session_weekday.iloc[0]), 4)    # 2026-12-04 is a Friday

    def test_non_splittable_task_needs_its_whole_length_as_one_session(self):
        W, t, _ = ra.build_world(REQ)
        df, _ = ra.feature_table(W, t)
        self.assertEqual(int(df[df.task_id == "t1"].min_session_minutes.iloc[0]), 60)
        self.assertEqual(int(df[df.task_id == "t3"].min_session_minutes.iloc[0]), 30)

    def test_future_start_date_does_not_break_features(self):
        r = dict(REQ, tasks=[task(1, available_from="2026-12-10T00:00")])
        W, t, _ = ra.build_world(r)
        df, _ = ra.feature_table(W, t)
        self.assertGreaterEqual(float(df.hours_since_available.iloc[0]), 0)

    def test_rank_orders_by_score_and_returns_reasons(self):
        out = ra.rank(Stub(), REQ)
        self.assertEqual([s["id"] for s in out["scores"]][0], "t2")
        self.assertEqual([s["rank"] for s in out["scores"]], [1, 2, 3])
        self.assertTrue(all(s["reason"] for s in out["scores"]))

    def test_same_input_same_output(self):
        self.assertEqual(ra.rank(Stub(), REQ), ra.rank(Stub(), REQ))

    def test_scheduler_inputs_are_not_in_the_model_features(self):
        """Fixed tasks only shape free time; no field of the request can inject a boost."""
        W, t, _ = ra.build_world(REQ)
        df, _ = ra.feature_table(W, t)
        self.assertFalse(any("boost" in c or "routine" in c or "fixed" in c for c in df.columns))

    def test_empty_request(self):
        self.assertEqual(ra.rank(Stub(), dict(REQ, tasks=[]))["scores"], [])

    def test_categories_cover_38_ids_and_12_domains(self):
        self.assertEqual(len(ra.CATEGORIES), 38); self.assertEqual(len({c["domain"] for c in ra.CATEGORIES.values()}), 12)


if __name__ == "__main__":
    unittest.main()
