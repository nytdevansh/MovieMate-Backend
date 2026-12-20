"""Admin sign-in, insights and catalogue management.

The credentials are configured in ``backend/config.py`` (hard-coded for this
college project, overridable through ADMIN_USERNAME / ADMIN_PASSWORD).
"""
from __future__ import annotations

import hmac
import time
from collections import Counter
from functools import wraps

from flask import Blueprint, current_app, request, session

from backend.services.movie_service import serialize_movie
from backend.utils.errors import ApiError
from backend.utils.responses import ok, pagination_meta
from backend.utils.validators import parse_int_param, validate_no_unknown
from ml.ids import content_id_from_record, parse_content_id
from ml.preprocessing import split_list

bp = Blueprint("admin", __name__)

ADMIN_SESSION_SECONDS = 8 * 3600
PAGE_SIZE = 20
_STATUSES = ("all", "visible", "hidden", "custom")


def _is_admin() -> bool:
    signed_at = session.get("admin_at")
    return bool(signed_at) and time.time() - float(signed_at) < ADMIN_SESSION_SECONDS


def admin_required(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        if not _is_admin():
            raise ApiError("UNAUTHORIZED", "Sign in as admin to continue", status_code=401)
        return view(*args, **kwargs)

    return wrapper


def _same(left: str, right: str) -> bool:
    return hmac.compare_digest(left.encode("utf-8"), right.encode("utf-8"))


# ------------------------------------------------------------------ session
@bp.get("/api/admin/session")
def admin_session():
    config = current_app.config["APP_CONFIG"]
    return ok({"admin": _is_admin(), "username": config.ADMIN_USERNAME if _is_admin() else None})


@bp.post("/api/admin/login")
def admin_login():
    config = current_app.config["APP_CONFIG"]
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        raise ApiError("INVALID_BODY", "Send a JSON object with 'username' and 'password'")
    username = str(body.get("username") or "")
    password = str(body.get("password") or "")
    # Evaluate both comparisons so timing does not reveal which one failed.
    valid = _same(username, config.ADMIN_USERNAME) & _same(password, config.ADMIN_PASSWORD)
    if not valid:
        if not config.TESTING:
            time.sleep(0.8)  # slows down password guessing
        raise ApiError("UNAUTHORIZED", "Incorrect username or password", status_code=401)
    session.permanent = True
    session["admin_at"] = time.time()
    return ok({"admin": True, "username": config.ADMIN_USERNAME})


@bp.post("/api/admin/logout")
def admin_logout():
    session.pop("admin_at", None)
    return ok(None)


# ----------------------------------------------------------------- insights
@bp.get("/api/admin/overview")
@admin_required
def overview():
    validate_no_unknown(request.args, set())
    repository = current_app.extensions["movie_repository"]
    model_state = current_app.extensions["model_state"]
    admin = current_app.extensions["admin_service"]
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
            "hidden": len(repository.hidden_ids),
            "custom": len(admin.custom_ids),
        },
        "top_genres": [
            {"name": name, "count": count} for name, count in genres.most_common(10)
        ],
        "model": {"titles": (model_state.info or {}).get("n_titles", 0)},
        "engagement": {**engagement, "top_titles": top_titles},
    })


# ---------------------------------------------------------------- catalogue
def _row(record, hidden: bool, custom_ids: set[str]) -> dict:
    public = content_id_from_record(record).public
    return {
        "content_id": public,
        "title": record.get("title") or public,
        "media_type": record.get("media_type"),
        "release_year": record.get("year"),
        "rating": record.get("vote_average"),
        "genres": split_list(record.get("genres")),
        "hidden": hidden,
        "custom": public in custom_ids,
    }


@bp.get("/api/admin/titles")
@admin_required
def list_titles():
    validate_no_unknown(request.args, {"q", "status", "page"})
    repository = current_app.extensions["movie_repository"]
    admin = current_app.extensions["admin_service"]
    status = request.args.get("status", "all")
    if status not in _STATUSES:
        raise ApiError("INVALID_PARAMETER", "'status' must be one of: " + ", ".join(_STATUSES))
    page = parse_int_param(request.args.get("page"), "page", default=1)
    query = (request.args.get("q") or "").strip().casefold()[:100]
    custom_ids = admin.custom_ids

    rows = []
    for record, hidden in repository.all_records():
        row = _row(record, hidden, custom_ids)
        if status == "visible" and hidden:
            continue
        if status == "hidden" and not hidden:
            continue
        if status == "custom" and not row["custom"]:
            continue
        if query and query not in row["title"].casefold():
            continue
        rows.append((float(record.get("popularity") or 0), row))
    rows.sort(key=lambda item: (-item[0], item[1]["title"].casefold()))
    start = (page - 1) * PAGE_SIZE
    return ok(
        [row for _pop, row in rows[start:start + PAGE_SIZE]],
        meta=pagination_meta(page, PAGE_SIZE, len(rows)),
    )


@bp.post("/api/admin/titles")
@admin_required
def add_title():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        raise ApiError("INVALID_BODY", "Send a JSON object describing the title")
    admin = current_app.extensions["admin_service"]
    record = admin.add_custom(body)
    poster_service = current_app.extensions["poster_service"]
    return ok(serialize_movie(record, poster_service), status=201)


def _public_id(content_id: str) -> str:
    parsed = parse_content_id(content_id)
    if parsed is None:
        raise ApiError("INVALID_CONTENT_ID", "Use movie-<id> or tv-<id>")
    return parsed.public


@bp.post("/api/admin/titles/<content_id>/hide")
@admin_required
def hide_title(content_id: str):
    current_app.extensions["admin_service"].hide(_public_id(content_id))
    return ok({"content_id": _public_id(content_id), "hidden": True})


@bp.post("/api/admin/titles/<content_id>/restore")
@admin_required
def restore_title(content_id: str):
    current_app.extensions["admin_service"].restore(_public_id(content_id))
    return ok({"content_id": _public_id(content_id), "hidden": False})


@bp.delete("/api/admin/titles/<content_id>")
@admin_required
def delete_title(content_id: str):
    current_app.extensions["admin_service"].delete_custom(_public_id(content_id))
    return ok({"content_id": _public_id(content_id), "deleted": True})
