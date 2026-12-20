"""Flask application factory."""
from __future__ import annotations

import logging
import os
from typing import Any

from flask import Flask, Response, abort, redirect, request, send_from_directory

from backend.config import Config
from backend.models.model_loader import load_model_state
from backend.routes import (
    admin,
    feedback,
    filters,
    health,
    home,
    movies,
    posters,
    profile,
    recommendations,
    search,
    titles,
)
from backend.services.admin_service import AdminService
from backend.services.feedback_service import FeedbackService
from backend.services.movie_service import MovieRepository
from backend.services.poster_service import PosterService
from backend.services.recommendation_service import RecommendationService
from backend.services.watch_service import WatchService
from backend.utils.errors import register_error_handlers
from ml.ids import parse_content_id

logger = logging.getLogger(__name__)

FRONTEND_PAGES = frozenset({"index.html", "dashboard.html", "admin.html"})
FRONTEND_LOGOS = frozenset({"logo.png", "logo2.png"})
# Bookmarks to pages that no longer exist.
RETIRED_PAGES = frozenset({"adminlogin.html", "streaming_platform_admin_dashboard.html"})


def create_app(config: Config | None = None) -> Flask:
    """Build the app, load dataset and model once, then register routes."""
    config = config or Config.from_env()
    app = Flask(__name__, static_folder=None)
    app.config.update(
        APP_CONFIG=config,
        DEBUG=config.DEBUG,
        TESTING=config.TESTING,
        SECRET_KEY=config.SECRET_KEY,
        MAX_CONTENT_LENGTH=config.MAX_CONTENT_LENGTH,
        # Frontend assets must revalidate so deployments are not stale for an
        # hour; only /media/* uses the long MEDIA_CACHE_MAX_AGE explicitly.
        SEND_FILE_MAX_AGE_DEFAULT=0,
        SESSION_COOKIE_NAME="mm_profile",
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=config.ENV_NAME == "production",
        JSON_SORT_KEYS=config.JSON_SORT_KEYS,
    )
    register_error_handlers(app)

    # Services are process-wide singletons: no per-request model/dataset loads.
    poster_service = PosterService(config)
    movie_repository = MovieRepository(config.DATASET_PATH, poster_service)
    model_state = load_model_state(config)
    feedback_service = FeedbackService(config)
    recommendation_service = RecommendationService(
        model_state, movie_repository, poster_service, feedback_service
    )
    watch_service = WatchService(config)
    app.extensions["poster_service"] = poster_service
    app.extensions["movie_repository"] = movie_repository
    app.extensions["model_state"] = model_state
    app.extensions["feedback_service"] = feedback_service
    app.extensions["recommendation_service"] = recommendation_service
    app.extensions["watch_service"] = watch_service
    app.extensions["admin_service"] = AdminService(movie_repository, config.ADMIN_STATE_PATH)

    for blueprint in (
        health.bp,
        movies.bp,
        search.bp,
        recommendations.bp,
        feedback.bp,
        filters.bp,
        posters.bp,
        titles.bp,
        home.bp,
        admin.bp,
        profile.bp,
    ):
        app.register_blueprint(blueprint)

    # ------------------------------------------------------------ Frontend UI
    def page(filename: str) -> Response:
        response = send_from_directory(config.FRONTEND_DIR, filename)
        response.headers["Cache-Control"] = "no-store, max-age=0"
        return response

    @app.get("/")
    def frontend_index():
        return page("index.html")

    @app.get("/title/<content_id>")
    def title_page(content_id: str):
        if parse_content_id(content_id) is None:
            abort(404)
        return page("dashboard.html")

    @app.get("/<any(css, js):folder>/<path:filename>")
    def frontend_asset(folder: str, filename: str):
        return send_from_directory(config.FRONTEND_DIR / folder, filename, max_age=0)

    @app.get("/<filename>")
    def frontend_file(filename: str):
        if filename in FRONTEND_PAGES:
            return page(filename)
        if filename in RETIRED_PAGES:
            return redirect("/admin.html")
        if filename in FRONTEND_LOGOS:
            return send_from_directory(config.FRONTEND_DIR, filename, max_age=0)
        abort(404)

    @app.before_request
    def cors_preflight():
        # The app is same-origin by default. These headers also allow a future
        # static-hosted frontend to call the API/media routes cross-origin.
        if (
            request.method == "OPTIONS"
            and (request.path.startswith("/api/") or request.path.startswith("/media/"))
        ):
            return Response(status=204)
        return None

    @app.after_request
    def security_headers(response: Any):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        if request.path.startswith("/api/") or request.path.startswith("/media/"):
            allowed_origin = os.getenv("CORS_ALLOWED_ORIGIN", "*").strip() or "*"
            response.headers.setdefault("Access-Control-Allow-Origin", allowed_origin)
            response.headers.setdefault("Access-Control-Allow-Headers", "Content-Type, Accept")
            response.headers.setdefault("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        return response

    logger.info("Application ready (environment=%s)", config.ENV_NAME)
    return app
