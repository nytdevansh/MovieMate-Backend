"""/api/session — remember who is browsing in a signed cookie.

This is a convenience profile, not authentication: nothing is protected by it
and nothing is stored on the server.
"""
from __future__ import annotations

import re

from flask import Blueprint, request, session

from backend.utils.errors import ApiError
from backend.utils.responses import ok

bp = Blueprint("profile", __name__)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@bp.get("/api/session")
def current():
    email = session.get("email")
    return ok({"email": email} if email else None)


@bp.post("/api/session")
def sign_in():
    body = request.get_json(silent=True)
    email = body.get("email") if isinstance(body, dict) else None
    email = email.strip().lower() if isinstance(email, str) else ""
    if len(email) > 254 or not _EMAIL_RE.fullmatch(email):
        raise ApiError("INVALID_PARAMETER", "Enter a valid email address")
    session.clear()
    session.permanent = True
    session["email"] = email
    return ok({"email": email})


@bp.delete("/api/session")
def sign_out():
    session.clear()
    return ok(None)
