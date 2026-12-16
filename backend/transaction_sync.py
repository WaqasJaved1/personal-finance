import os
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from uuid import uuid4
from zoneinfo import ZoneInfo

import psycopg
from fastapi import HTTPException
from psycopg.types.json import Jsonb

import accounts
import bank_transactions


SYNC_ROW_LIMIT = 10000


def booked_transactions(data, account_key):
    booked = []
    seen = set()
    skipped_pending = 0
    for transaction in data:
        if not isinstance(transaction, dict):
            raise HTTPException(status_code=502, detail="Invalid bank transaction")
        status = transaction.get("bookingStatus")
        if status == "PENDING":
            skipped_pending += 1
            continue
        if status != "BOOKED":
            raise HTTPException(status_code=502, detail="Invalid transaction booking status")
        if transaction.get("accountKey", account_key) != account_key:
            raise HTTPException(status_code=502, detail="Bank returned a different account")

        reference = transaction.get("nonUniqueId")
        currency = transaction.get("accountCurrency") or transaction.get("currencyCode")
        amount_value = transaction.get("amount")
        timestamp = transaction.get("date")
        if (
            not isinstance(reference, str) or not reference.strip()
            or not isinstance(currency, str) or not currency.strip()
            or isinstance(amount_value, bool) or not isinstance(amount_value, (int, float))
            or isinstance(timestamp, bool) or not isinstance(timestamp, int)
        ):
            raise HTTPException(
                status_code=502, detail="Booked transaction is missing matching fields"
            )
        try:
            amount = Decimal(str(amount_value))
            booking_date = datetime.fromtimestamp(
                timestamp / 1000, timezone.utc
            ).astimezone(ZoneInfo("Europe/Oslo")).date()
        except (InvalidOperation, OverflowError, OSError, ValueError) as exc:
            raise HTTPException(
                status_code=502, detail="Booked transaction has invalid matching fields"
            ) from exc
        if not amount.is_finite():
            raise HTTPException(
                status_code=502, detail="Booked transaction has invalid matching fields"
            )

        key = (reference, booking_date, amount, currency)
        if key in seen:
            raise HTTPException(
                status_code=409,
                detail="Ambiguous booked transactions; sync stopped without saving",
            )
        seen.add(key)
        booked.append((key, transaction))
    return booked, skipped_pending


async def sync_transactions(account_key: str, today: date):
    account_data = await accounts.fetch_accounts()
    matches = [
        account for account in account_data["accounts"]
        if isinstance(account, dict) and account.get("key") == account_key
    ]
    if len(matches) != 1:
        raise HTTPException(status_code=400, detail="Account key was not found or is ambiguous")
    account_number = matches[0].get("accountNumber")
    if not isinstance(account_number, str) or not account_number.strip():
        raise HTTPException(
            status_code=502, detail="Bank account has no usable account number"
        )

    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise HTTPException(status_code=503, detail="Database URL is not configured")
    start = today.replace(day=1)
    try:
        async with await psycopg.AsyncConnection.connect(database_url) as connection:
            await connection.execute("SELECT pg_advisory_xact_lock(756473282)")
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS bank_transactions (
                    id UUID PRIMARY KEY,
                    account_number TEXT NOT NULL,
                    period_start DATE NOT NULL,
                    non_unique_id TEXT NOT NULL,
                    booking_date DATE NOT NULL,
                    amount NUMERIC NOT NULL,
                    currency TEXT NOT NULL,
                    data JSONB NOT NULL,
                    present BOOLEAN NOT NULL DEFAULT TRUE,
                    synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    UNIQUE (account_number, period_start, non_unique_id,
                            booking_date, amount, currency)
                )
                """
            )
            result = await bank_transactions.fetch_transactions(
                account_key, start, today, row_limit=SYNC_ROW_LIMIT
            )
            rows = result["transactions"]
            if len(rows) >= SYNC_ROW_LIMIT:
                raise HTTPException(
                    status_code=502, detail="Bank transaction limit reached; sync stopped"
                )
            booked, skipped_pending = booked_transactions(rows, account_key)

            cursor = await connection.execute(
                """
                SELECT non_unique_id, booking_date, amount, currency, present
                FROM bank_transactions
                WHERE account_number = %s AND period_start = %s
                """,
                (account_number, start),
            )
            existing = await cursor.fetchall()
            existing_keys = {(row[0], row[1], row[2], row[3]) for row in existing}
            current_keys = {key for key, _ in booked}
            missing = sum(1 for row in existing if row[4] and row[:4] not in current_keys)
            await connection.execute(
                """
                UPDATE bank_transactions SET present = FALSE
                WHERE account_number = %s AND period_start = %s AND present = TRUE
                """,
                (account_number, start),
            )
            for key, transaction in booked:
                reference, booking_date, amount, currency = key
                await connection.execute(
                    """
                    INSERT INTO bank_transactions
                        (id, account_number, period_start, non_unique_id,
                         booking_date, amount, currency, data)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (account_number, period_start, non_unique_id,
                                 booking_date, amount, currency)
                    DO UPDATE SET data = EXCLUDED.data, present = TRUE, synced_at = now()
                    """,
                    (uuid4(), account_number, start, reference, booking_date,
                     amount, currency, Jsonb(transaction)),
                )
            inserted = sum(1 for key, _ in booked if key not in existing_keys)
            return {
                "from_date": start.isoformat(),
                "to_date": today.isoformat(),
                "inserted": inserted,
                "matched": len(booked) - inserted,
                "missing": missing,
                "skipped_pending": skipped_pending,
            }
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail="Transaction database operation failed") from exc
