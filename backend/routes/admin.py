"""GET /api/admin/overview — read-only, aggregate figures for the insights page."""
from __future__ import annotations

from collections import Counter

from flask import Blueprint, current_app, request

from backend.utils.responses import ok
from backend.utils.validators import validate_no_unknown
from ml.preprocessing import split_list

bp = Blueprint("admin", __name__)


@bp.get("/api/admin/overview")
def overview():
    validate_no_unknown(request.args, set())
    repository = current_app.extensions["movie_repository"]
    model_state = current_app.extensions["model_state"]
    engagement = current_app.extensions["feedback_service"].stats()

    genres = Counter(
        genre for record in repository.records for genre in split_list(record.get("genres"))
    )
    top_titles = []
    for content_id, positive in engagement.pop("top_titles"):
        record = repository.get_content(content_id)
        if record is not None:
            top_titles.append({
                "content_id": content_id,
                "title": record.get("title") or content_id,
                "positive": positive,
            })

    return ok({
        "catalogue": {
            "movies": len(repository.by_id),
            "series": len(repository.records) - len(repository.by_id),
            "genres": len(genres),
        },
        "top_genres": [
            {"name": name, "count": count} for name, count in genres.most_common(10)
        ],
        "model": {"titles": (model_state.info or {}).get("n_titles", 0)},
        "engagement": {**engagement, "top_titles": top_titles},
    })
