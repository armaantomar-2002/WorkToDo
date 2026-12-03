
# ==== SECTION: Table I/O - minutes <-> wall-clock timestamps, and rebuilding a UserWorld from exported tables ====
"""Used by the validation suite, the training pipeline AND the recommendation engine: the engine rebuilds a user's world from the same exported
tables the dataset ships, so offline and live features come from literally the same code path."""
import numpy as np
import pandas as pd
import wt_core as core

IO_START = None


def set_start(start_date):
    global IO_START
    IO_START = pd.Timestamp(start_date)


def ts_name(col):
    if col == "ts_abs": return "ts"
    return col[:-4] + "_ts" if col.endswith("_abs") else col


def minutes_to_ts(series):
    s = pd.Series(series)
    out = IO_START + pd.to_timedelta(s.astype(float), unit="m")
    return out.dt.strftime("%Y-%m-%d %H:%M:%S").where(s.notna(), None)


def export_frame(df):
    """Internal integer-minute columns (*_abs) -> wall-clock strings (*_ts), Asia/Kolkata local time, second precision."""
    df = df.copy()
    for c in [c for c in df.columns if c.endswith("_abs")]:
        df[ts_name(c)] = minutes_to_ts(df[c]); df = df.drop(columns=[c])
    return df


def ts_to_minutes(series):
    s = pd.to_datetime(pd.Series(series))
    m = ((s - IO_START) / pd.Timedelta(minutes=1))
    return m.round().astype("Int64") if m.isna().any() else m.round().astype(np.int64)


def import_frame(df):
    for c in [c for c in df.columns if c.endswith("_ts") and c != "exec_ts"]:
        new = "ts_abs" if c == "ts" else c[:-3] + "_abs"
        df[new] = ts_to_minutes(df[c]); df = df.drop(columns=[c])
    if "ts" in df.columns:
        df["ts_abs"] = ts_to_minutes(df["ts"]); df = df.drop(columns=["ts"])
    return df


def _int_or_none(v):
    return None if pd.isna(v) else int(v)


def world_from_tables(uid, T):
    """T: dict of IMPORTED (minute-based) DataFrames for the tables below (all rows or just this user's). Returns a UserWorld with every log filled
    (including facts that lie in the future of any query time - the as-of functions are responsible for ignoring them)."""
    pr = T["user_preferences"]; pr = pr[pr.user_id == uid].iloc[0].to_dict()
    tk = T["tasks"]; tk = tk[tk.user_id == uid]
    tasks = []
    for r in tk.to_dict("records"):
        r["deadline_abs"] = _int_or_none(r["deadline_abs"]); r["created_abs"] = int(r["created_abs"]); r["available_from_abs"] = int(r["available_from_abs"]); tasks.append(r)
    av = T["user_availability"]; av = av[(av.user_id == uid) & (av.availability_type == "available")]
    ev = T["calendar_events"]; ev = ev[ev.user_id == uid]
    W = core.UserWorld(uid, pr, tasks, list(zip(av.start_abs.astype(int), av.end_abs.astype(int), av.known_from_abs.astype(int))),
                       list(zip(ev.start_abs.astype(int), ev.end_abs.astype(int), ev.created_abs.astype(int), ev.event_type)))
    dp = T["task_dependencies"]; dp = dp[dp.user_id == uid]; W.link_dependencies(list(zip(dp.task_id, dp.depends_on_task_id)))
    lf = T["task_lifecycle_events"]; lf = lf[lf.user_id == uid]
    for r in lf[lf.event_type == "completed"].itertuples(index=False):
        if r.task_id in W.tasks: W.tasks[r.task_id]["completed_abs"] = int(r.ts_abs)
    for r in lf[lf.event_type == "cancelled"].itertuples(index=False):
        if r.task_id in W.tasks: W.tasks[r.task_id]["cancelled_abs"] = int(r.ts_abs)
    it = T["user_interactions"]; it = it[(it.user_id == uid) & it.interaction_type.isin(["accepted", "rejected", "postponed"])]
    cd = T["recommendation_candidates"]; est = cd[cd.user_id == uid].set_index("candidate_id").remaining_est_minutes
    for r in it.sort_values(["ts_abs", "interaction_id"]).itertuples(index=False):
        tk_ = W.tasks[r.task_id]
        W.add_resp(dict(ts=int(r.ts_abs), task_id=r.task_id, cat=tk_["category_id"], domain=tk_["domain"], est=float(est.loc[r.candidate_id]), kind=r.interaction_type,
                        snooze_until=_int_or_none(r.snooze_until_abs)))
    ex = T["task_execution_history"]; ex = ex[ex.user_id == uid]
    for r in ex.sort_values("execution_id").itertuples(index=False):
        ns = r.outcome_status == "not_started"
        W.add_exec(dict(exec_id=r.execution_id, task_id=r.task_id, sched_ts=int(r.scheduled_abs), planned_start=int(r.planned_start_abs), sched_minutes=float(r.pre_planned_minutes),
                        status=r.outcome_status, start_ts=None if ns else int(r.outcome_actual_start_abs), end_ts=None if ns else int(r.outcome_actual_end_abs),
                        term_ts=int(r.planned_start_abs) + 1 if ns else int(r.outcome_actual_end_abs), active=float(r.outcome_active_minutes), planned=float(r.pre_planned_minutes),
                        completed=int(r.outcome_status == "completed"), interrupted=int(r.outcome_interrupted), progress_after=float(r.outcome_progress_after), domain=r.domain, cat=r.category_id))
    return W
