
# ==== SECTION: Training - preprocessing (fitted on train only), splits, metrics, bootstrap ====
import os, json, math, time, hashlib, warnings, subprocess, sys, pickle
import numpy as np
import pandas as pd
import joblib
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import roc_auc_score, average_precision_score, brier_score_loss, log_loss, mean_absolute_error, mean_squared_error, r2_score, balanced_accuracy_score
import wt_core as core, wt_spec

SEED_MODEL = 20260105
NA_FLAG_COLS = ["pref_hour_gap", "hours_to_deadline", "slack_ratio", "free_minutes_before_deadline", "workload_due_before_minutes", "hours_since_last_response"]
CAT_FEATS = ["category_id", "domain", "deadline_type"]
NUM_FEATS = [f for f in core.CAND_FEATURE_NAMES if f not in CAT_FEATS] + core.SESSION_FEATURE_NAMES
CAND_ALL = core.CAND_FEATURE_NAMES + core.SESSION_FEATURE_NAMES


class Prep:
    """Deterministic preprocessing. Every statistic (medians, category levels, scaling) is learned from the TRAIN split only; unseen categories map to all-zeros."""
    def __init__(self, num_cols, cat_cols, flag_cols=(), scale=False):
        self.num_cols, self.cat_cols, self.flag_cols, self.scale = list(num_cols), list(cat_cols), list(flag_cols), scale; self.fitted = False

    def fit(self, df):
        self.median = {c: float(df[c].median()) if df[c].notna().any() else 0.0 for c in self.num_cols}
        self.levels = {c: sorted(df[c].dropna().astype(str).unique().tolist()) for c in self.cat_cols}
        X = self._num(df); self.mean = X.mean(0); self.std = np.where(X.std(0) < 1e-9, 1.0, X.std(0)); self.fit_rows = int(len(df)); self.fitted = True
        self.columns = self._names(); return self

    def _num(self, df):
        X = np.column_stack([df[c].astype(float).fillna(self.median[c]).values for c in self.num_cols]) if self.num_cols else np.zeros((len(df), 0))
        F = np.column_stack([df[c].isna().astype(float).values for c in self.flag_cols]) if self.flag_cols else np.zeros((len(df), 0))
        return np.column_stack([X, F])

    def _names(self):
        return self.num_cols + ["%s__missing" % c for c in self.flag_cols] + ["%s=%s" % (c, l) for c in self.cat_cols for l in self.levels[c]]

    def transform(self, df):
        assert self.fitted
        X = self._num(df)
        if self.scale: X = (X - self.mean) / self.std
        blocks = [X]
        for c in self.cat_cols:
            v = df[c].astype(str).values; blocks.append(np.column_stack([(v == l).astype(float) for l in self.levels[c]]) if self.levels[c] else np.zeros((len(df), 0)))
        return np.column_stack(blocks).astype(np.float64)


# ---------- splits ----------
def user_split(users_df, seed=SEED_MODEL):
    """User-disjoint 70/15/15 split, stratified by occupation group (deterministic)."""
    rng = np.random.default_rng(seed); out = {}
    for cat, g in users_df.groupby("user_category"):
        ids = sorted(g.user_id); perm = rng.permutation(len(ids)); n = len(ids); a, b = int(round(0.70 * n)), int(round(0.85 * n))
        for j, p in enumerate(perm): out[ids[p]] = "train" if j < a else ("val" if j < b else "test")
    return out


def make_splits(df, time_col, mature_col, user_col, umap, cuts=None):
    """Returns {'temporal': {...}, 'user_disjoint': {...}} of boolean masks. Temporal: all users, chronological 60/20/20 on prediction time; TRAIN rows whose label matures after
    the cut are purged (no label peeks into the evaluation period). The temporal protocol is NOT evidence of generalisation to unseen users."""
    t = df[time_col].values
    c1, c2 = cuts if cuts else (np.quantile(t, 0.6), np.quantile(t, 0.8)); m = df[mature_col].values
    temporal = dict(train=(t < c1) & (m <= c1), val=(t >= c1) & (t < c2) & (m <= c2), test=(t >= c2))
    sp = df[user_col].map(umap).values; ud = {k: (sp == k) for k in ("train", "val", "test")}
    return dict(temporal=temporal, user_disjoint=ud), (float(c1), float(c2))


def split_report(df, masks, user_col, label_col):
    rep = {}
    for proto, m in masks.items():
        rep[proto] = {k: dict(rows=int(v.sum()), users=int(df.loc[v, user_col].nunique()), positives=float(df.loc[v, label_col].mean()) if v.sum() else None) for k, v in m.items()}
    ud = {k: set(df.loc[v, user_col]) for k, v in masks["user_disjoint"].items()}
    rep["user_disjoint_overlap"] = {"train&val": len(ud["train"] & ud["val"]), "train&test": len(ud["train"] & ud["test"]), "val&test": len(ud["val"] & ud["test"])}
    tm = masks["temporal"]; rep["temporal_masks_disjoint"] = bool(not (tm["train"] & tm["val"]).any() and not (tm["train"] & tm["test"]).any() and not (tm["val"] & tm["test"]).any())
    return rep


# ---------- metrics ----------
def ece(y, p, bins=10):
    y, p = np.asarray(y, float), np.asarray(p, float); e = 0.0; edges = np.linspace(0, 1, bins + 1)
    for i in range(bins):
        m = (p >= edges[i]) & ((p < edges[i + 1]) if i < bins - 1 else (p <= edges[i + 1]))
        if m.any(): e += m.mean() * abs(y[m].mean() - p[m].mean())
    return float(e)


def binary_metrics(y, p):
    y = np.asarray(y).astype(int); p = np.clip(np.asarray(p, float), 1e-6, 1 - 1e-6)
    if len(np.unique(y)) < 2: return dict(n=int(len(y)), auc=None, pr_auc=None, brier=float(brier_score_loss(y, p)), ece=ece(y, p), base_rate=float(y.mean()))
    return dict(n=int(len(y)), base_rate=float(y.mean()), auc=float(roc_auc_score(y, p)), pr_auc=float(average_precision_score(y, p)), brier=float(brier_score_loss(y, p)),
                brier_dummy=float(brier_score_loss(y, np.full(len(y), y.mean()))), logloss=float(log_loss(y, p)), ece=ece(y, p))


def rank_metrics(sess, grade, score, k_list=(5, 10), rel_thr=2, seed=3):
    """Per-session NDCG@k / Recall@5 / MRR. `sess` must be grouped contiguously. Ties are broken by a fixed random key (never by input order).
    Only sessions with >=2 candidates and at least one candidate with grade>0 are evaluable (NDCG undefined otherwise); counts are reported."""
    rng = np.random.default_rng(seed); key = rng.random(len(score)); out = []
    sess = np.asarray(sess); grade = np.asarray(grade, float); score = np.asarray(score, float)
    bounds = np.flatnonzero(np.r_[True, sess[1:] != sess[:-1], True]); disc = 1.0 / np.log2(np.arange(2, 60))
    for a, b in zip(bounds[:-1], bounds[1:]):
        if b - a < 2: out.append(None); continue
        g = grade[a:b]; s = score[a:b]
        if g.sum() <= 0: out.append(None); continue
        order = np.lexsort((key[a:b], -s)); gs = g[order]; ideal = np.sort(g)[::-1]; row = dict(sess=sess[a])
        for k in k_list:
            kk = min(k, b - a); row["ndcg%d" % k] = float(((2 ** gs[:kk] - 1) * disc[:kk]).sum() / ((2 ** ideal[:kk] - 1) * disc[:kk]).sum())
        rel = g >= rel_thr; row["recall5"] = float(rel[order][:5].sum() / rel.sum()) if rel.sum() else np.nan
        hit = np.flatnonzero(rel[order]); row["mrr"] = float(1.0 / (hit[0] + 1)) if len(hit) else 0.0; row["n_cand"] = b - a; out.append(row)
    return pd.DataFrame([r for r in out if r is not None])


def boot_weights(user_ids, n_boot, seed=5):
    """User-cluster bootstrap weights: counts[b, u] = how often user u is drawn in resample b (multinomial). Returns (codes per row, counts matrix)."""
    codes, uniq = pd.factorize(pd.Series(np.asarray(user_ids))); rng = np.random.default_rng(seed); n = len(uniq)
    return codes, rng.multinomial(n, np.full(n, 1.0 / n), size=n_boot)


def boot_mean(user_ids, values, n_boot=300, seed=5):
    """Point estimate and 95% percentile CI of the mean of `values` under a user-cluster bootstrap (weights per user, vectorised)."""
    v = np.asarray(values, float); codes, W = boot_weights(user_ids, n_boot, seed); nu = W.shape[1]
    s = np.bincount(codes, weights=v, minlength=nu); c = np.bincount(codes, minlength=nu).astype(float); stat = (W @ s) / np.maximum(W @ c, 1)
    return float(v.mean()), float(np.percentile(stat, 2.5)), float(np.percentile(stat, 97.5))


def auc_diff_ci(df, y, p_model, p_base, n_boot=150, seed=5):
    """AUC(model) - AUC(baseline) with a user-cluster bootstrap CI (row weights = user multiplicity)."""
    y = np.asarray(y); a = np.asarray(p_model, float); b = np.asarray(p_base, float); codes, W = boot_weights(df["user_id"].values, n_boot, seed); vals = []
    for r in range(W.shape[0]):
        w = W[r][codes]
        if (w * y).sum() <= 0 or (w * (1 - y)).sum() <= 0: continue
        vals.append(roc_auc_score(y, a, sample_weight=w) - roc_auc_score(y, b, sample_weight=w))
    return float(roc_auc_score(y, a) - roc_auc_score(y, b)), float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))


def det_model(kind, seed=SEED_MODEL, **kw):
    if kind == "hgb_clf": return HistGradientBoostingClassifier(random_state=seed, early_stopping=False, **kw)
    if kind == "hgb_reg": return HistGradientBoostingRegressor(random_state=seed, early_stopping=False, **kw)
    if kind == "logit": return LogisticRegression(max_iter=300, C=kw.get("C", 1.0), solver="lbfgs", random_state=seed)
    if kind == "rf": return RandomForestClassifier(n_estimators=kw.get("n_estimators", 150), min_samples_leaf=kw.get("min_samples_leaf", 20), n_jobs=1, random_state=seed)   # n_jobs=1: deterministic
    raise ValueError(kind)


CLF_CANDIDATES = [("logit", dict(C=1.0), True), ("hgb_clf", dict(max_iter=150, learning_rate=0.08, max_leaf_nodes=15, min_samples_leaf=40, l2_regularization=1.0), False),
                  ("hgb_clf", dict(max_iter=250, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=60, l2_regularization=2.0), False)]

# ==== SECTION: Training - assembling model tables from the FROZEN dataset ====
def assemble(T):
    """One model table per objective, built only from frozen tables (never from hidden truth)."""
    S = T["recommendation_sessions"][["session_id", "session_abs"] + core.SESSION_FEATURE_NAMES]
    C = T["recommendation_candidates"].merge(S, on="session_id", how="left", suffixes=("", "_s"))
    for c in core.SESSION_FEATURE_NAMES:
        if c + "_s" in C.columns: C = C.drop(columns=[c + "_s"])
    L = T["objective_labels"]; lab = lambda o: L[L.objective == o].set_index("feature_key" if o in ("duration_prediction", "duration_censored_aux") else "unit_id")
    C = C.sort_values(["session_id", "candidate_id"]).reset_index(drop=True)
    R = lab("task_ranking"); C["grade"] = C.candidate_id.map(R.label_value)
    out = dict(cand=C)
    A = lab("acceptance_prediction"); ca = C[C.candidate_id.isin(A.index)].copy(); ca["y"] = ca.candidate_id.map(A.label_value).astype(int); ca["matured_abs"] = ca.candidate_id.map(A.matured_abs); out["acc"] = ca
    K = lab("task_completion"); ck = C[C.candidate_id.isin(K.index)].copy(); ck["y"] = ck.candidate_id.map(K.label_value).astype(int); ck["matured_abs"] = ck.candidate_id.map(K.matured_abs); out["comp"] = ck
    Fz = lab("deadline_feasibility"); cf = C[C.candidate_id.isin(Fz.index)].copy(); cf["y"] = cf.candidate_id.map(Fz.label_value).astype(int); cf["matured_abs"] = cf.candidate_id.map(Fz.matured_abs); out["feas"] = cf
    X = T["task_execution_history"]; D = lab("duration_prediction"); xd = X[X.execution_id.isin(D.index)].copy(); xd["y"] = xd.execution_id.map(D.label_value); xd["matured_abs"] = xd.execution_id.map(D.matured_abs)
    xd["pred_abs"] = xd.outcome_actual_start_abs; out["dur"] = xd
    DC = lab("duration_censored_aux"); xc = X[X.execution_id.isin(DC.index)].copy(); xc["lower_bound"] = xc.execution_id.map(DC.label_value); out["dur_cens"] = xc
    I = lab("interruption_risk"); xi = X[X.execution_id.isin(I.index)].copy(); xi["y"] = xi.execution_id.map(I.label_value).astype(int); xi["matured_abs"] = xi.execution_id.map(I.matured_abs)
    xi["pred_abs"] = xi.outcome_actual_start_abs; out["intr"] = xi
    out["snap"] = T["user_preference_snapshots"].copy()
    P = T["preference_pairs"].copy(); cf_ = C.set_index("candidate_id")
    num = [c for c in NUM_FEATS if c in C.columns and c not in ("session_hour",)]
    A_ = cf_.loc[P.candidate_a_id, num].reset_index(drop=True); B_ = cf_.loc[P.candidate_b_id, num].reset_index(drop=True)
    for c in num: P["d_" + c] = A_[c].values - B_[c].values
    for c in ("is_favourite_domain", "matches_last_domain", "fits_in_current_slot"): P["d_" + c] = A_[c].values - B_[c].values
    P["same_domain"] = (cf_.loc[P.candidate_a_id, "domain"].values == cf_.loc[P.candidate_b_id, "domain"].values).astype(int)
    P["d_rank"] = (P.rank_b - P.rank_a).astype(float); P["y"] = P.target_a_chosen.astype(int); P["matured_abs"] = P.prediction_abs + 1; out["pairs"] = P
    return out


def group_cols(df):
    g = pd.DataFrame(index=df.index)
    if "user_hist_n_responses" in df: g["cold_start"] = np.where(df.user_hist_n_responses < 5, "cold(<5 responses)", "warm(>=5)")
    if "has_deadline" in df: g["deadline"] = np.where(df.has_deadline == 1, "has_deadline", "no_deadline")
    if "free_minutes_now" in df: g["free_now"] = pd.cut(df.free_minutes_now, [0, 45, 90, 180, 1e9], labels=["20-45", "46-90", "91-180", ">180"]).astype(str)
    if "user_category" in df: g["occupation"] = df.user_category.values
    return g


def group_binary(df, y, p, groups, min_n=300):
    out = {}
    for gname in groups.columns:
        for lv, idx in groups.groupby(gname).groups.items():
            ii = df.index.get_indexer(idx)
            if len(ii) >= min_n and len(np.unique(np.asarray(y)[ii])) == 2: out["%s=%s" % (gname, lv)] = binary_metrics(np.asarray(y)[ii], np.asarray(p)[ii])
    return out

# ==== SECTION: Training - binary objectives (acceptance, completion, feasibility, interruption) ====
def fit_binary(name, df, masks, feats_num, feats_cat, flags, baselines, extra_feats=(), seed=SEED_MODEL, n_boot=150, group_df=None):
    """Select among a small fixed set of algorithms on VALIDATION log-loss, calibrate on validation (isotonic), report test. Preprocessing is fitted on TRAIN only."""
    tr, va, te = (df[masks[k]] for k in ("train", "val", "test"))
    num = list(feats_num) + list(extra_feats); prep = Prep(num, feats_cat, [f for f in flags if f in num], scale=True).fit(tr)
    Xtr, Xva, Xte = (prep.transform(d) for d in (tr, va, te)); ytr, yva, yte = tr.y.values, va.y.values, te.y.values
    cands = []; t0 = time.time()
    for kind, kw, _ in CLF_CANDIDATES:
        m = det_model(kind, seed, **kw); m.fit(Xtr, ytr); pv = m.predict_proba(Xva)[:, 1]
        cands.append(dict(kind=kind, params=kw, val_logloss=float(log_loss(yva, np.clip(pv, 1e-6, 1 - 1e-6))), val_auc=float(roc_auc_score(yva, pv)) if len(np.unique(yva)) > 1 else None, model=m))
    best = min(cands, key=lambda c: c["val_logloss"]); m = best["model"]
    pv, pt = m.predict_proba(Xva)[:, 1], m.predict_proba(Xte)[:, 1]
    iso = IsotonicRegression(out_of_bounds="clip", y_min=0.0, y_max=1.0).fit(pv, yva); pt_c = np.clip(iso.predict(pt), 1e-6, 1 - 1e-6); pv_c = np.clip(iso.predict(pv), 1e-6, 1 - 1e-6)
    res = dict(objective=name, selected=dict(kind=best["kind"], params=best["params"]), candidates=[{k: v for k, v in c.items() if k != "model"} for c in cands], train_seconds=round(time.time() - t0, 1),
               n=dict(train=int(len(tr)), val=int(len(va)), test=int(len(te))), positive_rate=dict(train=float(ytr.mean()), val=float(yva.mean()), test=float(yte.mean())))
    res["val"] = dict(model_raw=binary_metrics(yva, pv))
    res["test"] = dict(model_raw=binary_metrics(yte, pt), model_calibrated=binary_metrics(yte, pt_c), baselines={})
    base_val = {b: float(roc_auc_score(yva, fn(va))) if len(np.unique(yva)) > 1 else None for b, fn in baselines.items()}; res["val"]["baselines_auc"] = base_val
    for b, fn in baselines.items():
        s = np.asarray(fn(te), float); s = np.nan_to_num(s, nan=np.nanmedian(s) if np.isfinite(s).any() else 0.0)
        res["test"]["baselines"][b] = dict(auc=float(roc_auc_score(yte, s)) if len(np.unique(yte)) > 1 else None, pr_auc=float(average_precision_score(yte, s)) if len(np.unique(yte)) > 1 else None)
    usable = {b: a for b, a in base_val.items() if a is not None}
    if usable and len(np.unique(yte)) > 1:
        bb = max(usable, key=usable.get); s_te = np.nan_to_num(np.asarray(baselines[bb](te), float)); s_va = np.nan_to_num(np.asarray(baselines[bb](va), float))
        d, lo, hi = auc_diff_ci(te, yte, pt_c, s_te, n_boot); dv, lov, hiv = auc_diff_ci(va, yva, pv, s_va, n_boot)
        res["best_baseline_by_validation"] = bb; res["test"]["auc_gain_vs_best_baseline"] = dict(point=d, ci95=[lo, hi]); res["val"]["auc_gain_vs_best_baseline"] = dict(point=dv, ci95=[lov, hiv])
        res["beats_best_baseline_on_test"] = bool(lo > 0); res["beats_best_baseline_on_validation"] = bool(lov > 0)
    gdf = group_df(te) if group_df else group_cols(te); res["test"]["groups"] = group_binary(te.reset_index(drop=True), yte, pt_c, gdf.reset_index(drop=True))
    res["calibration_bins_test"] = [dict(bin=i, n=int(((pt_c >= i / 10) & (pt_c < (i + 1) / 10 + (1e-9 if i == 9 else 0))).sum()), mean_pred=float(pt_c[(pt_c >= i / 10) & (pt_c < (i + 1) / 10 + (1e-9 if i == 9 else 0))].mean()) if ((pt_c >= i / 10) & (pt_c < (i + 1) / 10 + (1e-9 if i == 9 else 0))).any() else None,
                                    obs=float(yte[(pt_c >= i / 10) & (pt_c < (i + 1) / 10 + (1e-9 if i == 9 else 0))].mean()) if ((pt_c >= i / 10) & (pt_c < (i + 1) / 10 + (1e-9 if i == 9 else 0))).any() else None) for i in range(10)]
    art = dict(prep=prep, model=m, calibrator=iso, features=num + list(feats_cat), kind=best["kind"], seed=seed)
    return art, res, dict(val=pv_c, test=pt_c)


def cand_baselines(kind):
    b = {"base_rate": lambda d: np.zeros(len(d))}
    if kind in ("acc", "comp", "feas"):
        b["user_accept_history"] = lambda d: d.user_hist_accept_rate.values if kind == "acc" else d.user_hist_completion_rate.values
    if kind == "acc": b["shown_rank (position only)"] = lambda d: -d.shown_rank.values; b["priority_x_urgency"] = lambda d: d.priority.values / (1 + np.clip(d.hours_to_deadline.fillna(1e4).values, 0, 1e4) / 36.0)
    if kind == "comp": b["slack_ratio"] = lambda d: d.slack_ratio.fillna(d.slack_ratio.max() if d.slack_ratio.notna().any() else 0).values; b["priority"] = lambda d: d.priority.values
    if kind == "feas":
        b["slack_ratio"] = lambda d: d.slack_ratio.values
        b["free_minutes_before_deadline / remaining"] = lambda d: (d.free_minutes_before_deadline / d.remaining_est_minutes).values
    return b

# ==== SECTION: Training - task ranking (graded relevance) ====
RANK_BASELINES = {
    "random": lambda d: np.random.default_rng(1).random(len(d)),
    "earliest_deadline_first": lambda d: -d.hours_to_deadline.fillna(1e6).values,
    "priority_importance": lambda d: (d.priority + d.importance).values.astype(float),
    "urgency_x_priority": lambda d: (d.priority.values / (1 + np.clip(d.hours_to_deadline.fillna(1e4).values, 0, 1e4) / 36.0)),
    "shown_rank (logged exposure; exposed only)": lambda d: -d.shown_rank.fillna(99).values,
}


def _rank_eval(df, score):
    m = rank_metrics(df.session_id.values, df.grade.values, score); return m


def rank_summary(m):
    return dict(n_sessions_evaluable=int(len(m)), ndcg5=float(m.ndcg5.mean()), ndcg10=float(m.ndcg10.mean()), recall5=float(np.nanmean(m.recall5)), mrr=float(m.mrr.mean()))


def fit_ranker(C, masks, users_df, seed=SEED_MODEL, n_boot=200, with_support=None):
    """Pointwise rankers (graded regression / relevant-vs-not classification) scored per session; selected on VALIDATION NDCG@5."""
    C = C.reset_index(drop=True); tr, va, te = (C[masks[k]] for k in ("train", "val", "test"))
    prep = Prep(NUM_FEATS, CAT_FEATS, NA_FLAG_COLS, scale=True).fit(tr); Xtr, Xva, Xte = (prep.transform(d) for d in (tr, va, te))
    models = []
    for name, mk in [("hgb_regressor_grade", lambda: det_model("hgb_reg", seed, max_iter=200, learning_rate=0.06, max_leaf_nodes=24, min_samples_leaf=50, l2_regularization=1.0)),
                     ("hgb_classifier_relevant", lambda: det_model("hgb_clf", seed, max_iter=200, learning_rate=0.06, max_leaf_nodes=24, min_samples_leaf=50, l2_regularization=1.0)),
                     ("logistic_relevant", lambda: det_model("logit", seed, C=1.0))]:
        m = mk(); y = tr.grade.values if "regressor" in name else (tr.grade.values >= 2).astype(int); m.fit(Xtr, y)
        sc = lambda X, m=m, name=name: m.predict(X) if "regressor" in name else m.predict_proba(X)[:, 1]
        sv = sc(Xva); mv = rank_summary(_rank_eval(va, sv)); models.append(dict(name=name, model=m, score=sc, val=mv))
    best = max(models, key=lambda r: r["val"]["ndcg5"]); sv, st = best["score"](Xva), best["score"](Xte)
    res = dict(objective="task_ranking", selected=best["name"], candidates=[dict(name=r["name"], val=r["val"]) for r in models], n={k: int(v.sum()) for k, v in masks.items()},
               grade_distribution={k: C.loc[masks[k], "grade"].value_counts(normalize=True).sort_index().round(4).to_dict() for k in masks})
    mv, mt = _rank_eval(va, sv), _rank_eval(te, st); res["val"] = dict(model=rank_summary(mv), baselines={}); res["test"] = dict(model=rank_summary(mt), baselines={})
    basesc_v, basesc_t = {}, {}
    for b, fn in RANK_BASELINES.items():
        if b.startswith("shown_rank"):                       # evaluated on exposed candidates only: not a fair full-candidate baseline, reported separately
            continue
        bv, bt = fn(va), fn(te); basesc_v[b], basesc_t[b] = bv, bt; res["val"]["baselines"][b] = rank_summary(_rank_eval(va, bv)); res["test"]["baselines"][b] = rank_summary(_rank_eval(te, bt))
    nonrandom = {b: v["ndcg5"] for b, v in res["val"]["baselines"].items() if b != "random"}; bb = max(nonrandom, key=nonrandom.get); res["best_baseline_by_validation"] = bb
    for split, d, sc_m, sc_b, mm in (("val", va, sv, basesc_v[bb], mv), ("test", te, st, basesc_t[bb], mt)):
        a = _rank_eval(d, sc_m); b = _rank_eval(d, sc_b); u = d.set_index("session_id").user_id; a["user_id"] = a.sess.map(u[~u.index.duplicated()]); b["user_id"] = b.sess.map(u[~u.index.duplicated()])
        diff = pd.DataFrame(dict(user_id=a.user_id.values, d5=a.ndcg5.values - b.ndcg5.values, d10=a.ndcg10.values - b.ndcg10.values, dr=a.recall5.values - b.recall5.values, dm=a.mrr.values - b.mrr.values))
        res[split]["gain_vs_best_baseline"] = {k: dict(zip(("point", "lo", "hi"), boot_mean(diff.user_id.values, np.nan_to_num(diff[k].values), n_boot))) for k in ("d5", "d10", "dr", "dm")}
    res["model_beats_best_baseline_ndcg5"] = dict(val=res["val"]["gain_vs_best_baseline"]["d5"]["lo"] > 0, test=res["test"]["gain_vs_best_baseline"]["d5"]["lo"] > 0)
    # group evaluation (session level)
    te2 = te.reset_index(drop=True); a = _rank_eval(te2, st); g = group_cols(te2); g["sess"] = te2.session_id.values; g["n"] = te2.groupby("session_id").session_id.transform("size").values
    gs = g.drop_duplicates("sess").set_index("sess"); aa = a.set_index("sess").join(gs); gres = {}
    for col in ("cold_start", "deadline", "free_now", "occupation"):
        for lv, x in aa.groupby(col):
            if len(x) >= 100: gres["%s=%s" % (col, lv)] = dict(n_sessions=int(len(x)), ndcg5=float(x.ndcg5.mean()), recall5=float(np.nanmean(x.recall5)))
    ab = _rank_eval(te2, basesc_t[bb]).set_index("sess").join(gs)
    for col in ("cold_start",):
        for lv, x in ab.groupby(col):
            if len(x) >= 100: gres["%s=%s [baseline %s]" % (col, lv, bb)] = dict(n_sessions=int(len(x)), ndcg5=float(x.ndcg5.mean()), recall5=float(np.nanmean(x.recall5)))
    res["test"]["groups"] = gres
    art = dict(prep=prep, model=best["model"], kind=best["name"], features=NUM_FEATS + CAT_FEATS, seed=seed)
    return art, res, dict(val=sv, test=st, base_val=basesc_v[bb], base_test=basesc_t[bb])


def zscore_by_session(sess, s):
    d = pd.DataFrame(dict(s=sess, v=s)); g = d.groupby("s").v; sd = g.transform("std").fillna(0).values; return (d.v.values - g.transform("mean").values) / np.where(sd < 1e-9, 1.0, sd)


def fit_combiner(C, masks, ranker_scores, support_scores, n_boot=200):
    """Blend = z(ranker) + a*z(P_accept) + b*z(P_complete); weights chosen on VALIDATION only. ENABLED only if validation proves a gain whose bootstrap CI excludes 0 AND the gain is >= 0.005 NDCG@5."""
    va = C[masks["val"]].reset_index(drop=True); te = C[masks["test"]].reset_index(drop=True); grid = [0.0, 0.25, 0.5, 1.0]; best = (0.0, 0.0); best_v = -1
    zr_v = zscore_by_session(va.session_id.values, ranker_scores["val"])
    rows = []
    for a in grid:
        for b in grid:
            s = zr_v + a * zscore_by_session(va.session_id.values, support_scores["acc_val"]) + b * zscore_by_session(va.session_id.values, support_scores["comp_val"])
            v = rank_summary(_rank_eval(va, s))["ndcg5"]; rows.append(dict(a=a, b=b, val_ndcg5=v))
            if v > best_v: best_v, best = v, (a, b)
    base_v = rank_summary(_rank_eval(va, zr_v))["ndcg5"]
    s_best = zr_v + best[0] * zscore_by_session(va.session_id.values, support_scores["acc_val"]) + best[1] * zscore_by_session(va.session_id.values, support_scores["comp_val"])
    A, B = _rank_eval(va, s_best), _rank_eval(va, zr_v); u = va.drop_duplicates("session_id").set_index("session_id").user_id
    diff = pd.DataFrame(dict(user_id=A.sess.map(u).values, d=A.ndcg5.values - B.ndcg5.values)); pt, lo, hi = boot_mean(diff.user_id.values, diff.d.values, n_boot)
    enabled = bool(best != (0.0, 0.0) and lo > 0 and pt >= 0.005)
    out = dict(grid=rows, chosen=dict(a_accept=best[0], b_complete=best[1]), val_ndcg5_ranker_only=base_v, val_ndcg5_combined=best_v, val_gain=dict(point=pt, lo=lo, hi=hi), enabled=enabled,
               decision="ENABLED" if enabled else "NOT ADOPTED: validation shows no reliable gain over the base ranker (needs CI lower bound > 0 and gain >= 0.005 NDCG@5)")
    if enabled:
        zr_t = zscore_by_session(te.session_id.values, ranker_scores["test"]); s_t = zr_t + best[0] * zscore_by_session(te.session_id.values, support_scores["acc_test"]) + best[1] * zscore_by_session(te.session_id.values, support_scores["comp_test"])
        out["test_ndcg5_ranker_only"] = rank_summary(_rank_eval(te, zr_t))["ndcg5"]; out["test_ndcg5_combined"] = rank_summary(_rank_eval(te, s_t))["ndcg5"]
    return out

# ==== SECTION: Training - duration (right-censored aware), interruption, preference learning A and B ====
DUR_FEATS_NUM = [f for f in wt_spec.EXECUTION_FEATURES if f.startswith("pre_") or f in ("complexity", "estimated_minutes", "splittable")]
DUR_FEATS_CAT = ["category_id", "domain", "origin"]
BUCKETS = [(0, 30, "<=30"), (30, 90, "31-90"), (90, 180, "91-180"), (180, 1e9, ">180")]


def reg_metrics(y, p):
    return dict(n=int(len(y)), mae=float(mean_absolute_error(y, p)), rmse=float(np.sqrt(mean_squared_error(y, p))), r2=float(r2_score(y, p)), bias=float(np.mean(np.asarray(p) - np.asarray(y))))


def by_bucket(y, p):
    y, p = np.asarray(y), np.asarray(p); out = {}
    for lo, hi, nm in BUCKETS:
        m = (y > lo) & (y <= hi)
        if m.sum() >= 20: out[nm] = dict(n=int(m.sum()), mae=float(np.abs(p[m] - y[m]).mean()), bias=float((p[m] - y[m]).mean()), median_pred=float(np.median(p[m])), median_true=float(np.median(y[m])))
    return out


def fit_duration(X, Xc, masks, seed=SEED_MODEL):
    X = X.reset_index(drop=True); tr, va, te = (X[masks[k]] for k in ("train", "val", "test"))
    prep = Prep(DUR_FEATS_NUM, DUR_FEATS_CAT, ["pre_hours_to_deadline", "pre_slack_ratio"], scale=True).fit(tr); Xtr, Xva, Xte = (prep.transform(d) for d in (tr, va, te)); ltr = np.log(tr.y.values)
    cands = []
    for nm, kw in [("hgb_small", dict(max_iter=150, learning_rate=0.05, max_leaf_nodes=8, min_samples_leaf=20, l2_regularization=2.0)), ("hgb_medium", dict(max_iter=250, learning_rate=0.04, max_leaf_nodes=15, min_samples_leaf=25, l2_regularization=2.0))]:
        m = det_model("hgb_reg", seed, **kw); m.fit(Xtr, ltr); pv = np.exp(m.predict(Xva)); cands.append(dict(name=nm, model=m, val_mae=float(mean_absolute_error(va.y, pv))))
    best = min(cands, key=lambda c: c["val_mae"]); m = best["model"]; pv, pt = np.exp(m.predict(Xva)), np.exp(m.predict(Xte))
    ratio = float(np.median(tr.y.values / tr.estimated_minutes.values))
    bases = {"user_estimate": lambda d: d.estimated_minutes.values.astype(float), "median_ratio_x_estimate": lambda d: ratio * d.estimated_minutes.values,
             "user_history_ratio_x_estimate": lambda d: d.pre_user_hist_actual_vs_planned.values * d.estimated_minutes.values}
    res = dict(objective="duration_prediction", selected=best["name"], candidates=[dict(name=c["name"], val_mae=c["val_mae"]) for c in cands], n=dict(train=int(len(tr)), val=int(len(va)), test=int(len(te))),
               n_censored_total=int(len(Xc)), target="total active minutes to completion (model fits log-minutes, reports minutes)")
    res["val"] = dict(model=reg_metrics(va.y, pv), baselines={b: reg_metrics(va.y, f(va)) for b, f in bases.items()}); res["test"] = dict(model=reg_metrics(te.y, pt), baselines={b: reg_metrics(te.y, f(te)) for b, f in bases.items()})
    res["test"]["error_by_duration_bucket"] = dict(model=by_bucket(te.y.values, pt), user_estimate=by_bucket(te.y.values, bases["user_estimate"](te)))
    bb = min(res["val"]["baselines"], key=lambda b: res["val"]["baselines"][b]["mae"]); res["best_baseline_by_validation"] = bb
    d = pd.DataFrame(dict(user_id=te.user_id.values, e=np.abs(pt - te.y.values) - np.abs(bases[bb](te) - te.y.values))); res["test"]["mae_gain_vs_best_baseline"] = dict(zip(("point", "lo", "hi"), boot_mean(d.user_id.values, -d.e.values, 200)))
    res["beats_best_baseline_on_test"] = bool(res["test"]["mae_gain_vs_best_baseline"]["lo"] > 0)
    # right-censoring diagnostics: for tasks that were NOT completed, the true total is >= lower_bound; a prediction below the bound is certainly too low
    if len(Xc):
        Xc = Xc.reset_index(drop=True); pc = np.exp(m.predict(prep.transform(Xc))); res["censored_tasks"] = dict(n=int(len(Xc)), share_prediction_below_known_lower_bound=float((pc < Xc.lower_bound.values).mean()),
                                                                                                          median_lower_bound=float(Xc.lower_bound.median()), median_prediction=float(np.median(pc)),
                                                                                                          note="Exact-label training uses completed tasks only; long unfinished tasks are right-censored, so long-task durations are probably under-represented (bias reported by bucket).")
    art = dict(prep=prep, model=m, features=DUR_FEATS_NUM + DUR_FEATS_CAT, kind=best["name"], seed=seed, log_target=True); return art, res


def fit_interruption(X, masks, seed=SEED_MODEL, n_boot=150):
    X = X.reset_index(drop=True); X["user_category"] = None
    bases = {"base_rate": lambda d: np.zeros(len(d)), "user_interrupt_history": lambda d: d.pre_user_hist_interrupt_rate.values,
             "planned_minutes": lambda d: d.pre_planned_minutes.values}
    return fit_binary("interruption_risk", X, masks, DUR_FEATS_NUM, DUR_FEATS_CAT, ["pre_hours_to_deadline", "pre_slack_ratio"], bases, n_boot=n_boot, group_df=lambda d: pd.DataFrame(dict(
        planned=np.where(d.pre_planned_minutes.values > 60, "planned>60", "planned<=60"), cold=np.where(d.pre_user_hist_n_attempts.values < 3, "cold(<3 attempts)", "warm"))))


PREF_REG_TARGETS = {"target_median_start_hour": "hist_median_start_hour", "target_morning_share": "hist_morning_share", "target_short_task_share": "hist_short_task_share",
                    "target_median_active_minutes": "hist_median_active_minutes", "target_start_hour_change": None}
PREF_NUM = None


def pref_feature_lists(S):
    num = [c for c in S.columns if (c.startswith("hist_") and c != "hist_top_domain") or c in ("stated_preferred_start_hour", "stated_preferred_session_minutes", "stated_prefers_short_tasks", "stated_batches_similar_tasks", "stated_break_minutes_per_hour")]
    cat = ["user_category", "chronotype", "stated_favourite_domain_1", "stated_favourite_domain_2", "hist_top_domain"]; flags = [c for c in num if S[c].isna().any()]
    return num, cat, flags


def fit_pref_A(S, masks, seed=SEED_MODEL, n_boot=200):
    S = S.reset_index(drop=True); num, cat, flags = pref_feature_lists(S); results = {}; arts = {}
    tr0 = S[masks["train"]]; prep = Prep(num, cat, flags, scale=True).fit(tr0)
    for tgt, persist in PREF_REG_TARGETS.items():
        ok = S[tgt].notna().values; tr, va, te = (S[masks[k] & ok] for k in ("train", "val", "test"))
        if len(tr) < 200 or len(va) < 50 or len(te) < 50: results[tgt] = dict(skipped="too few labelled snapshots (%d/%d/%d)" % (len(tr), len(va), len(te))); continue
        Xtr, Xva, Xte = (prep.transform(d) for d in (tr, va, te)); m = det_model("hgb_reg", seed, max_iter=150, learning_rate=0.05, max_leaf_nodes=8, min_samples_leaf=20, l2_regularization=2.0).fit(Xtr, tr[tgt].values)
        pv, pt = m.predict(Xva), m.predict(Xte); pers = (lambda d: d[persist].fillna(tr[persist].median()).values) if persist else (lambda d: np.zeros(len(d)))
        r = dict(n=dict(train=int(len(tr)), val=int(len(va)), test=int(len(te))), val=dict(model=reg_metrics(va[tgt], pv), persistence=reg_metrics(va[tgt], pers(va))), test=dict(model=reg_metrics(te[tgt], pt), persistence=reg_metrics(te[tgt], pers(te))))
        if tgt == "target_median_start_hour": r["test"]["stated_preference"] = reg_metrics(te[tgt], te.stated_preferred_start_hour.values.astype(float))
        d = pd.DataFrame(dict(user_id=te.user_id.values, e=np.abs(pt - te[tgt].values) - np.abs(pers(te) - te[tgt].values))); r["test"]["mae_gain_vs_persistence"] = dict(zip(("point", "lo", "hi"), boot_mean(d.user_id.values, -d.e.values, n_boot)))
        r["beats_persistence_on_test"] = bool(r["test"]["mae_gain_vs_persistence"]["lo"] > 0); results[tgt] = r; arts[tgt] = m
    for tgt in ("target_pref_changed", "target_top_domain_unchanged"):
        ok = S[tgt].notna().values; tr, va, te = (S[masks[k] & ok] for k in ("train", "val", "test"))
        if len(tr) < 200 or len(np.unique(tr[tgt])) < 2: results[tgt] = dict(skipped="insufficient labelled snapshots or single class"); continue
        Xtr, Xva, Xte = (prep.transform(d) for d in (tr, va, te)); m = det_model("hgb_clf", seed, max_iter=120, learning_rate=0.05, max_leaf_nodes=8, min_samples_leaf=25, l2_regularization=2.0).fit(Xtr, tr[tgt].astype(int).values)
        pt = m.predict_proba(Xte)[:, 1]; yt = te[tgt].astype(int).values
        base = np.abs(te.hist_start_hour_change_half_window.fillna(0).values) if tgt == "target_pref_changed" else te.hist_batching_rate.fillna(0).values * 0 + 1.0
        r = dict(n=dict(train=int(len(tr)), val=int(len(va)), test=int(len(te))), positive_rate=float(yt.mean()), test=dict(model=binary_metrics(yt, pt)))
        if len(np.unique(yt)) > 1 and tgt == "target_pref_changed": r["test"]["baseline_recent_shift_auc"] = float(roc_auc_score(yt, base))
        if tgt == "target_top_domain_unchanged": r["test"]["persistence_accuracy"] = float(yt.mean()); r["test"]["model_accuracy"] = float(((pt >= 0.5) == yt).mean())
        results[tgt] = r; arts[tgt] = m
    return dict(prep=prep, models=arts, features=num + cat, seed=seed), dict(objective="user_preference_learning_family_A", targets=results, n_snapshots=int(len(S)))


def fit_pref_B(P, masks, seed=SEED_MODEL, n_boot=200):
    P = P.reset_index(drop=True); dnum = [c for c in P.columns if c.startswith("d_") and c != "d_rank"] + ["same_domain"]; out = {}; arts = {}
    for variant, extra in (("content_only (no display rank)", []), ("position_aware (+display rank)", ["d_rank"])):
        feats = dnum + extra; tr, va, te = (P[masks[k]] for k in ("train", "val", "test"))
        prep = Prep(feats, [], [], scale=True).fit(tr.assign(**{f: tr[f].fillna(0) for f in feats}))
        fill = lambda d: d.assign(**{f: d[f].fillna(0) for f in feats})
        sw = fill(tr).copy()
        for f in feats: sw[f] = -sw[f]
        Xtr = np.vstack([prep.transform(fill(tr)), prep.transform(sw)]); ytr = np.r_[tr.y.values, 1 - tr.y.values]     # symmetric augmentation on TRAIN only
        m = det_model("hgb_clf", seed, max_iter=150, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=40, l2_regularization=1.0).fit(Xtr, ytr)
        pv, pt = m.predict_proba(prep.transform(fill(va)))[:, 1], m.predict_proba(prep.transform(fill(te)))[:, 1]
        base = lambda d: d.d_rank.values; r = dict(n=dict(train=int(len(tr)), val=int(len(va)), test=int(len(te))), test=binary_metrics(te.y.values, pt), val=binary_metrics(va.y.values, pv))
        r["test"]["baseline_lower_shown_rank_auc"] = float(roc_auc_score(te.y.values, base(te))) if len(np.unique(te.y)) > 1 else None
        if len(np.unique(te.y)) > 1:
            dd, lo, hi = auc_diff_ci(te, te.y.values, pt, base(te).astype(float), n_boot); r["auc_gain_vs_shown_rank"] = dict(point=dd, lo=lo, hi=hi); r["beats_shown_rank_baseline"] = bool(lo > 0)
            dv, lov, hiv = auc_diff_ci(va, va.y.values, pv, base(va).astype(float), n_boot); r["val_auc_gain_vs_shown_rank"] = dict(point=dv, lo=lov, hi=hiv)
        r["adopted_for_ranking"] = bool(variant.startswith("content") and r.get("beats_shown_rank_baseline", False) and r.get("val_auc_gain_vs_shown_rank", {}).get("lo", -1) > 0)
        out[variant] = r; arts[variant] = dict(prep=prep, model=m, features=feats)
    return arts, dict(objective="user_preference_learning_family_B", variants=out)

# ==== SECTION: Training - orchestration (both protocols), determinism tests, artifacts ====
def predict_binary(art, df, calibrated=True):
    p = art["model"].predict_proba(art["prep"].transform(df))[:, 1]
    if calibrated and art.get("calibrator") is not None: p = np.clip(art["calibrator"].predict(p), 1e-6, 1 - 1e-6)
    return p


def predict_rank_score(art, df):
    X = art["prep"].transform(df); m = art["model"]
    return m.predict(X) if "regressor" in art["kind"] else m.predict_proba(X)[:, 1]


def predict_duration(art, df):
    return np.exp(art["model"].predict(art["prep"].transform(df)))


def _fresh_process_predict(path_art, path_x, kind, out_npy, srcdir):
    code = ("import sys,warnings,numpy as np,pandas as pd,joblib; sys.path.insert(0,%r); warnings.simplefilter('error');"
            "import wt_train as D; art=joblib.load(%r); df=pd.read_pickle(%r);"
            "p=D.predict_binary(art,df) if %r=='binary' else (D.predict_rank_score(art,df) if %r=='rank' else D.predict_duration(art,df)); np.save(%r,p)") % (srcdir, path_art, path_x, kind, kind, out_npy)
    r = subprocess.run([sys.executable, "-W", "error", "-c", "import warnings;" + code], capture_output=True, text=True, timeout=600)
    return r.returncode == 0, (r.stderr or "")[-400:]


def determinism_test(art, df, kind, workdir, srcdir, name):
    os.makedirs(workdir, exist_ok=True); fn = {"binary": predict_binary, "rank": predict_rank_score, "dur": predict_duration}[kind]; sample = df.head(2000).copy()
    with warnings.catch_warnings():
        warnings.simplefilter("error"); p1, p2 = fn(art, sample), fn(art, sample)
    same_process = bool(np.array_equal(p1, p2)); order_ok = True
    if len(sample) > 5:
        perm = np.random.default_rng(1).permutation(len(sample)); p3 = fn(art, sample.iloc[perm]); inv = np.empty_like(perm); inv[perm] = np.arange(len(perm)); order_ok = bool(np.allclose(p3[inv], p1, atol=1e-12))
    pa, px, po = (os.path.join(workdir, "%s_%s" % (name, s)) for s in ("art.joblib", "x.pkl", "pred.npy")); joblib.dump(art, pa); sample.to_pickle(px)
    ok, err = _fresh_process_predict(pa, px, kind, po, srcdir); fresh = bool(ok and np.array_equal(np.load(po), p1)) if ok else False
    return dict(name=name, repeated_prediction_identical=same_process, row_order_invariant=order_ok, fresh_process_identical=fresh, fresh_process_error=None if ok else err, n=int(len(sample)))


def run_protocol(proto, M, T, users_df, umap, cuts, outdir, srcdir, cfg, smoke):
    """Train all seven objectives for ONE protocol ('temporal' or 'user_disjoint') and save artifacts in outdir/proto."""
    pdir = os.path.join(outdir, proto); os.makedirs(pdir, exist_ok=True); R = dict(protocol=proto, objectives={}, determinism=[], splits={}); arts = {}; nb = 60 if smoke else 200
    uc = users_df[["user_id", "user_category"]]
    def sp(df, tcol, mcol):
        masks, _ = make_splits(df, tcol, mcol, "user_id", umap, cuts); return masks[proto], masks
    C = M["cand"].merge(uc, on="user_id", how="left"); C["_m"] = C.user_session_abs; mC, _ = sp(C, "user_session_abs", "_m"); R["splits"]["ranking"] = {k: int(v.sum()) for k, v in mC.items()}
    # --- acceptance (exposed only): content-only and position-aware variants
    A = M["acc"].merge(uc, on="user_id", how="left").reset_index(drop=True); mA, allA = sp(A, "user_session_abs", "matured_abs"); R["splits"]["acceptance"] = split_report(A, allA, "user_id", "y")
    art, res, _ = fit_binary("acceptance_prediction (content-only; deployable before exposure)", A, mA, NUM_FEATS, CAT_FEATS, NA_FLAG_COLS, cand_baselines("acc"), n_boot=nb); arts["acceptance"] = art; R["objectives"]["acceptance"] = res
    artp, resp, _ = fit_binary("acceptance_prediction (position-aware: + display rank)", A, mA, NUM_FEATS, CAT_FEATS, NA_FLAG_COLS, cand_baselines("acc"), extra_feats=["shown_rank"], n_boot=nb); arts["acceptance_position_aware"] = artp; R["objectives"]["acceptance_position_aware"] = resp
    # --- completion
    K = M["comp"].merge(uc, on="user_id", how="left").reset_index(drop=True); mK, allK = sp(K, "user_session_abs", "matured_abs"); R["splits"]["completion"] = split_report(K, allK, "user_id", "y")
    artk, resk, _ = fit_binary("task_completion", K, mK, NUM_FEATS, CAT_FEATS, NA_FLAG_COLS, cand_baselines("comp"), n_boot=nb); arts["completion"] = artk; R["objectives"]["completion"] = resk
    # --- feasibility
    Fz = M["feas"].merge(uc, on="user_id", how="left").reset_index(drop=True); mF, allF = sp(Fz, "user_session_abs", "matured_abs"); R["splits"]["feasibility"] = split_report(Fz, allF, "user_id", "y")
    artf, resf, _ = fit_binary("deadline_feasibility", Fz, mF, NUM_FEATS, CAT_FEATS, NA_FLAG_COLS, cand_baselines("feas"), n_boot=nb); arts["feasibility"] = artf; R["objectives"]["feasibility"] = resf
    resf["adopted"] = bool(resf.get("beats_best_baseline_on_test") and resf.get("beats_best_baseline_on_validation")); resf["decision"] = "ADOPTED" if resf["adopted"] else "NOT ADOPTED: does not beat the best simple baseline (%s) on validation and test" % resf.get("best_baseline_by_validation")
    # --- interruption
    I = M["intr"].reset_index(drop=True); mI, allI = sp(I, "pred_abs", "matured_abs"); R["splits"]["interruption"] = split_report(I, allI, "user_id", "y")
    arti, resi, _ = fit_interruption(I, mI, n_boot=nb); arts["interruption"] = arti; R["objectives"]["interruption"] = resi
    # --- duration
    Dd = M["dur"].reset_index(drop=True)
    if len(Dd) >= 300:
        mD, allD = sp(Dd, "pred_abs", "matured_abs"); R["splits"]["duration"] = split_report(Dd, allD, "user_id", "y"); artd, resd = fit_duration(Dd, M["dur_cens"], mD); arts["duration"] = artd; R["objectives"]["duration"] = resd
    else: R["objectives"]["duration"] = dict(skipped="only %d completed tasks" % len(Dd))
    # --- preference learning
    S = M["snap"].reset_index(drop=True); S["_m"] = S.snapshot_abs + cfg["PREF_TARGET_DAYS"] * 1440
    # Family A has its own temporal cut points. Snapshots exist only every 14 days and a label matures 28 days after its snapshot, so the global session-time cuts can leave
    # the validation period empty. Rule (fixed by the geometry, not by any result): test = the last two labelled snapshot dates, validation starts 28 days before the test
    # period (so every validation label is known before test begins), and training ends 28 days before validation (purge).
    _u = np.unique(S.loc[S.target_n_attempts.notna(), "snapshot_abs"].values); c2S = float(_u[-2]) if len(_u) >= 4 else float(_u[-1]); c1S = c2S - cfg["PREF_TARGET_DAYS"] * 1440
    allS = make_splits(S, "snapshot_abs", "_m", "user_id", umap, (c1S, c2S))[0]; mS = allS[proto]; R["pref_A_temporal_cuts_day"] = [c1S / 1440, c2S / 1440]; R["splits"]["preference_A"] = split_report(S, allS, "user_id", "user_category" if False else "snooze" if False else "target_n_attempts")
    artA, resA = fit_pref_A(S, mS, n_boot=nb); arts["preference_A"] = artA; R["objectives"]["preference_A"] = resA
    P = M["pairs"].reset_index(drop=True); mP, allP = sp(P, "prediction_abs", "matured_abs"); artB, resB = fit_pref_B(P, mP, n_boot=nb); arts["preference_B"] = artB; R["objectives"]["preference_B"] = resB
    # --- ranking + (disabled-by-default) combiner
    artr, resr, rs = fit_ranker(C, mC, users_df, n_boot=nb); arts["ranker"] = artr; R["objectives"]["ranking"] = resr
    Cs = C.reset_index(drop=True); va, te = Cs[mC["val"]], Cs[mC["test"]]
    sup = dict(acc_val=predict_binary(arts["acceptance"], va), acc_test=predict_binary(arts["acceptance"], te), comp_val=predict_binary(arts["completion"], va), comp_test=predict_binary(arts["completion"], te))
    comb = fit_combiner(Cs, mC, rs, sup, n_boot=nb); R["objectives"]["combiner"] = comb; arts["combiner"] = comb
    # --- group-by-group benchmark of the ranker under the cold-start definition is inside resr["test"]["groups"]
    # --- determinism tests (repeat, row-order, fresh process with warnings-as-errors)
    wd = os.path.join(pdir, "_det")
    R["determinism"].append(determinism_test(arts["ranker"], te.head(2000), "rank", wd, srcdir, "ranker"))
    for nm, key, df_ in (("acceptance", "acceptance", A[mA["test"]]), ("completion", "completion", K[mK["test"]]), ("feasibility", "feasibility", Fz[mF["test"]]), ("interruption", "interruption", I[mI["test"]])):
        if len(df_): R["determinism"].append(determinism_test(arts[key], df_, "binary", wd, srcdir, nm))
    if "duration" in arts and mD["test"].sum(): R["determinism"].append(determinism_test(arts["duration"], Dd[mD["test"]], "dur", wd, srcdir, "duration"))
    for k, a in arts.items():
        if k not in ("combiner",): joblib.dump(a, os.path.join(pdir, "model_%s.joblib" % k), compress=3)
    with open(os.path.join(pdir, "results_%s.json" % proto), "w") as fh:
        json.dump(R, fh, indent=1, default=lambda o: float(o) if isinstance(o, (np.floating,)) else (int(o) if isinstance(o, np.integer) else str(o)))
    return R, arts


def preprocessing_fit_on_train_only_test(M, umap, cuts, users_df):
    """Proves Prep statistics come from TRAIN rows only: fit on train, change val/test values drastically, refit-free transform must not move learned statistics; and the fit row count equals the train size."""
    A = M["acc"].merge(users_df[["user_id", "user_category"]], on="user_id").reset_index(drop=True); res = {}
    for proto in ("temporal", "user_disjoint"):
        masks, _ = make_splits(A, "user_session_abs", "matured_abs", "user_id", umap, cuts); m = masks[proto]; prep = Prep(NUM_FEATS, CAT_FEATS, NA_FLAG_COLS, scale=True).fit(A[m["train"]])
        med1 = dict(prep.median); B = A.copy(); B.loc[~m["train"], NUM_FEATS[:5]] = B.loc[~m["train"], NUM_FEATS[:5]] * 1000
        prep2 = Prep(NUM_FEATS, CAT_FEATS, NA_FLAG_COLS, scale=True).fit(B[m["train"]])
        res[proto] = dict(fit_rows_equal_train_rows=bool(prep.fit_rows == int(m["train"].sum())), statistics_independent_of_val_test=bool(med1 == prep2.median and np.array_equal(prep.mean, prep2.mean)),
                          levels_from_train_only=bool(all(set(prep.levels[c]) <= set(A.loc[m["train"], c].astype(str)) for c in CAT_FEATS)))
    return res
