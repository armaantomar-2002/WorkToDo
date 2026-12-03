
"""WorkToDo recommendation engine v1.0.

Uses the SAME shared core (wt_core) as the dataset generator: eligibility, explicit snooze_until handling, availability known_from, calendar created-time and every
feature formula exist once. The engine rebuilds a user's world from the exported tables and, for a query time t, reads only facts with timestamp <= t.
Models are loaded from the packaged artifacts; a model that failed its baseline is NOT used (see model_metadata.json -> adoption)."""
import os, json, math
import numpy as np
import pandas as pd
import joblib
import wt_core as core
import wt_io
import wt_train as TR

ENGINE_VERSION = "worktodo-reco-1.0"


class WorkToDoRecommender:
    def __init__(self, models_dir, protocol="user_disjoint", start_date="2026-01-05"):
        wt_io.set_start(start_date); self.protocol = protocol; d = os.path.join(models_dir, protocol); self.dir = d
        with open(os.path.join(d, "results_%s.json" % protocol)) as fh: self.res = json.load(fh)
        self.arts = {}
        for k in ("ranker", "acceptance", "completion", "feasibility", "interruption", "duration"):
            p = os.path.join(d, "model_%s.joblib" % k)
            if os.path.exists(p): self.arts[k] = joblib.load(p)
        self.combiner = self.res["objectives"]["combiner"]; self.use_combiner = bool(self.combiner.get("enabled"))
        self.feasibility_adopted = bool(self.res["objectives"]["feasibility"].get("adopted"))

    # ---------------- world ----------------
    @staticmethod
    def world(tables, uid):
        """tables: dict of IMPORTED (minute-based) DataFrames. Use wt_io.import_frame on the exported CSVs."""
        return wt_io.world_from_tables(uid, tables)

    # ---------------- candidates ----------------
    def candidate_table(self, W, t):
        ctx = core.session_context(W, t); elig, excl, counts = core.eligible_tasks(W, t, ctx["fl"]); rows = []
        for T in elig:
            f = core.candidate_features(W, T, ctx); f.update({k: ctx[k] for k in core.SESSION_FEATURE_NAMES}); f["task_id"] = T["task_id"]; rows.append(f)
        return (pd.DataFrame(rows) if rows else pd.DataFrame(columns=core.CAND_FEATURE_NAMES + core.SESSION_FEATURE_NAMES + ["task_id"])), excl, counts, ctx

    def score(self, df):
        s = TR.predict_rank_score(self.arts["ranker"], df); out = dict(ranker=s)
        out["p_accept"] = TR.predict_binary(self.arts["acceptance"], df) if "acceptance" in self.arts else None
        out["p_complete_7d"] = TR.predict_binary(self.arts["completion"], df) if "completion" in self.arts else None
        if self.feasibility_adopted and "feasibility" in self.arts: out["p_feasible"] = np.where(df.has_deadline.values == 1, TR.predict_binary(self.arts["feasibility"], df), np.nan)
        final = TR.zscore_by_session(np.zeros(len(df), int), s)
        if self.use_combiner:
            c = self.combiner["chosen"]; final = final + c["a_accept"] * TR.zscore_by_session(np.zeros(len(df), int), out["p_accept"]) + c["b_complete"] * TR.zscore_by_session(np.zeros(len(df), int), out["p_complete_7d"])
        out["final"] = final; return out

    @staticmethod
    def reasons(r):
        why = []
        if r.get("has_deadline") == 1 and r.get("hours_to_deadline") is not None and not pd.isna(r["hours_to_deadline"]) and r["hours_to_deadline"] <= 48: why.append("deadline within %.0f h" % r["hours_to_deadline"])
        if r.get("priority", 0) >= 4: why.append("high priority")
        if r.get("fits_in_current_slot") == 1: why.append("fits the free time you have now")
        if r.get("is_favourite_domain") == 1: why.append("one of your favourite areas")
        if r.get("matches_last_domain") == 1: why.append("same area as the work you just did")
        if r.get("n_postponements", 0) >= 2: why.append("postponed %d times" % r["n_postponements"])
        return why or ["good overall fit for now"]

    def recommend(self, W, t, k=5):
        """Top-k recommendations for the user at minute t (since the simulation start), plus every excluded open task with its reason."""
        df, excl, counts, ctx = self.candidate_table(W, int(t))
        out = dict(t=int(t), free_minutes_now=ctx["free_minutes_now"], n_open=counts["open"], n_eligible=len(df), exclusions=[dict(task_id=a, reason=b) for a, b in excl], recommendations=[])
        if ctx["free_minutes_now"] < core.POLICY["SESSION_MIN_FREE_MIN"]:
            out["note"] = "less than %d known free minutes starting now: no recommendation session" % core.POLICY["SESSION_MIN_FREE_MIN"]; return out
        if not len(df): return out
        sc = self.score(df); order = np.lexsort((df.task_id.values, -sc["final"]))[:k]
        for rank, i in enumerate(order, start=1):
            r = df.iloc[i].to_dict(); rec = dict(rank=rank, task_id=r["task_id"], score=float(sc["final"][i]), ranker_score=float(sc["ranker"][i]), reasons=self.reasons(r))
            for nm in ("p_accept", "p_complete_7d", "p_feasible"):
                if nm in sc and sc[nm] is not None and not np.isnan(sc[nm][i]): rec[nm] = float(sc[nm][i])
            out["recommendations"].append(rec)
        out["models_used"] = dict(ranker=self.arts["ranker"]["kind"], combiner_enabled=self.use_combiner, feasibility_shown=self.feasibility_adopted)
        return out

    def attempt_outlook(self, W, task_id, decision_t, start_t, planned_minutes=None):
        """Pre-start outlook for a planned attempt: interruption probability and the expected total active minutes to finish (both use pre-start information only)."""
        T = W.tasks[task_id]; rem = core.remaining_est(W, T, decision_t); planned = float(planned_minutes if planned_minutes is not None else rem)
        f = core.pre_start_features(W, T, decision_t, start_t, planned); f.update(category_id=T["category_id"], domain=T["domain"], complexity=T["complexity"], estimated_minutes=T["estimated_minutes"],
                                                                               splittable=T["splittable"], origin="recommendation"); df = pd.DataFrame([f]); out = {}
        if "interruption" in self.arts: out["p_interruption"] = float(TR.predict_binary(self.arts["interruption"], df)[0])
        if "duration" in self.arts: out["expected_total_active_minutes"] = float(TR.predict_duration(self.arts["duration"], df)[0])
        return out


def consistency_tests(models_dir, tables, sample_users, protocol="user_disjoint", per_user=6, seed=21):
    """OFFLINE vs ENGINE: for logged sessions the engine must reproduce (a) the candidate set, (b) every feature, (c) the exclusion reasons and (d) the model scores computed
    offline on the logged rows; plus an end-to-end ranking comparison (NDCG@5 of engine output vs offline ordering of the same logged candidates)."""
    rec = WorkToDoRecommender(models_dir, protocol); rng = np.random.default_rng(seed)
    sess, cand, exc = tables["recommendation_sessions"], tables["recommendation_candidates"], tables["candidate_exclusions"]; lab = tables["objective_labels"]; lab = lab[lab.objective == "task_ranking"].set_index("unit_id").label_value
    n = set_bad = excl_bad = feat_bad = score_bad = 0; ndcg_engine, ndcg_off = [], []
    for uid in sample_users:
        W = rec.world(tables, uid); su = sess[sess.user_id == uid]
        for s in su.iloc[rng.permutation(len(su))[:per_user]].itertuples(index=False):
            logged = cand[cand.session_id == s.session_id].merge(sess[["session_id"] + core.SESSION_FEATURE_NAMES], on="session_id", suffixes=("", "_s")).sort_values("task_id").reset_index(drop=True)
            df, excl, counts, ctx = rec.candidate_table(W, int(s.session_abs)); n += 1
            if sorted(df.task_id) != sorted(logged.task_id): set_bad += 1; continue
            if not len(df): continue
            le = exc[exc.session_id == s.session_id]; excl_bad += int({(a, b) for a, b in excl} != set(zip(le.task_id, le.exclusion_reason)))
            df = df.sort_values("task_id").reset_index(drop=True)
            for c in core.CAND_FEATURE_NAMES:
                a, b = df[c], logged[c]; both = a.isna() & b.isna(); eq = (a == b) | both | ((a - b).abs() < 1e-9) if a.dtype.kind in "fi" else (a == b) | both
                feat_bad += int((~eq).sum())
            for c in core.SESSION_FEATURE_NAMES: feat_bad += int((~((df[c] - logged[c]).abs() < 1e-9)).sum())
            s_eng = TR.predict_rank_score(rec.arts["ranker"], df); s_off = TR.predict_rank_score(rec.arts["ranker"], logged); score_bad += int(not np.allclose(s_eng, s_off, atol=1e-12))
            g = logged.candidate_id.map(lab).values.astype(float)
            if g.sum() > 0 and len(g) >= 2:
                k = lambda sc: float(((2 ** g[np.argsort(-sc, kind="stable")][:5] - 1) / np.log2(np.arange(2, 2 + min(5, len(g))))).sum() / ((2 ** np.sort(g)[::-1][:5] - 1) / np.log2(np.arange(2, 2 + min(5, len(g))))).sum())
                ndcg_engine.append(k(s_eng)); ndcg_off.append(k(s_off))
    return dict(sessions=n, candidate_set_mismatch=set_bad, exclusion_mismatch=excl_bad, feature_value_mismatch=feat_bad, score_mismatch_sessions=score_bad,
                end_to_end_ndcg5_engine=float(np.mean(ndcg_engine)) if ndcg_engine else None, end_to_end_ndcg5_offline=float(np.mean(ndcg_off)) if ndcg_off else None, n_end_to_end_sessions=len(ndcg_engine))
