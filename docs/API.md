# API reference (base `/api/v1`)

All DB-backed routes require `Authorization: Bearer <access token>` except the public auth routes. State-changing requests must send `X-Requested-With: WorkToDo` (CSRF guard). Errors: `{ "error": "<code>", "message": "...", "errors": [{ "field", "message" }] }`.

| Method | Path | Purpose |
|---|---|---|
| POST | /auth/register, /auth/login | Create account / sign in (returns user + access token; sets refresh cookie) |
| POST | /auth/refresh | Rotate refresh cookie, new access token (`401 refresh_race` if another tab just rotated) |
| POST | /auth/logout | Revoke this session family, clear cookie |
| GET | /auth/me | Current user |
| POST | /auth/change-password | Requires current password; signs out other devices |
| POST | /auth/forgot-password, /auth/reset-password | Non-enumerating reset flow (see EMAIL.md) |
| GET / DELETE | /auth/sessions, /auth/sessions/:id | List devices / revoke one or all others |
| GET / PATCH | /users/me | Profile (`fullName`, `profession`: student\|employee\|business\|freelancer\|other; email change needs `currentPassword`) |
| GET / PATCH | /users/preferences | Energy, focus, period, theme, notification, time zone |
| GET / POST | /tasks | List (search, status, priority (`importance`), sort, page) / create. A task is **fixed** (`kind:'fixed'` + `fixedTime{startAt,durationMinutes}`) or **flexible** (window `startDate`/`dueDate`, `estimatedDurationMinutes`, `isSplittable` + `minimumSessionMinutes`, soft `preferredStart`/`preferredEnd` (HH:mm), `strictDeadline`, `routine` none\|daily\|weekly + `routineDays` 1=Mon..7=Sun, `prepareForTaskId`, `categoryId` 1..38). Creating a fixed task that overlaps another returns `conflicts[]` (a warning, not an error). `dependencyStatus` is **read-only, derived** from prerequisites; sending it is a 422 |
| GET / PATCH / DELETE | /tasks/:id | Read / update / soft-delete |
| PATCH | /tasks/:id/status | Complete, reopen, cancel |
| GET / POST | /sessions | Saved focus sessions |
| GET / PATCH / DELETE | /sessions/:id | |
| GET / POST | /tasks/:id/dependencies | List prerequisites + dependents / add `{ "dependsOnTaskId" }` (409 on self, cycle, duplicate, >20; 404 for another user's task) |
| DELETE | /tasks/:id/dependencies/:dependsOnTaskId | Unlink; dependent status is recomputed |
| POST | /focus-timers | Start a timer `{ taskId?, plannedDurationMinutes, sessionId? }`. 409 `timer_already_active` if the user has a running/paused one |
| GET | /focus-timers/active | Active timer with server-computed `elapsedSeconds` / `remainingSeconds` (or `null`) |
| GET | /focus-timers, /focus-timers/:id | History (paged) / one timer incl. pause intervals |
| POST | /focus-timers/:id/pause, /resume, /finish, /cancel | Lifecycle. Invalid transition → 409 `invalid_transition`. `finish` accepts `{ "completeTask": true }`. No client timestamps are accepted |
| GET | /insights/summary, /insights/tasks, /insights/sessions | `?range=7|30|90` |

`GET /health` (outside `/api/v1`) reports process info only.

## Dependency status contract
Sent to Python as `dependency_status`, exactly `No dependency` | `Ready` | `Blocked`. Derived per run from live edges: no live prerequisites → `No dependency`; any prerequisite Pending/In Progress → `Blocked`; otherwise (Completed, Cancelled or deleted) → `Ready`. The Python rules are unchanged.

## Timer semantics
`elapsed = (end or now) − startedAt − Σ pause intervals`, computed on the server from database timestamps, floored to whole seconds. Finish/cancel freeze `actualFocusedSeconds` and `totalPausedSeconds`. Planned (`plannedDurationMinutes`) and actual are separate fields. Dashboard/Insights "focus time" is actual finished-timer time.


## Plan endpoints (all require auth; every row is scoped to the caller, foreign ids return 404)
Dates are `YYYY-MM-DD`, wall-clock times `YYYY-MM-DDTHH:mm` in the user's time zone (default `Asia/Kolkata`).
The ML service only supplies a **score** per task. A deterministic planner places work: fixed tasks are locked, flexible work goes around them (split sessions around fixed tasks, never overlapping), a non-splittable task needs one contiguous slot, preferred times are soft, strict deadlines are hard. Accept / edit / drop are logged for future use and never change the ranking today.

| Method & path | Purpose | Notable errors |
|---|---|---|
| `GET /plan` | Current view: `proposals[]`, `moves[]` (accepted blocks the planner wants to move, each with `movedFrom`), `accepted[]`, `fixed[]` (tag `fixed` or `conflict`), `unscheduled[]`, `notes`, `stale`, `rankingSource` (`ml` or `fallback`) and `warning` | |
| `POST /plan/generate` | Replan: reads open tasks, asks the ML service for scores (one call), rebuilds proposals. Accepted and hand-edited blocks are kept. If the ML service is down the plan is built from priority and deadline and `rankingSource:'fallback'` is returned with a warning. | |
| `POST /plan/accept` `{all?: true, blockIds?: uuid[]}` | Accept proposals. Moves of accepted blocks are never accepted here. | 422 |
| `POST /plan/approve-moves` `{all?, blockIds?}` | Approve before→after moves of accepted blocks ("Approve all changes"). | |
| `POST /plan/blocks/:id/edit` `{startAt, endAt}` | Move a block. Validated against fixed tasks, the task window, the hard deadline and the past; other proposals are replanned around it and changed ones get `changed:true`. Editing an accepted block creates a move that needs approval. | 422 `edit_not_allowed` (with reasons) |
| `POST /plan/blocks/:id/drop` | "Not this slot": the task is proposed again elsewhere and that slot is never proposed again for it. | |
| `DELETE /plan/tasks/:id` | Delete the task and everything planned for it. | |
| `GET /plan/calendar?from&to` | Read model for day/week/month: `blocks[]`, `fixed[]`, `unavailable[]`, `today`, `now`. Range ≤ 43 days. | 422 |
| `GET /plan/summary` | Used by the dashboard: today's blocks, next accepted block, pending proposals. | |
| `GET/POST /unavailable-periods` · `DELETE /unavailable-periods/:id` | Time nothing may be scheduled in. | 422 |
| `POST /tasks/:id/postpone` `{days?=1, reason?, confirm?}` · `GET /tasks/:id/postponements` | Postpone (sets `postponedUntil`, never changes `dueDate`). Past the deadline needs `confirm:true`. | 409 `confirmation_required` |
| `GET /dashboard/summary` | Counts, completion %, `plan` (from stored plan data only), recent tasks, deadlines, timer, productivity. | |

### Python ranking service (called only by Node)
`POST /v2/rank` `{now, day_start, day_end, tasks:[{id, title, category_id, priority 1..5, importance, remaining_minutes, splittable, min_session_minutes?, available_from?, deadline?, deadline_type, created_at?}], fixed:[{start,end}]}` →
`{engine, scores:[{id, rank, score, ranker_score, p_accept, p_complete, p_feasible, reason, reasons}], note, session}`. History personalisation is off (empty history, neutral complexity). `GET /health` is liveness; `GET /ready` is 200 only when the models loaded (503 otherwise, the process stays up).
