
# ==== SECTION: Shared core - policy constants, world container, point-in-time helpers ====
"""WorkToDo shared core (single source of truth).

The SIMULATOR (dataset generation), the OFFLINE FEATURE PIPELINE and the RECOMMENDATION ENGINE all import this module, so eligibility,
snooze handling, availability knowledge and every feature formula exist exactly once.

Time convention: all internal times are integer MINUTES since the simulation start (a Monday 00:00, Asia/Kolkata wall-clock).
Every function named *_asof only reads facts whose timestamp is <= the query time t.  A fact with an explicit knowledge timestamp
(availability `known_from`, calendar `created`, interaction `snooze_until`) is used only when that timestamp is <= t.
"""
import math
import numpy as np

CORE_VERSION = "worktodo-core-1.0"

POLICY = dict(
    ELIG_HORIZON_MIN=2880,            # eligibility 'free slot' look-ahead (48 h)
    FREE_DEADLINE_HORIZON_MIN=2880,   # free_minutes_before_deadline look-ahead (48 h, same free list as eligibility)
    LAST_DOMAIN_LOOKBACK_MIN=240,     # matches_last_domain: last attempt that ENDED within the last 4 h (confirmed against the pilot generator)
    DEADLINE_MARGIN_MIN=15,           # a task is 'deadline_passed' when deadline <= t + need + margin
    NEED_FLOOR_MIN=10,                # minimum usable slot for any task
    SESSION_MIN_FREE_MIN=20,          # a recommendation session needs at least this much free time starting now
    SNOOZE_FALLBACK_MIN=dict(postponed=1440, rejected=360),   # ONLY used if an action carries no explicit snooze_until
    REMAINING_FLOOR_MIN=10,           # remaining_est_minutes = max(floor, estimated * (1 - progress))
    PROGRESS_CAP=0.98,
    HIST=dict(accept_prior=0.4, accept_k=5.0, cat_k=3.0, comp_prior=0.6, comp_k=4.0,
              ratio_prior_log=0.18, ratio_k=3.0, intr_prior=0.2, intr_k=4.0),
    LEN_BUCKETS=[30, 90],             # remaining-minutes buckets: <=30, 31-89, >=90
)


class UserWorld:
    """Everything the SYSTEM could know about one user, as logged records.  Built identically by the simulator (appending while it
    runs) and by the engine (from the exported CSV tables).  Mutable logs are append-only; queries filter by time."""

    def __init__(self, uid, stated, tasks, av, ev):
        self.uid = uid
        self.stated = stated                       # dict: preferred_start_hour, preferred_session_minutes, favourite_domain_1/2 (static, as exported)
        self.tasks = {T["task_id"]: T for T in tasks}
        self.order = sorted(self.tasks, key=lambda k: (self.tasks[k]["created_abs"], k))
        for T in self.tasks.values():
            T.setdefault("preds", []); T.setdefault("succ", [])
            T.setdefault("completed_abs", None); T.setdefault("cancelled_abs", None)
        # availability: ONLY rows of type 'available' define usable time. Sorted by start, non-overlapping (validated).
        av = sorted(av, key=lambda r: r[0])
        self.av_s = np.array([r[0] for r in av], dtype=np.int64); self.av_e = np.array([r[1] for r in av], dtype=np.int64)
        self.av_k = np.array([r[2] for r in av], dtype=np.int64)
        ev = sorted(ev, key=lambda r: (r[0], r[1]))
        self.ev_s = np.array([r[0] for r in ev], dtype=np.int64); self.ev_e = np.array([r[1] for r in ev], dtype=np.int64)
        self.ev_c = np.array([r[2] for r in ev], dtype=np.int64)
        self.ev_t = np.array([r[3] for r in ev], dtype=object) if ev else np.zeros(0, dtype=object)
        self.resp = []     # dicts: ts, task_id, cat, domain, est, kind('accepted'|'rejected'|'postponed'), snooze_until (abs minutes or None)
        self.execs = []    # dicts: exec_id, task_id, sched_ts, planned_start, sched_minutes, status, start_ts, end_ts, term_ts, active, planned, completed, interrupted, domain, cat
        self._by_task_resp = {}
        self._by_task_exec = {}

    # ---- log appenders (used by the simulator and by the engine loader) ----
    def add_resp(self, r):
        self.resp.append(r); self._by_task_resp.setdefault(r["task_id"], []).append(r)

    def add_exec(self, x):
        self.execs.append(x); self._by_task_exec.setdefault(x["task_id"], []).append(x)

    def link_dependencies(self, pairs):
        """pairs = [(task_id, depends_on_task_id)]"""
        for a, b in pairs:
            if a in self.tasks and b in self.tasks:
                self.tasks[a]["preds"].append(b); self.tasks[b]["succ"].append(a)

# ==== SECTION: As-of task state, blocks, snooze ====
def completed_by(W, T, t):
    return T["completed_abs"] is not None and T["completed_abs"] <= t


def cancelled_by(W, T, t):
    return T["cancelled_abs"] is not None and T["cancelled_abs"] <= t


def exec_terminal_ts(x):
    return x["end_ts"] if x["status"] != "not_started" else x["term_ts"]


def busy_asof(W, T, t):
    """Task has a scheduled / running attempt at t: scheduled event <= t and its terminal event (attempt_end / not_started) is after t."""
    for x in W._by_task_exec.get(T["task_id"], ()):
        if x["sched_ts"] <= t < exec_terminal_ts(x):
            return True
    return False


def asof_blocks(W, t):
    """The user's own work blocks as the SYSTEM knows them at t. Finished attempts: actual (start, end). Scheduled or running attempts:
    the planned window (planned_start, planned_start + sched_minutes); a running attempt is at least blocked up to t+1. Never uses a
    terminal time that lies after t."""
    out = []
    for x in W.execs:
        if x["sched_ts"] > t:
            continue
        pw = (x["planned_start"], x["planned_start"] + int(x["sched_minutes"]))
        if x["status"] == "not_started":
            if x["term_ts"] > t:
                out.append(pw)
        elif x["end_ts"] <= t:
            out.append((x["start_ts"], x["end_ts"]))
        elif x["start_ts"] <= t:
            out.append((x["start_ts"], max(pw[1], t + 1)))
        else:
            out.append(pw)
    return out


def snooze_until_asof(W, T, t):
    """Latest snooze_until among this task's postponed / rejected responses with ts <= t (explicit value logged with each action)."""
    best = -10 ** 9
    for r in W._by_task_resp.get(T["task_id"], ()):
        if r["ts"] <= t and r["kind"] in ("postponed", "rejected"):
            su = r["snooze_until"]
            if su is None:
                su = r["ts"] + POLICY["SNOOZE_FALLBACK_MIN"][r["kind"]]
            best = max(best, su)
    return best


def progress_asof(W, T, t):
    if completed_by(W, T, t):
        return 1.0
    p = 0.0
    for x in W._by_task_exec.get(T["task_id"], ()):
        if x["status"] != "not_started" and x["end_ts"] <= t:
            p = max(p, x["progress_after"])
    return min(POLICY["PROGRESS_CAP"], p)


def remaining_est(W, T, t):
    return max(float(POLICY["REMAINING_FLOOR_MIN"]), T["estimated_minutes"] * (1.0 - progress_asof(W, T, t)))


def n_postponements_asof(W, T, t):
    return sum(1 for r in W._by_task_resp.get(T["task_id"], ()) if r["ts"] <= t and r["kind"] == "postponed")


def n_rejections_asof(W, T, t):
    return sum(1 for r in W._by_task_resp.get(T["task_id"], ()) if r["ts"] <= t and r["kind"] == "rejected")


def n_prior_attempts_asof(W, T, t):
    return sum(1 for x in W._by_task_exec.get(T["task_id"], ()) if x["status"] != "not_started" and x["end_ts"] <= t)


def open_counts(W, t):
    n_open = n_over = 0
    for tid in W.order:
        T = W.tasks[tid]
        if T["created_abs"] > t:
            break
        if completed_by(W, T, t) or cancelled_by(W, T, t):
            continue
        n_open += 1
        if T["deadline_abs"] is not None and T["deadline_abs"] < t:
            n_over += 1
    return n_open, n_over

# ==== SECTION: Availability and free time (known_from applied) ====
_SAME = object()


def free_intervals(W, t0, t1, known_at, blocks, av_known_at=_SAME):
    """Free time inside [t0, t1): inside 'available' segments whose known_from <= known_at, minus calendar events created <= known_at,
    minus the supplied work blocks. known_at=None means WORLD TRUTH (all segments, all events) and is used only by the simulator's world
    mechanics. Segments are non-overlapping, so no time is double-counted; overlapping busy items are merged by the sweep."""
    t0, t1 = int(t0), int(t1)
    if av_known_at is _SAME:
        av_known_at = known_at                 # availability knowledge follows the same clock unless the caller (world mechanics) overrides it
    s, e, k = W.av_s, W.av_e, W.av_k
    i0, i1 = int(np.searchsorted(e, t0, side="right")), int(np.searchsorted(s, t1, side="left"))
    j0, j1 = int(np.searchsorted(W.ev_e, t0, side="right")), int(np.searchsorted(W.ev_s, t1, side="left"))
    if known_at is None:
        busy = [(int(W.ev_s[j]), int(W.ev_e[j])) for j in range(j0, j1)]
    else:
        busy = [(int(W.ev_s[j]), int(W.ev_e[j])) for j in range(j0, j1) if W.ev_c[j] <= known_at]
    busy += [(int(a), int(b)) for (a, b) in blocks if b > t0 and a < t1]
    busy.sort()
    segs = []
    for q in range(i0, i1):
        if av_known_at is not None and k[q] > av_known_at:
            continue
        segs.append((max(int(s[q]), t0), min(int(e[q]), t1)))
    segs.sort(); merged = []
    for a, b in segs:                                  # merge overlapping availability so no minute is ever counted twice
        if merged and a <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    out = []
    for (a, b) in merged:
        cur = a
        for (x, y) in busy:
            if y <= cur or x >= b:
                continue
            if x > cur:
                out.append((cur, x))
            cur = max(cur, y)
            if cur >= b:
                break
        if cur < b:
            out.append((cur, b))
    return out


def session_free_list(W, t):
    """Free intervals from t to t+ELIG_HORIZON as the system knows them at t (the list used for eligibility and for the deadline-free-time feature)."""
    return free_intervals(W, t, t + POLICY["ELIG_HORIZON_MIN"], t, asof_blocks(W, t))


def free_before_deadline(fl, t, dl):
    """Free minutes inside the shared 48 h free list, clipped to the task's deadline."""
    hi = min(int(dl), t + POLICY["FREE_DEADLINE_HORIZON_MIN"])
    return int(sum(max(0, min(b, hi) - a) for (a, b) in fl if a < hi))

# ==== SECTION: Eligibility (one policy, explicit reason for every exclusion) ====
ELIGIBILITY_RULES = [   # evaluated in this order for every OPEN task (created, not completed, not cancelled); the first failing rule is the reason
    ("not_available_yet", "available_from > t"),
    ("in_progress_or_scheduled", "a scheduled or running attempt exists at t"),
    ("snoozed", "latest explicit snooze_until of a postponed/rejected response > t"),
    ("deadline_passed", "deadline <= t + need + margin, need = max(floor, min(min_session_minutes, estimated_minutes))"),
    ("blocked_by_dependency", "a prerequisite is not completed by t"),
    ("no_free_slot", "no known free interval of length >= need that also ends before the deadline within the 48 h horizon"),
]
EXCLUSION_REASONS = [r for r, _ in ELIGIBILITY_RULES]


def need_minutes(T):
    return int(max(POLICY["NEED_FLOOR_MIN"], min(T["min_session_minutes"], T["estimated_minutes"])))


def eligibility_decision(W, T, t, fl):
    """Return None if eligible, else the exclusion reason. T must be open at t."""
    if T["available_from_abs"] > t:
        return "not_available_yet"
    if busy_asof(W, T, t):
        return "in_progress_or_scheduled"
    if snooze_until_asof(W, T, t) > t:
        return "snoozed"
    dl = T["deadline_abs"]; need = need_minutes(T)
    if dl is not None and dl <= t + need + POLICY["DEADLINE_MARGIN_MIN"]:
        return "deadline_passed"
    for pid in T["preds"]:
        if not completed_by(W, W.tasks[pid], t):
            return "blocked_by_dependency"
    if not any((b - a) >= need and (dl is None or a + need <= dl) for (a, b) in fl):
        return "no_free_slot"
    return None


def eligible_tasks(W, t, fl=None):
    """Returns (eligible task dicts in creation order, exclusions=[(task_id, reason)] for every other OPEN task, counts)."""
    if fl is None:
        fl = session_free_list(W, t)
    out, excl, counts = [], [], {r: 0 for r in EXCLUSION_REASONS}
    counts["open"] = 0
    for tid in W.order:
        T = W.tasks[tid]
        if T["created_abs"] > t:
            break
        if completed_by(W, T, t) or cancelled_by(W, T, t):
            continue
        counts["open"] += 1
        why = eligibility_decision(W, T, t, fl)
        if why is None:
            out.append(T)
        else:
            excl.append((tid, why)); counts[why] += 1
    return out, excl, counts

# ==== SECTION: Point-in-time user history ====
class SessionHistory:
    """History summaries as of t. Computed once per (user, t) and shared by all candidates of the session."""

    def __init__(self, W, t):
        H = POLICY["HIST"]
        self.t = t
        self.resp = [r for r in W.resp if r["ts"] <= t]
        self.n_resp = len(self.resp)
        acc = sum(1 for r in self.resp if r["kind"] == "accepted")
        self.base_accept = (acc + H["accept_prior"] * H["accept_k"]) / (self.n_resp + H["accept_k"])
        ex = [x for x in W.execs if x["status"] != "not_started" and x["end_ts"] <= t]
        ex.sort(key=lambda x: (x["end_ts"], x["start_ts"], x["exec_id"]))
        self.execs = ex
        n = len(ex); self.n_attempts = n
        self.completion_rate = (sum(x["completed"] for x in ex) + H["comp_prior"] * H["comp_k"]) / (n + H["comp_k"])
        terms = [math.log(max(x["active"], 1.0) / x["planned"]) for x in ex if x["completed"] and x["planned"] > 0]
        self.actual_vs_planned = math.exp((sum(terms) + H["ratio_prior_log"] * H["ratio_k"]) / (len(terms) + H["ratio_k"]))
        self.interrupt_rate = (sum(x["interrupted"] for x in ex) + H["intr_prior"] * H["intr_k"]) / (n + H["intr_k"])
        lb = POLICY["LEN_BUCKETS"]
        self._len = lambda m: 0 if m <= lb[0] else (1 if m < lb[1] else 2)

    def _shrunk(self, sub):
        k = POLICY["HIST"]["cat_k"]
        return (sum(1 for r in sub if r["kind"] == "accepted") + self.base_accept * k) / (len(sub) + k), len(sub)

    def cat_accept(self, cat_id):
        return self._shrunk([r for r in self.resp if r["cat"] == cat_id])

    def domain_accept(self, dom):
        return self._shrunk([r for r in self.resp if r["domain"] == dom])[0]

    def len_accept(self, rem_minutes):
        b = self._len(rem_minutes)
        return self._shrunk([r for r in self.resp if self._len(r["est"]) == b])[0]

    def last_domain(self, within):
        """Domain of the most recent started attempt that ENDED within the last `within` minutes (None if none)."""
        for x in reversed(self.execs):
            if self.t - x["end_ts"] <= within:
                return x["domain"]
            break
        return None

    def minutes_worked_today(self):
        d0 = (self.t // 1440) * 1440
        return float(sum(x["active"] for x in self.execs if x["start_ts"] >= d0))


def circular_hour_gap(hour, pref_hour):
    if pref_hour is None or (isinstance(pref_hour, float) and math.isnan(pref_hour)):
        return float("nan")                      # not applicable: no stated preference
    d = abs(float(hour) - float(pref_hour)) % 24.0
    return min(d, 24.0 - d)

# ==== SECTION: Session context and candidate features (authoritative formulas) ====
def session_context(W, t, fl=None):
    if fl is None:
        fl = session_free_list(W, t)
    hist = SessionHistory(W, t)
    n_open, n_over = open_counts(W, t)
    hour = (t % 1440) / 60.0
    wd = (t // 1440) % 7                       # START is a Monday -> weekday index
    free_now = (fl[0][1] - t) if (fl and fl[0][0] == t) else 0
    return dict(t=t, fl=fl, hist=hist, session_hour=round(hour, 2), session_weekday=int(wd), is_weekend=int(wd >= 5),
                free_minutes_now=int(free_now), workload_open_tasks=int(n_open), n_overdue_open=int(n_over),
                minutes_worked_today=round(hist.minutes_worked_today(), 1), last_domain=hist.last_domain(POLICY["LAST_DOMAIN_LOOKBACK_MIN"]))


def candidate_features(W, T, ctx):
    """All observable candidate features for task T at ctx['t'] (formulas documented in FEATURE_DEFS)."""
    t, hist, fl = ctx["t"], ctx["hist"], ctx["fl"]
    st = W.stated
    rem = remaining_est(W, T, t)
    dl = T["deadline_abs"]
    htd = None if dl is None else (dl - t) / 60.0
    cat_rate, cat_n = hist.cat_accept(T["category_id"])
    f = dict(category_id=T["category_id"], domain=T["domain"], priority=T["priority"], importance=T["importance"], complexity=T["complexity"],
             estimated_minutes=T["estimated_minutes"], splittable=T["splittable"], min_session_minutes=T["min_session_minutes"],
             has_deadline=int(dl is not None), deadline_type=T["deadline_type"],
             hours_to_deadline=None if htd is None else round(htd, 2),
             task_age_hours=round((t - T["created_abs"]) / 60.0, 1), hours_since_available=round((t - T["available_from_abs"]) / 60.0, 1),
             remaining_est_minutes=round(rem, 1), logged_progress_frac=round(progress_asof(W, T, t), 3),
             n_postponements=n_postponements_asof(W, T, t), n_rejections=n_rejections_asof(W, T, t), n_prior_attempts=n_prior_attempts_asof(W, T, t),
             n_prerequisites=len(T["preds"]),
             n_open_dependents=sum(1 for sid in T["succ"] if W.tasks[sid]["created_abs"] <= t and not completed_by(W, W.tasks[sid], t) and not cancelled_by(W, W.tasks[sid], t)),
             slack_ratio=None if htd is None else round((htd * 60 - rem) / rem, 3),
             fits_in_current_slot=int(rem <= ctx["free_minutes_now"]),
             is_favourite_domain=int(T["domain"] in (st.get("favourite_domain_1"), st.get("favourite_domain_2"))),
             pref_hour_gap=round(circular_hour_gap(ctx["session_hour"], st.get("preferred_start_hour")), 2),
             matches_last_domain=int(ctx["last_domain"] is not None and ctx["last_domain"] == T["domain"]),
             est_vs_pref_session_ratio=round(rem / float(st["preferred_session_minutes"]), 3),
             free_minutes_before_deadline=None if dl is None else free_before_deadline(fl, t, dl),
             workload_due_before_minutes=None if dl is None else round(sum(
                 remaining_est(W, O, t) for O in W.tasks.values()
                 if O is not T and O["created_abs"] <= t and O["deadline_abs"] is not None and t < O["deadline_abs"] <= dl
                 and not completed_by(W, O, t) and not cancelled_by(W, O, t)), 1),
             user_hist_n_responses=hist.n_resp, user_hist_accept_rate=round(hist.base_accept, 4),
             user_cat_n_responses=cat_n, user_cat_accept_rate=round(cat_rate, 4),
             user_domain_accept_rate=round(hist.domain_accept(T["domain"]), 4), user_len_accept_rate=round(hist.len_accept(rem), 4),
             user_hist_n_attempts=hist.n_attempts, user_hist_completion_rate=round(hist.completion_rate, 4),
             user_hist_actual_vs_planned=round(hist.actual_vs_planned, 4), user_hist_interrupt_rate=round(hist.interrupt_rate, 4))
    last_resp = [r["ts"] for r in W._by_task_resp.get(T["task_id"], ()) if r["ts"] <= t]
    f["hours_since_last_response"] = None if not last_resp else round((t - max(last_resp)) / 60.0, 2)
    return f


CAND_FEATURE_NAMES = ["category_id", "domain", "priority", "importance", "complexity", "estimated_minutes", "splittable", "min_session_minutes",
                      "has_deadline", "deadline_type", "hours_to_deadline", "task_age_hours", "hours_since_available", "remaining_est_minutes",
                      "logged_progress_frac", "n_postponements", "n_rejections", "hours_since_last_response", "n_prior_attempts", "n_prerequisites",
                      "n_open_dependents", "slack_ratio", "fits_in_current_slot", "is_favourite_domain", "pref_hour_gap", "matches_last_domain",
                      "est_vs_pref_session_ratio", "free_minutes_before_deadline", "workload_due_before_minutes", "user_hist_n_responses",
                      "user_hist_accept_rate", "user_cat_n_responses", "user_cat_accept_rate", "user_domain_accept_rate", "user_len_accept_rate",
                      "user_hist_n_attempts", "user_hist_completion_rate", "user_hist_actual_vs_planned", "user_hist_interrupt_rate"]
SESSION_FEATURE_NAMES = ["session_hour", "session_weekday", "is_weekend", "free_minutes_now", "workload_open_tasks", "n_overdue_open", "minutes_worked_today"]
# features that are legitimately 'not applicable' (missing) and the condition under which they must be missing (None => never missing)
NA_RULES = dict(hours_to_deadline="has_deadline==0", slack_ratio="has_deadline==0", free_minutes_before_deadline="has_deadline==0",
                workload_due_before_minutes="has_deadline==0", hours_since_last_response="n_postponements+n_rejections==0 and user_cat_n_responses==0 or no response yet for this task")

# ==== SECTION: Pre-start (interruption / duration) features - shared by the simulator and the engine ====
def pre_start_features(W, T, decision_t, start_t, planned):
    """Features known when an attempt is SCHEDULED: every fact used has timestamp <= decision_t. Only calendar-derived fields (hour, weekday, time to
    deadline, start delay, the free slot starting at start_t) refer to the planned start time start_t. `planned` = minutes the user plans to work."""
    decision_t, start_t = int(decision_t), int(start_t)
    hist = SessionHistory(W, decision_t)
    f0 = progress_asof(W, T, decision_t); est_rem = max(float(POLICY["REMAINING_FLOOR_MIN"]), T["estimated_minutes"] * (1 - f0))
    n_open, n_over = open_counts(W, decision_t); hour = (start_t % 1440) / 60.0; dl = T["deadline_abs"]
    d0 = (start_t // 1440) * 1440; worked = float(sum(x["active"] for x in hist.execs if x["start_ts"] >= d0))
    htd = None if dl is None else (dl - start_t) / 60.0
    prior_cat = sum(1 for x in hist.execs if x["cat"] == T["category_id"] and x["completed"])
    last_dom = hist.last_domain(POLICY["LAST_DOMAIN_LOOKBACK_MIN"])
    kfl = free_intervals(W, start_t, start_t + 720, decision_t, asof_blocks(W, decision_t))
    return dict(pre_hour=round(hour, 2), pre_weekday=int((start_t // 1440) % 7), pre_minutes_worked_today=round(worked, 1), pre_fatigue_level=round(min(1.0, worked / 360.0), 3),
                pre_free_minutes_in_slot=int(kfl[0][1] - start_t) if (kfl and kfl[0][0] == start_t) else 0, pre_planned_minutes=round(float(planned), 1),
                pre_estimated_remaining_minutes=round(est_rem, 1), pre_progress_before=round(f0, 3), pre_hours_to_deadline=None if htd is None else round(htd, 2),
                pre_slack_ratio=None if htd is None else round((htd * 60 - est_rem) / est_rem, 3), pre_workload_open_tasks=n_open, pre_n_overdue_open=n_over,
                pre_known_events_next_3h=int(((W.ev_s >= start_t) & (W.ev_s < start_t + 180) & (W.ev_c <= decision_t)).sum()),
                pre_n_prior_attempts_task=n_prior_attempts_asof(W, T, decision_t), pre_category_familiarity=prior_cat,
                pre_last_domain_same=int(last_dom is not None and last_dom == T["domain"]), pre_start_delay_minutes=int(start_t - decision_t),
                pre_user_hist_completion_rate=round(hist.completion_rate, 4), pre_user_hist_actual_vs_planned=round(hist.actual_vs_planned, 4),
                pre_user_hist_interrupt_rate=round(hist.interrupt_rate, 4), pre_user_hist_n_attempts=hist.n_attempts)
