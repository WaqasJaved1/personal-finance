import os
from contextlib import asynccontextmanager
from typing import Optional
from uuid import UUID

import psycopg
from fastapi import HTTPException


@asynccontextmanager
async def open_transaction_store():
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise HTTPException(status_code=503, detail="Database URL is not configured")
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
                    category TEXT,
                    UNIQUE (account_number, period_start, non_unique_id,
                            booking_date, amount, currency)
                )
                """
            )
            await connection.execute(
                "ALTER TABLE bank_transactions ADD COLUMN IF NOT EXISTS category TEXT"
            )
            yield connection
    except psycopg.Error as exc:
        raise HTTPException(
            status_code=503, detail="Transaction database operation failed"
        ) from exc


async def list_stored_transactions():
    async with open_transaction_store() as connection:
        cursor = await connection.execute(
            """
            SELECT id, booking_date, amount, currency, category, account_number,
                   data->>'accountName', data->>'description'
            FROM bank_transactions
            WHERE present = TRUE
            ORDER BY booking_date DESC, id
            """
        )
        rows = await cursor.fetchall()
    return {
        "transactions": [
            {
                "id": row[0],
                "booking_date": row[1],
                "amount": str(row[2]),
                "currency": row[3],
                "category": row[4],
                "account_number": row[5],
                "account_name": row[6],
                "description": row[7],
            }
            for row in rows
        ]
    }


async def set_transaction_category(transaction_id: UUID, category: Optional[str]):
    async with open_transaction_store() as connection:
        cursor = await connection.execute(
            """
            UPDATE bank_transactions SET category = %s
            WHERE id = %s
            RETURNING id, category
            """,
            (category, transaction_id),
        )
        row = await cursor.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Stored transaction not found")
    return {"id": row[0], "category": row[1]}
