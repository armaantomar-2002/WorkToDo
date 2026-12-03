"""Request / response schemas of the ranking service (structural validation; domain checks happen in the adapter)."""
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field


class RankTask(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    title: str = ""
    category_id: int = Field(ge=1, le=38)
    priority: int = Field(ge=1, le=5)
    importance: Optional[int] = Field(default=None, ge=1, le=5)
    remaining_minutes: int = Field(ge=1, le=100000)
    splittable: bool = False
    min_session_minutes: Optional[int] = Field(default=None, ge=1)
    available_from: Optional[str] = None
    deadline: Optional[str] = None
    deadline_type: str = Field(default="none", pattern="^(hard|soft|none)$")
    created_at: Optional[str] = None


class FixedBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start: str
    end: str


class RankRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    now: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")
    tasks: List[RankTask] = Field(max_length=500)
    fixed: List[FixedBlock] = Field(default_factory=list, max_length=2000)
    day_start: str = Field(default="06:00", pattern=r"^\d{2}:\d{2}$")
    day_end: str = Field(default="22:00", pattern=r"^\d{2}:\d{2}$")


class ScoreOut(BaseModel):
    id: str
    rank: int
    score: float
    ranker_score: float
    p_accept: Optional[float] = None
    p_complete: Optional[float] = None
    p_feasible: Optional[float] = None
    reason: str
    reasons: List[str]


class RankResponse(BaseModel):
    engine: str
    scores: List[ScoreOut]
    note: Optional[str] = None
    session: Optional[Dict[str, Any]] = None


class HealthResponse(BaseModel):
    status: str
    ready: bool
    engine: Optional[str] = None
    protocol: Optional[str] = None
    warnings: List[str] = []
    error: Optional[Dict[str, str]] = None


class ErrorResponse(BaseModel):
    error: str
    message: str
    errors: Optional[List[Dict[str, Any]]] = None
    error_id: Optional[str] = None
