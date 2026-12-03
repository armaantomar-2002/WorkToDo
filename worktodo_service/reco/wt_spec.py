
# ==== SECTION: Authoritative specification - feature definitions, objective/label specifications, column policies ====
"""ONE specification used by the generator, validator, trainer and engine. feature_spec.json is generated from these dictionaries."""
import json

SPEC_VERSION = "feature-spec-2.0"
F = lambda dtype, kind, na, desc, formula=None, requires="always": dict(dtype=dtype, kind=kind, na_policy=na, description=desc, formula=formula, available=requires)
NOT_NA = "never missing"
FEATURE_DEFS = {
 "category_id": F("str", "categorical", NOT_NA, "Task category (38 categories, 12 domains)."),
 "domain": F("str", "categorical", NOT_NA, "Task domain (12 domains)."),
 "priority": F("int", "ordinal", NOT_NA, "User-set priority 1 (low) .. 5 (high)."),
 "importance": F("int", "ordinal", NOT_NA, "User-set importance 1..5."),
 "complexity": F("int", "ordinal", NOT_NA, "Task complexity 1..5."),
 "estimated_minutes": F("int", "numeric", NOT_NA, "User estimate of total active minutes (user estimates are biased; see user_hist_actual_vs_planned)."),
 "splittable": F("int", "binary", NOT_NA, "1 if the task can be done in several sessions."),
 "min_session_minutes": F("int", "numeric", NOT_NA, "Smallest useful session for this task."),
 "has_deadline": F("int", "binary", NOT_NA, "1 if the task has a deadline."),
 "deadline_type": F("str", "categorical", NOT_NA, "'hard', 'soft' or 'none' (explicit category, not missing)."),
 "hours_to_deadline": F("float", "numeric", "NaN iff has_deadline==0 (not applicable; model sees has_deadline flag)", "(deadline - t) / 60; negative when overdue.", "(deadline_abs - t)/60"),
 "task_age_hours": F("float", "numeric", NOT_NA, "(t - created)/60.", "(t - created_abs)/60"),
 "hours_since_available": F("float", "numeric", NOT_NA, "(t - available_from)/60 (>= 0 for eligible tasks).", "(t - available_from_abs)/60"),
 "remaining_est_minutes": F("float", "numeric", NOT_NA, "max(10, estimated_minutes * (1 - logged_progress_frac)).", "max(REMAINING_FLOOR_MIN, estimated_minutes*(1-progress_asof))"),
 "logged_progress_frac": F("float", "numeric", NOT_NA, "Sum-free progress: max progress_after over attempts that ENDED by t (capped at 0.98).", "min(0.98, max(progress_after of attempts with end_ts<=t))"),
 "n_postponements": F("int", "count", NOT_NA, "Postpone responses on this task with ts <= t."),
 "n_rejections": F("int", "count", NOT_NA, "Reject responses on this task with ts <= t."),
 "hours_since_last_response": F("float", "numeric", "NaN iff the task has no earlier response (explicit not-applicable)", "(t - latest response ts on this task)/60.", "(t - max(resp.ts<=t))/60"),
 "n_prior_attempts": F("int", "count", NOT_NA, "Started attempts on this task that ended by t."),
 "n_prerequisites": F("int", "count", NOT_NA, "Number of prerequisite tasks."),
 "n_open_dependents": F("int", "count", NOT_NA, "Dependents created by t and not completed/cancelled by t."),
 "slack_ratio": F("float", "numeric", "NaN iff has_deadline==0", "(minutes to deadline - remaining_est)/remaining_est.", "(hours_to_deadline*60 - remaining_est_minutes)/remaining_est_minutes"),
 "fits_in_current_slot": F("int", "binary", NOT_NA, "remaining_est <= free minutes starting now.", "remaining_est_minutes <= free_minutes_now"),
 "is_favourite_domain": F("int", "binary", NOT_NA, "Domain equals one of the user's STATED favourite domains."),
 "pref_hour_gap": F("float", "numeric", "NaN iff the user has no stated preferred_start_hour (all synthetic users have one; policy documented for live users)", "Circular 24 h distance between session hour and STATED preferred start hour (range 0..12).", "min(|h-p| mod 24, 24-|h-p| mod 24)"),
 "matches_last_domain": F("int", "binary", NOT_NA, "1 iff the most recent started attempt ENDED within the last 240 min (4 h) and had the same domain as this task (pilot rule, kept unchanged); 0 when there is no such attempt.", "last_attempt.end_ts>=t-240 and last_attempt.domain==domain"),
 "est_vs_pref_session_ratio": F("float", "numeric", NOT_NA, "remaining_est / stated preferred_session_minutes.", "remaining_est_minutes / preferred_session_minutes"),
 "free_minutes_before_deadline": F("float", "numeric", "NaN iff has_deadline==0", "Known free minutes within the shared 48 h free list (availability with known_from<=t, calendar events with created<=t, as-of work blocks), clipped to the deadline. Single list, intervals non-overlapping: nothing is double counted.", "sum(free intervals in [t, min(deadline, t+2880)))"),
 "workload_due_before_minutes": F("float", "numeric", "NaN iff has_deadline==0", "Sum of remaining_est of OTHER open tasks whose deadline lies in (t, this deadline].", "sum(remaining_est(O)) for O.deadline in (t, deadline]"),
 "user_hist_n_responses": F("int", "count", "0 for cold-start users (explicit)", "Responses (accept/reject/postpone) by this user with ts <= t."),
 "user_hist_accept_rate": F("float", "numeric", "Bayesian prior 0.4 (k=5) when no history", "Shrunk accept rate: (accepted + 0.4*5)/(n + 5).", "(acc+prior*k)/(n+k)"),
 "user_cat_n_responses": F("int", "count", "0 when none (explicit)", "Responses on this category with ts <= t."),
 "user_cat_accept_rate": F("float", "numeric", "shrinks to user_hist_accept_rate (k=3)", "(accepted_cat + base*3)/(n_cat+3).", "(acc_c+base*k)/(n_c+k)"),
 "user_domain_accept_rate": F("float", "numeric", "shrinks to user_hist_accept_rate (k=3)", "Same, per domain."),
 "user_len_accept_rate": F("float", "numeric", "shrinks to user_hist_accept_rate (k=3)", "Same, per remaining-minutes bucket (<=30, 31-89, >=90)."),
 "user_hist_n_attempts": F("int", "count", "0 for cold-start (explicit)", "Started attempts that ended by t."),
 "user_hist_completion_rate": F("float", "numeric", "prior 0.6 (k=4)", "(completed attempts + 0.6*4)/(n+4).", "(sum completed + prior*k)/(n+k)"),
 "user_hist_actual_vs_planned": F("float", "numeric", "prior ratio exp(0.18) (k=3)", "Geometric shrunk mean of active_minutes / planned_minutes over COMPLETED attempts ended by t (planned = the attempt's planned minutes, identical in training and live).", "exp((sum ln(max(active,1)/planned) + 0.18*3)/(n_completed+3))"),
 "user_hist_interrupt_rate": F("float", "numeric", "prior 0.2 (k=4)", "(interrupted attempts + 0.2*4)/(n+4).", "(sum interrupted + prior*k)/(n+k)"),
}
SESSION_FEATURE_DEFS = {
 "session_hour": F("float", "numeric", NOT_NA, "Local hour of day of the session (0..24)."), "session_weekday": F("int", "ordinal", NOT_NA, "0=Monday..6=Sunday."),
 "is_weekend": F("int", "binary", NOT_NA, "weekday>=5"), "free_minutes_now": F("int", "numeric", NOT_NA, "Known free minutes starting exactly at t (0 not possible for a session: >=20)."),
 "workload_open_tasks": F("int", "count", NOT_NA, "Open (created, not completed/cancelled) tasks at t."), "n_overdue_open": F("int", "count", NOT_NA, "Open tasks past their deadline."),
 "minutes_worked_today": F("float", "numeric", NOT_NA, "Active minutes in attempts that STARTED today (calendar day) and ENDED by t."),
}
EXECUTION_FEATURES = ["pre_hour", "pre_weekday", "pre_minutes_worked_today", "pre_fatigue_level", "pre_free_minutes_in_slot", "pre_planned_minutes", "pre_estimated_remaining_minutes",
                      "pre_progress_before", "pre_hours_to_deadline", "pre_slack_ratio", "pre_workload_open_tasks", "pre_n_overdue_open", "pre_known_events_next_3h",
                      "pre_n_prior_attempts_task", "pre_category_familiarity", "pre_last_domain_same", "pre_start_delay_minutes", "pre_user_hist_completion_rate",
                      "pre_user_hist_actual_vs_planned", "pre_user_hist_interrupt_rate", "pre_user_hist_n_attempts", "category_id", "domain", "complexity", "estimated_minutes", "splittable", "origin"]
# outcome-side columns that must NEVER be input features for ANY objective
FORBIDDEN_FEATURE_COLUMNS = ["relevance_grade", "label_value", "label_detail", "outcome_status", "outcome_active_minutes", "outcome_elapsed_minutes", "outcome_interrupted", "outcome_n_interruptions",
                             "outcome_interruption_causes", "outcome_first_interruption_after_min", "outcome_pause_minutes", "outcome_progress_after", "outcome_not_started_reason",
                             "outcome_actual_start_ts", "outcome_actual_end_ts", "target_a_chosen", "user_id", "user_index", "candidate_id", "session_id", "task_id", "execution_id", "snapshot_id", "pair_id",
                             "hidden_feasible", "latent_suitability", "accept_prob", "accept_utility", "true_total_minutes", "interest"]
LOG_POLICY_COLUMNS = ["exposure_arm", "propensity", "is_shown", "shown_rank"]     # logged exposure policy: never inputs to ranking/feasibility/completion; rank is the only allowed position signal for the position-aware acceptance variant

OBJECTIVES = {
 "task_ranking": dict(unit="candidate (every eligible candidate of a session, exposed or not)", target="graded relevance 0-3 (label_value)", prediction_time="session time t",
     label_definition="Relevance grade of a candidate = number of thresholds (0.40, 0.50, 0.60) passed by the user's hidden multi-factor suitability plus judge noise. Relevance is separate from acceptance; it is simulated for EVERY eligible candidate.",
     horizon="none (instant)", maturity="always matured", censoring="none", exclusions="tasks excluded by the eligibility policy are not candidates",
     features="candidate features + session features (no log-policy columns, no rank)", metrics=["NDCG@5", "NDCG@10", "Recall@5 (grade>=2)", "MRR (first grade>=2)"], baselines=["random", "earliest_deadline_first", "priority_importance", "urgency_x_priority", "shown_rank (logged exposure)"], grouping="session"),
 "acceptance_prediction": dict(unit="exposed candidate", target="1 if accepted, 0 if rejected / postponed / matured no-response", prediction_time="session time t",
     label_definition="Last action on the candidate within the no-response window (24 h). Accepted=1; rejected, postponed and no_response=0.", horizon="24 h", maturity="written only if t+24 h <= end of data",
     censoring="none after maturity", exclusions="only candidates actually shown (is_shown==1); unexposed candidates have no acceptance label", features="candidate + session features (+ shown_rank only in the position-aware variant)",
     metrics=["ROC-AUC", "PR-AUC", "Brier", "ECE", "log-loss"], baselines=["base rate", "shown_rank", "user accept-rate history"], grouping="session / user"),
 "task_completion": dict(unit="eligible candidate", target="1 if the task is completed within 7 days of the session", prediction_time="session time t",
     label_definition="Completion event of the task within (t, t+7d]. Cancelled-within-horizon = 0 (own detail category).", horizon="7 days", maturity="written only if t+7d <= end of data", censoring="none after maturity",
     exclusions="candidates whose horizon extends beyond data end are unlabeled", features="candidate + session features", metrics=["ROC-AUC", "PR-AUC", "Brier", "ECE"], baselines=["base rate", "user completion history", "slack_ratio"], grouping="user"),
 "duration_prediction": dict(unit="task (first started attempt)", target="total active minutes to complete the task", prediction_time="start of the first attempt",
     label_definition="Sum of active minutes over all attempts of a task that was COMPLETED. Tasks never completed are right-censored (duration_censored_aux; lower bound) and are not used as exact labels.",
     horizon="until completion", maturity="completion time", censoring="right-censored tasks kept in duration_censored_aux; never silently dropped", exclusions="uncompleted tasks (censored)",
     features="task features at first start", metrics=["MAE", "RMSE", "R2", "error by duration bucket", "bias"], baselines=["user estimate", "median ratio x estimate"], grouping="user"),
 "deadline_feasibility": dict(unit="eligible candidate with a deadline", target="1 if the oracle says the remaining TRUE effort + earlier-due work fits the REAL free time", prediction_time="session time t",
     label_definition="Oracle truth (hidden true effort, real free time including later-created events, per-day usable budget) used ONLY to build the target; never a feature. Independent of the user's choices.",
     horizon="until deadline", maturity="deadline reached", censoring="candidates withdrawn before the deadline are unlabeled", exclusions="tasks without a deadline", features="candidate + session features",
     metrics=["ROC-AUC", "PR-AUC", "Brier", "ECE", "balanced accuracy"], baselines=["slack_ratio threshold", "base rate"], grouping="user", usefulness_rule="useful only if it beats the slack-ratio baseline on validation AND test"),
 "user_preference_learning": dict(unit="family A: user snapshot; family B: pair of exposed candidates", target="A: behaviour in the NEXT 28 days; B: which of two shown candidates was accepted", prediction_time="A: snapshot time; B: session time",
     label_definition="A: from the trailing 56 days of ENDED attempts predict the next 28 days (median start hour, morning share, short-task share, top-domain unchanged, preference changed). B: pairs (accepted vs viewed-not-accepted) in one session.",
     horizon="A: 28 days; B: instant", maturity="A: t0+28d <= end", censoring="A: targets exist only with >= 4 attempts in the forward window", exclusions="A: snapshots with <3 past attempts", features="A: snapshot history + stated prefs; B: both candidates' features",
     metrics=["A: MAE / AUC / accuracy vs persistence", "B: pairwise AUC / accuracy"], baselines=["A: persistence (last-window value) and stated preference", "B: lower shown rank, base rate"], grouping="user"),
 "interruption_risk": dict(unit="started attempt", target="1 if the attempt was interrupted", prediction_time="scheduled start of the attempt (pre-start information only)",
     label_definition="Attempt had at least one interruption (calendar conflict, family, distraction, fatigue, hidden event ...).", horizon="attempt end", maturity="attempt end", censoring="none", exclusions="attempts that never started",
     features="pre_* fields known at the start (no outcome fields)", metrics=["ROC-AUC", "PR-AUC", "Brier", "ECE"], baselines=["base rate", "user interrupt-rate history"], grouping="user"),
}


def feature_spec_dict(table_columns=None):
    return dict(spec_version=SPEC_VERSION, core_version=None, time_convention="all *_ts columns are Asia/Kolkata wall-clock local times (naive, second precision); internally integer minutes since the Monday start date",
                candidate_features=FEATURE_DEFS, session_features=SESSION_FEATURE_DEFS, execution_features=EXECUTION_FEATURES, forbidden_feature_columns=FORBIDDEN_FEATURE_COLUMNS,
                logged_policy_columns=LOG_POLICY_COLUMNS, objectives=OBJECTIVES, eligibility_rules=None, policy=None, tables=table_columns)
