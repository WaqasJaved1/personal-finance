from datetime import date, datetime
from typing import Annotated, Optional
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, StringConstraints

from bank_transactions import fetch_transactions
from transaction_sync import sync_transactions
from transaction_store import list_stored_transactions, set_transaction_category


router = APIRouter(prefix="/sparebank")


class CategoryUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    ]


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


@router.get("/transactions/stored")
async def get_stored_transactions(response: Response):
    """List currently present, synced transactions and their categories."""
    data = await list_stored_transactions()
    response.headers["Cache-Control"] = "no-store"
    return data


@router.patch("/transactions/{transaction_id}/category")
async def update_transaction_category(
    transaction_id: UUID, body: CategoryUpdate, response: Response,
):
    """Set a category or clear it with null."""
    data = await set_transaction_category(transaction_id, body.category)
    response.headers["Cache-Control"] = "no-store"
    return data
