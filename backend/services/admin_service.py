"""Admin catalogue management: hide/restore titles and add custom ones.

Changes are kept in a small JSON file so they survive a restart. On hosts with
an ephemeral disk (for example Render's free plan) the file is lost when the
service is rebuilt, which is acceptable for this project.
"""
from __future__ import annotations

import json
import logging
import threading
from pathlib import Path
from typing import Any

import pandas as pd

from backend.services.movie_service import MovieRepository
from backend.utils.errors import ApiError
from ml.config import ModelConfig
from ml.ids import parse_content_id
from ml.preprocessing import EXPECTED_COLUMNS, clean_dataset

logger = logging.getLogger(__name__)

CUSTOM_ID_START = 9_000_000  # far above real TMDB IDs
MAX_CUSTOM_TITLES = 200


class AdminService:
    def __init__(self, repository: MovieRepository, state_path: Path | None) -> None:
        self.repository = repository
        self.state_path = state_path
        self._lock = threading.Lock()
        self._custom_rows: list[dict[str, Any]] = []
        self._load()

    # ------------------------------------------------------------ persistence
    def _load(self) -> None:
        if self.state_path is None or not self.state_path.is_file():
            return
        try:
            state = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            logger.warning("Ignoring unreadable admin state: %s", exc)
            return
        for row in state.get("custom", []):
            try:
                self.repository.add_record(self._clean(row))
                self._custom_rows.append(row)
            except Exception as exc:  # a bad saved row must not stop startup
                logger.warning("Skipping saved custom title: %s", exc)
        for content_id in state.get("hidden", []):
            self.repository.hide(content_id)

    def _save(self) -> None:
        if self.state_path is None:
            return
        state = {
            "hidden": sorted(self.repository.hidden_ids),
            "custom": self._custom_rows,
        }
        try:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.state_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
            tmp.replace(self.state_path)
        except OSError as exc:
            logger.warning("Could not save admin state: %s", exc)

    # ---------------------------------------------------------------- actions
    def hide(self, content_id: str) -> None:
        with self._lock:
            if not self.repository.hide(content_id):
                raise ApiError("TITLE_NOT_FOUND", "That title is not visible", status_code=404)
            self._save()

    def restore(self, content_id: str) -> None:
        with self._lock:
            if not self.repository.restore(content_id):
                raise ApiError("TITLE_NOT_FOUND", "That title is not hidden", status_code=404)
            self._save()

    def add_custom(self, fields: dict[str, Any]) -> dict[str, Any]:
        row = self._validate(fields)
        with self._lock:
            if len(self._custom_rows) >= MAX_CUSTOM_TITLES:
                raise ApiError("LIMIT_REACHED", "Too many custom titles")
            used = [int(item["tmdb_id"]) for item in self._custom_rows]
            row["tmdb_id"] = max([CUSTOM_ID_START, *used]) + 1
            record = self._clean(row)
            self.repository.add_record(record)
            self._custom_rows.append(row)
            self._save()
            return record

    def delete_custom(self, content_id: str) -> None:
        parsed = parse_content_id(content_id)
        with self._lock:
            keep = [
                row for row in self._custom_rows
                if parsed is None or int(row["tmdb_id"]) != parsed.source_id
            ]
            if parsed is None or len(keep) == len(self._custom_rows):
                raise ApiError(
                    "TITLE_NOT_FOUND", "Only custom titles can be deleted", status_code=404
                )
            self.repository.remove_record(parsed.public)
            self._custom_rows = keep
            self._save()

    @property
    def custom_ids(self) -> set[str]:
        return {
            parse_content_id(f"{row['media_type']}-{row['tmdb_id']}").public
            for row in self._custom_rows
        }

    # --------------------------------------------------------------- helpers
    @staticmethod
    def _validate(fields: dict[str, Any]) -> dict[str, Any]:
        def text(name: str, maximum: int, required: bool = False) -> str:
            value = fields.get(name)
            value = value.strip() if isinstance(value, str) else ""
            if required and not value:
                raise ApiError("INVALID_PARAMETER", f"'{name}' is required")
            if len(value) > maximum:
                raise ApiError("INVALID_PARAMETER", f"'{name}' is longer than {maximum} characters")
            return value

        media_type = text("media_type", 10) or "movie"
        if media_type not in {"movie", "tv"}:
            raise ApiError("INVALID_PARAMETER", "'media_type' must be movie or tv")
        year = fields.get("year")
        if year in (None, ""):
            year = None
        else:
            try:
                year = int(year)
            except (TypeError, ValueError):
                raise ApiError("INVALID_PARAMETER", "'year' must be a number") from None
            if not 1900 <= year <= 2100:
                raise ApiError("INVALID_PARAMETER", "'year' must be between 1900 and 2100")
        rating = fields.get("rating")
        if rating in (None, ""):
            rating = None
        else:
            try:
                rating = float(rating)
            except (TypeError, ValueError):
                raise ApiError("INVALID_PARAMETER", "'rating' must be a number") from None
            if not 0 <= rating <= 10:
                raise ApiError("INVALID_PARAMETER", "'rating' must be between 0 and 10")
        poster = text("poster_url", 500)
        if poster and not poster.startswith("https://"):
            raise ApiError("INVALID_PARAMETER", "'poster_url' must start with https://")
        genres = [g.strip() for g in text("genres", 200).split(",") if g.strip()]
        return {
            "media_type": media_type,
            "title": text("title", 120, required=True),
            "year": year,
            "genres": " | ".join(genres),
            "overview": text("overview", 1000),
            "vote_average": rating,
            "poster_url": poster,
        }

    @staticmethod
    def _clean(row: dict[str, Any]) -> dict[str, Any]:
        full: dict[str, Any] = {column: "" for column in EXPECTED_COLUMNS}
        full.update(row)
        full.update({
            "original_title": row.get("title", ""),
            "release_date": f"{row['year']}-01-01" if row.get("year") else "",
            "original_language": "en",
            "popularity": 25.0,
            "vote_count": 0,
            "adult": False,
        })
        cleaned = clean_dataset(pd.DataFrame([full]), ModelConfig())
        return cleaned.records[0]
