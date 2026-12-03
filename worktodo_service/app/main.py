"""FastAPI app. Run from worktodo_service/:  uvicorn app.main:app --host 0.0.0.0 --port $PORT

The models (about 2 MB) are loaded ONCE at startup and kept in memory; a request only builds the feature rows of one user's tasks."""
import json
import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import config, reco_adapter
from .errors import ModelLoadError, ServiceNotReady, body
from .schemas import ErrorResponse, HealthResponse, RankRequest, RankResponse

log = logging.getLogger("worktodo.api")
_ERR = {422: {"model": ErrorResponse}, 503: {"model": ErrorResponse}, 500: {"model": ErrorResponse}}


def load_recommender(models_dir=None):
    """Loads the packaged engine + models. Raises ModelLoadError with a clear reason (missing file, library-version mismatch, ...)."""
    d = models_dir or config.models_dir()
    proto = d / config.PROTOCOL
    if not (proto / f"results_{config.PROTOCOL}.json").is_file():
        raise ModelLoadError("models_missing", f"Model files not found in {proto}")
    try:
        from worktodo_reco import WorkToDoRecommender
        rec = WorkToDoRecommender(str(d), config.PROTOCOL)
    except ModuleNotFoundError as e:
        raise ModelLoadError("model_load_failed", f"Library missing or version mismatch while unpickling the models ({e}). Install the exact versions in requirements.txt.") from e
    except Exception as e:                                                          # noqa: BLE001
        raise ModelLoadError("model_load_failed", f"{type(e).__name__}: {e}") from e
    for need in ("ranker",):
        if need not in rec.arts:
            raise ModelLoadError("models_missing", f"model_{need}.joblib is missing")
    return rec


def library_warnings(models_dir=None):
    out = []
    try:
        meta = json.loads(((models_dir or config.models_dir()) / "model_metadata.json").read_text())["libraries"]
        import numpy, pandas, sklearn
        for name, mod in (("sklearn", sklearn), ("pandas", pandas), ("numpy", numpy)):
            if meta.get(name) and meta[name] != mod.__version__:
                out.append(f"{name} is {mod.__version__} but the models were trained with {meta[name]}")
    except Exception:                                                               # noqa: BLE001
        pass
    return out


def create_app(models_dir=None, loader=load_recommender):
    @asynccontextmanager
    async def lifespan(app):
        app.state.rec, app.state.startup_error, app.state.warnings = None, None, []
        try:
            app.state.rec = loader(models_dir)
            app.state.warnings = library_warnings(models_dir)
            log.info("recommendation models loaded; warnings=%s", app.state.warnings)
        except ModelLoadError as e:
            app.state.startup_error = e
            log.error("STARTUP CHECK FAILED [%s]: %s", e.code, e.message)
            if config.strict_startup():
                raise
        except Exception as e:                                                      # noqa: BLE001
            log.exception("STARTUP CHECK FAILED")
            app.state.startup_error = ModelLoadError("model_load_failed", str(e))
            if config.strict_startup():
                raise
        yield

    app = FastAPI(title="WorkToDo ML Ranking Service", version=config.API_VERSION, lifespan=lifespan)

    def ready(request: Request):
        rec = getattr(request.app.state, "rec", None)
        if rec is None:
            raise ServiceNotReady()
        return rec

    @app.exception_handler(RequestValidationError)
    async def _request_error(request, exc):
        errs = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()][:50]
        return JSONResponse(body("validation_error", "Request validation failed", errs), status_code=422)

    @app.exception_handler(ServiceNotReady)
    async def _not_ready(request, exc):
        err = getattr(request.app.state, "startup_error", None)
        return JSONResponse(body("service_unavailable", err.message if err else "Models are not loaded; see /health"), status_code=503)

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(request, exc):
        return JSONResponse(body("http_error", str(exc.detail)), status_code=exc.status_code)

    @app.exception_handler(Exception)
    async def _unexpected(request, exc):
        error_id = uuid.uuid4().hex[:12]
        log.error("unexpected error %s on %s", error_id, request.url.path, exc_info=exc)
        return JSONResponse(body("internal_error", "Unexpected server error", error_id=error_id), status_code=500)

    @app.get("/health", response_model=HealthResponse, responses={503: {"model": HealthResponse}})
    def health(request: Request):
        rec, err = getattr(request.app.state, "rec", None), getattr(request.app.state, "startup_error", None)
        b = {"status": "ok" if rec else "unavailable", "ready": rec is not None, "engine": reco_adapter.ENGINE_VERSION if rec else None,
             "protocol": config.PROTOCOL if rec else None, "warnings": getattr(request.app.state, "warnings", []),
             "error": None if rec else {"code": err.code if err else "not_started", "message": err.message if err else "Startup checks have not completed"}}
        return JSONResponse(b, status_code=200 if rec else 503)

    @app.post("/v2/rank", response_model=RankResponse, responses=_ERR)
    def rank(req: RankRequest, request: Request):
        rec = ready(request)
        return reco_adapter.rank(rec, req.model_dump())

    return app


app = create_app()
