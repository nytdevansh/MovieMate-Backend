"""GET /api/home — the rows shown on the dashboard's landing section."""
from __future__ import annotations

from flask import Blueprint, current_app, request

from backend.routes.session import attach_session_cookie, session_for_request
from backend.services.movie_service import serialize_movie
from backend.utils.errors import ApiError
from backend.utils.responses import ok
from backend.utils.validators import validate_no_unknown

bp = Blueprint("home", __name__)

ROW_SIZE = 12
LANGUAGE_NAMES = {
    "en": "English", "hi": "Hindi", "ja": "Japanese", "ko": "Korean", "fr": "French",
    "es": "Spanish", "zh": "Chinese", "de": "German", "pt": "Portuguese", "it": "Italian",
    "ta": "Tamil", "te": "Telugu", "ml": "Malayalam", "tl": "Filipino", "tr": "Turkish",
    "ru": "Russian", "th": "Thai", "id": "Indonesian", "sv": "Swedish", "pl": "Polish",
}
TOP_RATED_MIN_VOTES = 200


@bp.get("/api/home")
def home():
    validate_no_unknown(request.args, set())
    repository = current_app.extensions["movie_repository"]
    posters = current_app.extensions["poster_service"]
    feedback = current_app.extensions["feedback_service"]
    session_id, created = session_for_request()

    def cards(records):
        return [serialize_movie(record, posters) for record in records]

    movies = cards(repository.trending(ROW_SIZE, media_type="movie"))
    rows = []

    seed = feedback.last_liked(session_id)
    if seed:
        try:
            results, source, _ranking = current_app.extensions[
                "recommendation_service"
            ].recommend(seed, ROW_SIZE, session_id)
        except ApiError:
            results = []
        if results:
            rows.append({
                "title": "Recommended for you",
                "hint": f"because you picked {source['title']}",
                "items": results,
            })

    rows.append({"title": "Trending movies", "hint": "by popularity", "items": movies})
    rows.append({
        "title": "Binge watch",
        "hint": "popular series",
        "items": cards(repository.trending(ROW_SIZE, media_type="tv")),
    })
    rows.append({
        "title": "Top rated",
        "hint": f"at least {TOP_RATED_MIN_VOTES} votes",
        "items": cards(repository.top_rated(ROW_SIZE, TOP_RATED_MIN_VOTES)),
    })

    rows.append({
        "title": "Hidden gems",
        "hint": "well rated, not widely seen",
        "items": cards(repository.hidden_gems(ROW_SIZE)),
    })
    rows.append({
        "title": "Under 95 minutes",
        "hint": "short and worth it",
        "items": cards(repository.quick_watches(ROW_SIZE)),
    })

    categories = []
    for name, count, record in repository.genre_summary(12):
        card = serialize_movie(record, posters)
        categories.append({
            "name": name,
            "count": count,
            "image": card["backdrop_url"] or card["poster_url"],
        })
    languages = [
        {"code": code, "name": LANGUAGE_NAMES.get(code, code.upper()), "count": count}
        for code, count in repository.language_summary(10)
    ]

    response, status = ok({
        "hero": movies[0] if movies else None,
        "rows": rows,
        "categories": categories,
        "languages": languages,
    })
    return attach_session_cookie(response, session_id, created), status
