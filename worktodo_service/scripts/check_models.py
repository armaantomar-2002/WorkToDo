"""Run on the machine/Render shell where the exact library versions are installed:   python scripts/check_models.py
1) loads the six packaged models once (fails loudly with the reason if a library version does not match),
2) ranks a few realistic scenarios and prints what the model actually decided (PASS/FAIL is informational: it is the model's own judgement,
   no rule is applied to it)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.main import load_recommender, library_warnings   # noqa: E402
from app import reco_adapter as ra                         # noqa: E402

rec = load_recommender()
print("models loaded OK;", "warnings:", library_warnings() or "none")


def t(i, title, cat, pri, mins, dl=None, dtype="none", split=False, minsess=None):
    return dict(id=i, title=title, category_id=cat, priority=pri, remaining_minutes=mins, splittable=split, min_session_minutes=minsess,
                deadline=dl, deadline_type=dtype, created_at="2026-12-01T09:00")


def show(name, tasks, expect_first):
    out = ra.rank(rec, dict(now="2026-12-04T07:00", tasks=tasks, fixed=[]))
    order = [s["id"] for s in out["scores"]]
    print(f"\n{name}: {'PASS' if order[0] == expect_first else 'FAIL'} (expected '{expect_first}' first)")
    for s in out["scores"]:
        title = next(x["title"] for x in tasks if x["id"] == s["id"])
        print(f"  {s['rank']}. {title:<28} score={s['score']:+.2f}  {s['reason']}")


show("Emergency vs routine walk",
     [t("walk", "Morning walk (routine)", 18, 2, 60), t("em", "Emergency: client outage", 9, 5, 60, "2026-12-04T12:00", "hard")], "em")
show("Exam prep vs leisure",
     [t("mv", "Watch a movie", 32, 2, 120), t("ex", "Study for exam", 1, 4, 180, "2026-12-06T10:00", "hard", True, 45)], "ex")
show("Critical meeting prep vs low-priority tidy-up",
     [t("cl", "Clean room", 14, 1, 40), t("mp", "Prepare for team meeting", 8, 5, 30, "2026-12-04T18:00", "hard")], "mp")
show("Deadline tomorrow vs no deadline (same priority)",
     [t("a", "Report due tomorrow", 7, 3, 60, "2026-12-05T09:00", "hard"), t("b", "Read a book", 11, 3, 60)], "a")
