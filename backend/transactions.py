from datetime import date, datetime
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query, Response

from bank_transactions import fetch_transactions
from transaction_sync import sync_transactions


router = APIRouter(prefix="/sparebank")


@router.get("/transactions")
async def list_transactions(
    response: Response,
    account_key: str = Query(..., min_length=1),
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
):
    """Fetch one account's transactions, defaulting to this month in Norway."""
    if not account_key.strip():
        raise HTTPException(status_code=422, detail="Account key must not be blank")
    today = datetime.now(ZoneInfo("Europe/Oslo")).date()
    start = from_date if from_date is not None else today.replace(day=1)
    end = to_date if to_date is not None else today
    if start > end:
        raise HTTPException(
            status_code=422, detail="from_date must not be after to_date"
        )

    data = await fetch_transactions(account_key, start, end)
    response.headers["Cache-Control"] = "no-store"
    return data


@router.post("/transactions/sync")
async def sync_account_transactions(
    response: Response,
    account_key: str = Query(..., min_length=1),
):
    """Sync one account's booked transactions for this month in Norway."""
    if not account_key.strip():
        raise HTTPException(status_code=422, detail="Account key must not be blank")
    today = datetime.now(ZoneInfo("Europe/Oslo")).date()
    result = await sync_transactions(account_key, today)
    response.headers["Cache-Control"] = "no-store"
    return result
