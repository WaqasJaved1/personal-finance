from datetime import date
from typing import Optional

import httpx
from fastapi import HTTPException

import auth


TRANSACTIONS_URL = "https://api.sparebank1.no/personal/banking/transactions"


async def fetch_transactions(
    account_key: str, from_date: date, to_date: date, row_limit: Optional[int] = None
):
    """Fetch transactions without storing or modifying them."""
    access_token = await auth.get_access_token()

    params = {
        "accountKey": account_key,
        "fromDate": from_date.isoformat(),
        "toDate": to_date.isoformat(),
        "Transaction source": "ALL",
    }
    if row_limit is not None:
        params["rowLimit"] = str(row_limit)
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.get(
                TRANSACTIONS_URL,
                params=params,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Accept": "application/vnd.sparebank1.v1+json; charset=utf-8",
                },
            )
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502, detail="Could not connect to SpareBank 1"
        ) from exc

    if response.status_code == 401:
        raise HTTPException(
            status_code=401,
            detail="Bank access token rejected. Refresh it or authenticate again.",
        )
    if response.status_code == 403:
        raise HTTPException(
            status_code=403,
            detail="Bank denied access to transactions. Check your API permissions.",
        )
    if response.status_code != 200:
        raise HTTPException(
            status_code=502,
            detail=f"SpareBank 1 transactions API returned HTTP {response.status_code}",
        )

    try:
        data = response.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=502, detail="SpareBank 1 returned invalid transaction data"
        ) from exc
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("transactions"), list)
        or not isinstance(data.get("errors", []), list)
    ):
        raise HTTPException(
            status_code=502, detail="SpareBank 1 returned invalid transaction data"
        )
    if data.get("errors"):
        raise HTTPException(
            status_code=502, detail="SpareBank 1 returned incomplete transaction data"
        )
    return data
