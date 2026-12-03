"""Adapter: WorkToDo tasks -> the recommendation engine's world -> one score per task.

* Uses ONLY the task details the user typed (category, priority, time needed, dates, deadline type, splittable). No scheduler rule, boost or
  history personalisation is applied here: the user-history / stated-preference inputs of the engine are left EMPTY, so it sees every user as
  a new user (the engine's cold-start state: its documented priors).
* Complexity is not asked from the user and is sent as the neutral middle value (3).
* "Prepare for" is NOT a model dependency: the scheduler enforces it. The study task simply carries the event time as its hard deadline.
* Eligibility exclusions of the engine (not available yet, no free slot, ...) are ignored for scoring: every open task gets a score; the
  scheduler decides when it can actually run.
"""
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RECO_DIR = ROOT / "reco"
if str(RECO_DIR) not in sys.path:
    sys.path.insert(0, str(RECO_DIR))

import numpy as np      # noqa: E402
import pandas as pd     # noqa: E402
import wt_core as core  # noqa: E402

ENGINE_VERSION = "worktodo-reco-1.0"
NEUTRAL_COMPLEXITY = 3
CATEGORIES = {c["id"]: c for c in json.loads((ROOT / "app" / "categories.json").read_text(encoding="utf-8"))}
FMT = "%Y-%m-%dT%H:%M"


def _dt(text):
    return datetime.strptime(str(text).replace(" ", "T")[:16], FMT)


def _hhmm(text):
    h, m = str(text).split(":")
    return int(h) * 60 + int(m)


def build_world(req, uid="user"):
    """req: dict with now, tasks[], fixed[], day_start, day_end. Returns (UserWorld, t_minutes, start_datetime)."""
    now = _dt(req["now"])
    monday = (now - timedelta(days=28)).replace(hour=0, minute=0, second=0, microsecond=0)
    monday -= timedelta(days=monday.weekday())            # the engine's weekday convention: minute 0 is a Monday 00:00
    mins = lambda d: int(round((d - monday).total_seconds() / 60))
    t = mins(now)
    tasks = []
    for r in req["tasks"]:
        cat = CATEGORIES[int(r["category_id"])]
        est = max(int(r["remaining_minutes"]), 1)
        split = bool(r.get("splittable"))
        dl = r.get("deadline")
        tasks.append(dict(
            task_id=r["id"], user_id=uid, category_id=cat["code"], domain=cat["domain"], title=r.get("title", ""),
            created_abs=mins(_dt(r["created_at"])) if r.get("created_at") else t,
            available_from_abs=min(mins(_dt(r["available_from"])), t) if r.get("available_from") else t,   # feature-level clamp (the scheduler enforces the real start date)
            deadline_abs=mins(_dt(dl)) if dl else None, deadline_type=(r.get("deadline_type") or "none") if dl else "none",
            priority=int(r["priority"]), importance=int(r.get("importance") or r["priority"]), complexity=NEUTRAL_COMPLEXITY,
            estimated_minutes=est, splittable=int(split), min_session_minutes=max(5, min(int(r.get("min_session_minutes") or est), est)) if split else est,
            location_required=0, backlog=0))
    stated = dict(preferred_start_hour=None, preferred_session_minutes=60, favourite_domain_1=None, favourite_domain_2=None)   # no stated preferences
    d0, d1 = _hhmm(req.get("day_start", "06:00")), _hhmm(req.get("day_end", "22:00"))
    day0 = (now.replace(hour=0, minute=0) - monday).days
    av = [(d * 1440 + d0, d * 1440 + d1, 0) for d in range(day0 - 1, day0 + 16)]
    ev = [(mins(_dt(f["start"])), mins(_dt(f["end"])), 0, "fixed") for f in req.get("fixed", [])]
    W = core.UserWorld(uid, stated, tasks, av, ev)
    return W, t, monday


def feature_table(W, t):
    """One row per OPEN task with the engine's own feature formulas (same code path as training)."""
    ctx = core.session_context(W, t)
    rows = []
    for tid in W.order:
        T = W.tasks[tid]
        f = core.candidate_features(W, T, ctx)
        f.update({k: ctx[k] for k in core.SESSION_FEATURE_NAMES})
        f["task_id"] = tid
        rows.append(f)
    return pd.DataFrame(rows), ctx


def _num(a, i):
    if a is None:
        return None
    v = float(a[i])
    return None if np.isnan(v) else v


def rank(recommender, req):
    """Scores every task. `recommender` needs .score(df) -> dict(final=..., ranker=..., p_accept=..., ...) and .reasons(row)."""
    if not req["tasks"]:
        return dict(engine=ENGINE_VERSION, scores=[], note="no tasks")
    W, t, _ = build_world(req)
    df, ctx = feature_table(W, t)
    sc = recommender.score(df)
    out = []
    for i in range(len(df)):
        row = df.iloc[i].to_dict()
        reasons = recommender.reasons(row)
        out.append(dict(id=row["task_id"], score=float(sc["final"][i]), ranker_score=float(sc["ranker"][i]), p_accept=_num(sc.get("p_accept"), i),
                        p_complete=_num(sc.get("p_complete_7d"), i), p_feasible=_num(sc.get("p_feasible"), i), reasons=reasons, reason="; ".join(reasons)))
    out.sort(key=lambda r: (-r["score"], r["id"]))
    for n, r in enumerate(out, 1):
        r["rank"] = n
    return dict(engine=ENGINE_VERSION, scores=out, note=None, session=dict(free_minutes_now=int(ctx["free_minutes_now"]), open_tasks=int(ctx["workload_open_tasks"])))
