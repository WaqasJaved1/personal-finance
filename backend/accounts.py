import httpx
from fastapi import APIRouter, HTTPException, Response

import auth


router = APIRouter(prefix="/sparebank")
ACCOUNTS_URL = "https://api.sparebank1.no/personal/banking/accounts"


@router.get("/accounts")
async def list_accounts(response: Response):
    """Return the bank's default list of accounts for the authenticated user."""
    if not auth.access_token:
        raise HTTPException(
            status_code=401,
            detail="Not authenticated. Complete bank OAuth first."
        )

    try:
        async with httpx.AsyncClient(timeout=20) as client:
            bank_response = await client.get(
                ACCOUNTS_URL,
                headers={
                    "Authorization": f"Bearer {auth.access_token}",
                    "Accept": "application/vnd.sparebank1.v1+json; charset=utf-8",
                },
            )
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502, detail="Could not connect to SpareBank 1"
        ) from exc

    if bank_response.status_code == 401:
        raise HTTPException(
            status_code=401,
            detail="Bank access token rejected. Refresh it or authenticate again."
        )
    if bank_response.status_code == 403:
        raise HTTPException(
            status_code=403,
            detail="Bank denied access to accounts. Check your API permissions."
        )
    if bank_response.status_code != 200:
        raise HTTPException(
            status_code=502,
            detail=f"SpareBank 1 accounts API returned HTTP {bank_response.status_code}"
        )

    try:
        data = bank_response.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=502, detail="SpareBank 1 returned invalid account data"
        ) from exc
    if not isinstance(data, dict) or not isinstance(data.get("accounts"), list):
        raise HTTPException(
            status_code=502, detail="SpareBank 1 returned invalid account data"
        )

    response.headers["Cache-Control"] = "no-store"
    return data
