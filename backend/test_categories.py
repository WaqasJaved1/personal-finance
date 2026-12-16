import os
import unittest
from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock, patch
from uuid import UUID, uuid4

import psycopg
from fastapi import HTTPException
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

import auth
import main
import transaction_store
import transactions
from test_transaction_sync import ConnectionLease


class CategoryEndpointTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.transaction_id = UUID("b1d5a5d6-efc2-4405-a589-aed2ce82a961")

    def test_list_stored_transactions(self):
        result = {"transactions": [{"id": str(self.transaction_id), "category": None}]}
        with patch.object(
            transactions, "list_stored_transactions", new_callable=AsyncMock,
            return_value=result,
        ):
            response = self.client.get("/sparebank/transactions/stored")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), result)
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_set_and_clear_category(self):
        with patch.object(
            transactions, "set_transaction_category", new_callable=AsyncMock,
            side_effect=[
                {"id": self.transaction_id, "category": "Groceries"},
                {"id": self.transaction_id, "category": None},
            ],
        ) as update:
            path = f"/sparebank/transactions/{self.transaction_id}/category"
            first = self.client.patch(path, json={"category": "  Groceries  "})
            cleared = self.client.patch(path, json={"category": None})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()["category"], "Groceries")
        self.assertEqual(cleared.status_code, 200)
        self.assertIsNone(cleared.json()["category"])
        self.assertEqual(update.await_args_list[0].args, (self.transaction_id, "Groceries"))
        self.assertEqual(update.await_args_list[1].args, (self.transaction_id, None))
        self.assertEqual(first.headers["cache-control"], "no-store")

    def test_invalid_category_is_rejected(self):
        with patch.object(
            transactions, "set_transaction_category", new_callable=AsyncMock
        ) as update:
            path = f"/sparebank/transactions/{self.transaction_id}/category"
            for body in [{}, {"category": ""}, {"category": "  "},
                         {"category": "x" * 101}, {"category": "Food", "extra": 1}]:
                with self.subTest(body=body):
                    self.assertEqual(self.client.patch(path, json=body).status_code, 422)
            self.assertEqual(
                self.client.patch(
                    "/sparebank/transactions/not-a-uuid/category", json={"category": "Food"}
                ).status_code,
                422,
            )
        update.assert_not_awaited()


@unittest.skipUnless(os.getenv("RUN_POSTGRES_TESTS") == "1", "PostgreSQL test not requested")
class CategoryPostgresTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.connection = await psycopg.AsyncConnection.connect(os.environ["DATABASE_URL"])
        await self.connection.execute("SET search_path TO pg_temp")
        await self.connection.execute(
            """
            CREATE TEMPORARY TABLE bank_transactions (
                id UUID PRIMARY KEY, account_number TEXT NOT NULL, period_start DATE NOT NULL,
                non_unique_id TEXT NOT NULL, booking_date DATE NOT NULL, amount NUMERIC NOT NULL,
                currency TEXT NOT NULL, data JSONB NOT NULL, present BOOLEAN NOT NULL DEFAULT TRUE,
                synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                UNIQUE (account_number, period_start, non_unique_id, booking_date, amount, currency)
            )
            """
        )
        self.transaction_id = uuid4()
        await self.connection.execute(
            """
            INSERT INTO bank_transactions
                (id, account_number, period_start, non_unique_id, booking_date, amount,
                 currency, data)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (self.transaction_id, "test-account", date(2026, 12, 1), "reference",
             date(2026, 12, 5), Decimal("-12.34"), "NOK",
             Jsonb({"description": "test", "accountName": "test account"})),
        )
        await self.connection.commit()
        self.addAsyncCleanup(self.connection.close)

    async def test_migration_preserves_existing_rows_and_category_can_be_changed(self):
        with patch.object(
            transaction_store.psycopg.AsyncConnection, "connect",
            new_callable=AsyncMock, return_value=ConnectionLease(self.connection),
        ):
            existing = await transaction_store.list_stored_transactions()
            self.assertEqual(len(existing["transactions"]), 1)
            self.assertEqual(existing["transactions"][0]["id"], self.transaction_id)
            self.assertEqual(existing["transactions"][0]["amount"], "-12.34")
            self.assertIsNone(existing["transactions"][0]["category"])
            await transaction_store.set_transaction_category(self.transaction_id, "Food")
            updated = await transaction_store.list_stored_transactions()
            self.assertEqual(updated["transactions"][0]["category"], "Food")
            await transaction_store.set_transaction_category(self.transaction_id, None)
            cleared = await transaction_store.list_stored_transactions()
            self.assertIsNone(cleared["transactions"][0]["category"])
            with self.assertRaises(HTTPException) as error:
                await transaction_store.set_transaction_category(uuid4(), "Food")
            self.assertEqual(error.exception.status_code, 404)
