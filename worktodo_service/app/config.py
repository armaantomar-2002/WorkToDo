import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVICE_NAME = "worktodo-ml-service"
API_VERSION = "2.0.0"
PROTOCOL = "user_disjoint"


def models_dir() -> Path:
    """WORKTODO_MODELS_DIR overrides the packaged ./models."""
    return Path(os.environ.get("WORKTODO_MODELS_DIR") or ROOT / "models")


def strict_startup() -> bool:
    """WORKTODO_STRICT_STARTUP=1 -> refuse to start when the models cannot be loaded (default: start, /health reports 503 and the API falls back)."""
    return os.environ.get("WORKTODO_STRICT_STARTUP", "0") == "1"
