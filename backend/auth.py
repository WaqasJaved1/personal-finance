
import os
import secrets
import time
from typing import Optional

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Cookie, HTTPException, Query, Response
from urllib.parse import urlencode, urlparse
from fastapi.responses import RedirectResponse

import token_store

load_dotenv()

router = APIRouter(prefix="/auth")

# SpareBank 1 configuration
CLIENT_ID = os.getenv("BANK_CLIENT_ID")
CLIENT_SECRET = os.getenv("BANK_CLIENT_SECRET")
REDIRECT_URI = os.getenv("BANK_REDIRECT_URI")
FIN_INST = os.getenv("BANK_FIN_INST")
FRONTEND_URL = os.getenv("FRONTEND_URL")

TOKEN_URL = "https://api.sparebank1.no/oauth/token"
# Access tokens are temporary; refresh tokens are encrypted in PostgreSQL.
access_token = None

# Pending logins are process-local and expire after 10 minutes.
OAUTH_STATE_TTL = 600
pending_oauth_states: dict[str, tuple[str, float]] = {}


def frontend_return_url():
    if not FRONTEND_URL:
        return None
    url = urlparse(FRONTEND_URL)
    if (
        url.scheme != "http"
        or url.hostname not in ("localhost", "127.0.0.1", "::1")
        or url.username is not None
        or url.password is not None
        or url.path not in ("", "/")
        or url.query
        or url.fragment
    ):
        raise HTTPException(
            status_code=500, detail="FRONTEND_URL must be a local HTTP app root"
        )
    return FRONTEND_URL


@router.get("/callback")
async def auth_callback(
    fastapi_response: Response,
    code: str = Query(...),
    state: str = Query(...),
    bank_oauth_session: Optional[str] = Cookie(default=None),
):
    global access_token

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

    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(
                TOKEN_URL,
                data=payload,
                headers={
                    "Content-Type": "application/x-www-form-urlencoded"
                },
            )
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502, detail="Could not connect to SpareBank 1"
        ) from exc

    if response.is_error:
        raise HTTPException(
            status_code=502,
            detail="SpareBank 1 token exchange failed"
        )

    new_access_token, new_refresh_token = parse_tokens(response)
    try:
        async with token_store.open_store() as store:
            await store.save(new_refresh_token)
    except token_store.TokenStoreError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    access_token = new_access_token

    return_url = frontend_return_url()
    if return_url:
        redirect = RedirectResponse(return_url, status_code=303)
        redirect.delete_cookie("bank_oauth_session", path="/auth/callback")
        redirect.headers["Cache-Control"] = "no-store"
        return redirect

    return {
        "message": "Authentication successful!",
        "access_token_received": True,
        "refresh_token_received": bool(new_refresh_token),
        "token_type": response.json().get("token_type"),
    }


def parse_tokens(response):
    try:
        token_data = response.json()
    except ValueError as exc:
        raise HTTPException(status_code=502, detail="Invalid bank token response") from exc
    if not isinstance(token_data, dict):
        raise HTTPException(status_code=502, detail="Invalid bank token response")
    new_access_token = token_data.get("access_token")
    new_refresh_token = token_data.get("refresh_token")
    if not isinstance(new_access_token, str) or not new_access_token:
        raise HTTPException(status_code=502, detail="No access token returned by bank")
    if new_refresh_token is not None and (
        not isinstance(new_refresh_token, str) or not new_refresh_token
    ):
        raise HTTPException(status_code=502, detail="Invalid bank refresh token")
    return new_access_token, new_refresh_token


async def refresh_access_token(force: bool = False):
    global access_token

    try:
        async with token_store.open_store() as store:
            if access_token and not force:
                return access_token
            refresh_token = await store.load()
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
            try:
                async with httpx.AsyncClient(timeout=20) as client:
                    response = await client.post(TOKEN_URL, data=payload)
            except httpx.RequestError as exc:
                raise HTTPException(
                    status_code=502, detail="Could not connect to SpareBank 1"
                ) from exc
            if response.status_code in (400, 401):
                raise HTTPException(
                    status_code=401,
                    detail="Bank token refresh rejected. Authenticate again."
                )
            if response.is_error:
                raise HTTPException(status_code=502, detail="Token refresh failed")
            new_access_token, new_refresh_token = parse_tokens(response)
            if new_refresh_token is not None:
                await store.save(new_refresh_token)
        access_token = new_access_token
        return access_token
    except token_store.TokenStoreError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


async def get_access_token():
    if access_token:
        return access_token
    return await refresh_access_token()


@router.post("/refresh")
async def refresh_bank_token():
    await refresh_access_token(force=True)
    return {"message": "Token refreshed successfully"}


@router.get("/login")
async def login():
    frontend_return_url()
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