import os
import unittest
from datetime import date, datetime, timezone
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import psycopg
from fastapi import HTTPException
from fastapi.testclient import TestClient

import auth
import main
import transaction_store
import transaction_sync
import transactions


def transaction(reference="ref-1", **changes):
    value = {
        "accountKey": "test-key",
        "nonUniqueId": reference,
        "amount": -12.34,
        "accountCurrency": "NOK",
        "date": 1796896800000,
        "bookingStatus": "BOOKED",
        "description": "test purchase",
    }
    value.update(changes)
    return value


class SyncValidationTests(unittest.TestCase):
    def test_booked_only_and_oslo_booking_date(self):
        booked, skipped = transaction_sync.booked_transactions(
            [transaction(date=1796081400000), transaction(bookingStatus="PENDING")],
            "test-key",
        )
        self.assertEqual(len(booked), 1)
        self.assertEqual(skipped, 1)
        self.assertEqual(booked[0][0][1], date(2026, 12, 1))

    def test_duplicate_matching_fields_stop_sync(self):
        with self.assertRaises(HTTPException) as error:
            transaction_sync.booked_transactions(
                [transaction(), transaction(description="another merchant")],
                "test-key",
            )
        self.assertEqual(error.exception.status_code, 409)

    def test_missing_identifiers_and_unknown_status_fail_explicitly(self):
        for item in [
            transaction(nonUniqueId=None),
            transaction(date=None),
            transaction(amount=True),
            transaction(bookingStatus="UNKNOWN"),
            transaction(accountKey="different"),
        ]:
            with self.subTest(item=item), self.assertRaises(HTTPException) as error:
                transaction_sync.booked_transactions([item], "test-key")
            self.assertEqual(error.exception.status_code, 502)

    def test_post_endpoint_passes_current_norwegian_date(self):
        with TestClient(main.app) as client, patch.object(
            transactions, "datetime"
        ) as clock, patch.object(
            transactions, "sync_transactions", new_callable=AsyncMock,
            return_value={"inserted": 1},
        ) as sync:
            clock.now.return_value = datetime(
                2026, 12, 16, tzinfo=ZoneInfo("Europe/Oslo")
            )
            response = client.post(
                "/sparebank/transactions/sync", params={"account_key": "test-key"}
            )
            invalid = client.post(
                "/sparebank/transactions/sync", params={"account_key": " "}
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"inserted": 1})
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(invalid.status_code, 422)
        sync.assert_awaited_once_with("test-key", date(2026, 12, 16))


class ConnectionLease:
    def __init__(self, connection):
        self.connection = connection

    async def __aenter__(self):
        return self.connection

    async def __aexit__(self, exc_type, exc_value, traceback):
        if exc_type:
            await self.connection.rollback()
        else:
            await self.connection.commit()


async def create_temporary_category_tables(connection):
    await connection.execute(
        """
        CREATE TEMPORARY TABLE spending_categories (
            id UUID PRIMARY KEY, name TEXT NOT NULL, normalized_name TEXT NOT NULL UNIQUE
        )
        """
    )
    await connection.execute(
        """
        CREATE TEMPORARY TABLE category_keywords (
            id UUID PRIMARY KEY,
            category_id UUID NOT NULL REFERENCES spending_categories(id) ON DELETE CASCADE,
            keyword TEXT NOT NULL,
            normalized_keyword TEXT NOT NULL,
            UNIQUE (category_id, normalized_keyword)
        )
        """
    )


async def create_temporary_transaction_table(connection):
    await connection.execute(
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


@unittest.skipUnless(os.getenv("RUN_POSTGRES_TESTS") == "1", "PostgreSQL test not requested")
class SyncPostgresTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.connection = await psycopg.AsyncConnection.connect(os.environ["DATABASE_URL"])
        await self.connection.execute("SET search_path TO pg_temp")
        await create_temporary_transaction_table(self.connection)
        await create_temporary_category_tables(self.connection)
        await self.connection.commit()
        self.addAsyncCleanup(self.connection.close)

    async def test_resync_preserves_ids_and_ambiguity_rolls_back(self):
        with patch.object(
            transaction_store.psycopg.AsyncConnection, "connect",
            new_callable=AsyncMock, return_value=ConnectionLease(self.connection),
        ), patch.object(
            transaction_sync.accounts, "fetch_accounts", new_callable=AsyncMock,
            return_value={"accounts": [{"key": "test-key", "accountNumber": "test-account"}]},
        ), patch.object(
            transaction_sync.bank_transactions, "fetch_transactions", new_callable=AsyncMock,
        ) as fetch:
            fetch.return_value = {"transactions": [
                transaction(), transaction(bookingStatus="PENDING")
            ]}
            first = await transaction_sync.sync_transactions("test-key", date(2026, 12, 16))
            cursor = await self.connection.execute(
                "SELECT id, data, present FROM bank_transactions"
            )
            original = await cursor.fetchone()
            self.assertEqual(first["inserted"], 1)
            self.assertEqual(first["skipped_pending"], 1)
            await transaction_store.set_transaction_category(original[0], "Groceries")

            fetch.return_value = {"transactions": [transaction(description="updated")]}
            second = await transaction_sync.sync_transactions("test-key", date(2026, 12, 16))
            cursor = await self.connection.execute(
                "SELECT id, data, present, category FROM bank_transactions"
            )
            updated = await cursor.fetchone()
            self.assertEqual(second["matched"], 1)
            self.assertEqual(original[0], updated[0])
            self.assertEqual(updated[1]["description"], "updated")
            self.assertTrue(updated[2])
            self.assertEqual(updated[3], "Groceries")

            fetch.return_value = {"transactions": [transaction(), transaction()]}
            with self.assertRaises(HTTPException) as error:
                await transaction_sync.sync_transactions("test-key", date(2026, 12, 16))
            self.assertEqual(error.exception.status_code, 409)
            cursor = await self.connection.execute(
                "SELECT id, data, present, category FROM bank_transactions"
            )
            self.assertEqual(await cursor.fetchone(), updated)

            fetch.return_value = {"transactions": []}
            last = await transaction_sync.sync_transactions("test-key", date(2026, 12, 16))
            cursor = await self.connection.execute("SELECT id, present FROM bank_transactions")
            self.assertEqual(last["missing"], 1)
            self.assertEqual(await cursor.fetchone(), (original[0], False))
            fetch.assert_awaited_with(
                "test-key", date(2026, 12, 1), date(2026, 12, 16),
                row_limit=transaction_sync.SYNC_ROW_LIMIT,
            )

    async def test_row_limit_stops_without_changing_existing_data(self):
        with patch.object(
            transaction_store.psycopg.AsyncConnection, "connect",
            new_callable=AsyncMock, return_value=ConnectionLease(self.connection),
        ), patch.object(
            transaction_sync.accounts, "fetch_accounts", new_callable=AsyncMock,
            return_value={"accounts": [{"key": "test-key", "accountNumber": "test-account"}]},
        ), patch.object(
            transaction_sync.bank_transactions, "fetch_transactions", new_callable=AsyncMock,
            return_value={"transactions": [transaction()]},
        ), patch.object(transaction_sync, "SYNC_ROW_LIMIT", 1):
            with self.assertRaises(HTTPException) as error:
                await transaction_sync.sync_transactions("test-key", date(2026, 12, 16))
            self.assertEqual(error.exception.status_code, 502)
            cursor = await self.connection.execute("SELECT count(*) FROM bank_transactions")
            self.assertEqual((await cursor.fetchone())[0], 0)
