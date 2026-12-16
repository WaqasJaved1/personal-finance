
import os
import secrets
import time
from typing import Optional

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Cookie, HTTPException, Query, Response
from urllib.parse import urlencode, urlparse
from fastapi.responses import RedirectResponse

load_dotenv()

router = APIRouter(prefix="/auth")

# SpareBank 1 configuration
CLIENT_ID = os.getenv("BANK_CLIENT_ID")
CLIENT_SECRET = os.getenv("BANK_CLIENT_SECRET")
REDIRECT_URI = os.getenv("BANK_REDIRECT_URI")
FIN_INST = os.getenv("BANK_FIN_INST")

TOKEN_URL = "https://api.sparebank1.no/oauth/token"
# Temporary in-memory token storage for development.
# These tokens will be lost when the server restarts.
access_token = None
refresh_token = None

# Pending logins are process-local, like the tokens, and expire after 10 minutes.
OAUTH_STATE_TTL = 600
pending_oauth_states: dict[str, tuple[str, float]] = {}


@router.get("/callback")
async def auth_callback(
    fastapi_response: Response,
    code: str = Query(...),
    state: str = Query(...),
    bank_oauth_session: Optional[str] = Cookie(default=None),
):
    global access_token, refresh_token

    pending = pending_oauth_states.get(bank_oauth_session or "")
    if (
        not bank_oauth_session
        or not pending
        or pending[1] <= time.monotonic()
        or not secrets.compare_digest(state.encode(), pending[0].encode())
    ):
        raise HTTPException(
            status_code=400,
            detail="Invalid OAuth state"
        )

    del pending_oauth_states[bank_oauth_session]
    fastapi_response.delete_cookie("bank_oauth_session", path="/auth/callback")

    if not CLIENT_ID or not CLIENT_SECRET:
        raise HTTPException(
            status_code=500,
            detail="Bank API credentials are not configured"
        )

    payload = {
        "client_id": CLIENT_ID,
        "client_secret": CLIENT_SECRET,
        "code": code,
        "grant_type": "authorization_code",
        "state": state,
        "redirect_uri": REDIRECT_URI,
    }

    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(
            TOKEN_URL,
            data=payload,
            headers={
                "Content-Type": "application/x-www-form-urlencoded"
            },
        )

    if response.is_error:
        raise HTTPException(
            status_code=502,
            detail="SpareBank 1 token exchange failed"
        )

    token_data = response.json()

    access_token = token_data.get("access_token")
    refresh_token = token_data.get("refresh_token")

    if not access_token:
        raise HTTPException(
            status_code=502,
            detail="No access token returned by bank"
        )

    return {
        "message": "Authentication successful!",
        "access_token_received": True,
        "refresh_token_received": bool(refresh_token),
        "token_type": token_data.get("token_type"),
    }


@router.post("/refresh")
async def refresh_bank_token():
    global access_token, refresh_token

    if not refresh_token:
        raise HTTPException(
            status_code=401,
            detail="No refresh token available. Authenticate first."
        )

    payload = {
        "client_id": CLIENT_ID,
        "client_secret": CLIENT_SECRET,
        "refresh_token": refresh_token,
        "grant_type": "refresh_token",
    }

    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(
            TOKEN_URL,
            data=payload,
            headers={
                "Content-Type": "application/x-www-form-urlencoded"
            },
        )

    if response.is_error:
        raise HTTPException(
            status_code=502,
            detail="Token refresh failed"
        )

    token_data = response.json()

    access_token = token_data.get("access_token")
    refresh_token = token_data.get(
        "refresh_token", refresh_token
    )

    return {"message": "Token refreshed successfully"}


@router.get("/login")
async def login():
    now = time.monotonic()
    for session, (_, expires_at) in list(pending_oauth_states.items()):
        if expires_at <= now:
            del pending_oauth_states[session]
    session = secrets.token_urlsafe(32)
    state = secrets.token_urlsafe(32)
    pending_oauth_states[session] = (state, now + OAUTH_STATE_TTL)

    params = {
        "client_id": CLIENT_ID,
        "state": state,
        "redirect_uri": REDIRECT_URI,
        "finInst": FIN_INST,
        "response_type": "code",
    }

    authorization_url = (
        "https://api.sparebank1.no/oauth/authorize?"
        + urlencode(params)
    )

    response = RedirectResponse(authorization_url)
    response.set_cookie(
        "bank_oauth_session",
        session,
        max_age=OAUTH_STATE_TTL,
        httponly=True,
        secure=urlparse(REDIRECT_URI or "").scheme == "https",
        samesite="lax",
        path="/auth/callback",
    )
    return response