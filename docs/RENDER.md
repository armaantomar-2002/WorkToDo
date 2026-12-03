# Render deployment notes

Three services: static site (frontend), web service (backend), web service (Python ranking).

## Python ranking service (`worktodo_service/`)
- Runtime: **Python 3.12.7** (set env `PYTHON_VERSION=3.12.7`; `worktodo_service/.python-version` says the same).
- Build: `pip install -r requirements.txt` (scikit-learn **1.6.1** and pandas **2.2.3** are pinned on purpose: the shipped models cannot be unpickled by other versions).
- Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Health check path: `/health` (liveness). `/ready` returns 503 until the models are loaded.
- The models (~2 MB) are in the repo (`models/`) and are loaded **once at startup**; each request only scores.
- Optional: `WORKTODO_STRICT_STARTUP=1` makes the process exit if the models fail to load, so Render shows the deploy as failed instead of serving 503.
- Free instances sleep. The first request after a sleep can take 30–60 s.

## Backend (`backend/`)
- Build: `npm ci && npx prisma generate && npx prisma migrate deploy` (additive migrations only; never run `migrate reset` on production).
- Start: `npm start`
- Env: `DATABASE_URL`, `JWT_ACCESS_SECRET` (32+ chars), `FRONTEND_ORIGIN` (your static site URL, https), `ML_SERVICE_URL` (the Python service's URL), `ML_SERVICE_TIMEOUT_MS=45000` (covers a cold start; the client also retries once).
- If the Python service is down or still waking up, Replan still works: the plan is built from priority and deadline and the Recommendations page shows a visible warning.

## Frontend (`frontend/`)
- Build: `npm ci && npm run build`, publish directory `dist`.
- Env: `VITE_API_BASE_URL=https://<backend>/api/v1`. Add a rewrite `/* → /index.html`.

## If the ML service fails on Render
Open its logs. A `No module named '_loss'` or `numpy.dtype size changed` error means the wrong scikit-learn/pandas/Python version was installed: check the three versions above. Then call `GET /ready` on the service.
