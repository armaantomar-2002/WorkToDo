# ML integration (v2)

Node → Python is one call, `POST {ML_SERVICE_URL}/v2/rank`, made when the user presses **Replan** (or the first time the Recommendations page opens). The wire format is in `docs/API.md` ("Python ranking service").

- Python returns only a **score** (plus a short reason) per open task. It never sees the database and never schedules.
- Node's planner (`src/modules/scheduler/planner.js`) enforces the hard rules: fixed tasks are locked, nothing overlaps, windows and strict deadlines are respected, non-splittable tasks get one contiguous slot. It orders work by score but never edits a score.
- Inputs are task details only. History personalisation is off (the adapter sends an empty history and a neutral complexity of 3); priority is sent as 1/3/4/5 for Low/Medium/High/Critical. Tasks without a category are scored as category 22 ("Errand").
- Failure: if the service is down, times out (default 45 s, one retry for a cold start) or returns a bad response, the plan is still built from priority and deadline; the response carries `rankingSource: "fallback"` and a `warning`, and the Recommendations page shows it.
- Accept / edit / drop are stored in `PlanFeedback` for future use. Nothing reads them for ranking.
