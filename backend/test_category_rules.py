import os
import unittest
from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import psycopg
from fastapi import HTTPException
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

import categories
import category_rules
import main
import transaction_store
import transaction_sync
from test_transaction_sync import (
    ConnectionLease,
    create_temporary_category_tables,
    create_temporary_transaction_table,
    transaction,
)


class MatchingTests(unittest.TestCase):
    def test_case_insensitive_matching_and_conflicts(self):
        rules = [("Grocery", "kiwi"), ("Grocery", "rema"), ("Other", "pizza")]
        self.assertEqual(
            category_rules.match_category({"description": "KIWI Rema"}, rules), "Grocery"
        )
        self.assertEqual(
            category_rules.match_category({"merchant": {"name": "Rema 1000"}}, rules),
            "Grocery",
        )
        self.assertEqual(
            category_rules.match_category({"cleanedDescription": "KiWi"}, rules), "Grocery"
        )
        self.assertIsNone(category_rules.match_category({"description": "kiwi pizza"}, rules))
        self.assertIsNone(category_rules.match_category({"description": "unknown"}, rules))


class CategoryRuleEndpointTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)

    def test_management_endpoints_and_validation(self):
        category_id, keyword_id = uuid4(), uuid4()
        with patch.object(
            categories.category_rules, "create_category", new_callable=AsyncMock,
            return_value={"id": category_id, "name": "Grocery", "keywords": []},
        ) as create_category, patch.object(
            categories.category_rules, "list_categories", new_callable=AsyncMock,
            return_value={"categories": []},
        ), patch.object(
            categories.category_rules, "rename_category", new_callable=AsyncMock,
            return_value={"id": category_id, "name": "Food"},
        ) as rename, patch.object(
            categories.category_rules, "create_keyword", new_callable=AsyncMock,
            return_value={"id": keyword_id, "category_id": category_id, "keyword": "Kiwi"},
        ) as create_keyword, patch.object(
            categories.category_rules, "update_keyword", new_callable=AsyncMock,
            return_value={"id": keyword_id, "category_id": category_id, "keyword": "Rema"},
        ) as update_keyword, patch.object(
            categories.category_rules, "delete_keyword", new_callable=AsyncMock,
        ) as delete_keyword, patch.object(
            categories.category_rules, "delete_category", new_callable=AsyncMock,
        ) as delete_category:
            path = f"/categories/{category_id}"
            created = self.client.post("/categories", json={"name": " Grocery "})
            listing = self.client.get("/categories")
            renamed = self.client.patch(path, json={"name": "Food"})
            added = self.client.post(f"{path}/keywords", json={"keyword": " Kiwi "})
            edited = self.client.patch(f"{path}/keywords/{keyword_id}", json={"keyword": "Rema"})
            removed = self.client.delete(f"{path}/keywords/{keyword_id}")
            deleted = self.client.delete(path)
            invalid = self.client.post("/categories", json={"name": "  "})
            invalid_keyword = self.client.post(f"{path}/keywords", json={"keyword": ""})

        self.assertEqual(created.status_code, 201)
        self.assertEqual(listing.json(), {"categories": []})
        self.assertEqual(listing.headers["cache-control"], "no-store")
        self.assertEqual(renamed.status_code, 200)
        self.assertEqual(added.status_code, 201)
        self.assertEqual(edited.status_code, 200)
        self.assertEqual(removed.status_code, 204)
        self.assertEqual(deleted.status_code, 204)
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(invalid_keyword.status_code, 422)
        create_category.assert_awaited_once_with("Grocery")
        rename.assert_awaited_once_with(category_id, "Food")
        create_keyword.assert_awaited_once_with(category_id, "Kiwi")
        update_keyword.assert_awaited_once_with(category_id, keyword_id, "Rema")
        delete_keyword.assert_awaited_once_with(category_id, keyword_id)
        delete_category.assert_awaited_once_with(category_id)


@unittest.skipUnless(os.getenv("RUN_POSTGRES_TESTS") == "1", "PostgreSQL test not requested")
class CategoryRulePostgresTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.connection = await psycopg.AsyncConnection.connect(os.environ["DATABASE_URL"])
        await self.connection.execute("SET search_path TO pg_temp")
        await create_temporary_transaction_table(self.connection)
        await self.connection.execute("ALTER TABLE bank_transactions ADD COLUMN category TEXT")
        await create_temporary_category_tables(self.connection)
        await self.connection.commit()
        self.addAsyncCleanup(self.connection.close)

        self.connect_patch = patch.object(
            transaction_store.psycopg.AsyncConnection, "connect",
            new_callable=AsyncMock, return_value=ConnectionLease(self.connection),
        )
        self.connect_patch.start()
        self.addCleanup(self.connect_patch.stop)

    async def add_stored(self, reference, data, category=None):
        transaction_id = uuid4()
        await self.connection.execute(
            """
            INSERT INTO bank_transactions
                (id, account_number, period_start, non_unique_id, booking_date,
                 amount, currency, data, category)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (transaction_id, "test-account", date(2026, 12, 1), reference,
             date(2026, 12, 5), Decimal("-12.34"), "NOK", Jsonb(data), category),
        )
        await self.connection.commit()
        return transaction_id

    async def get_category(self, transaction_id):
        cursor = await self.connection.execute(
            "SELECT category FROM bank_transactions WHERE id = %s", (transaction_id,)
        )
        return (await cursor.fetchone())[0]

    async def test_rule_changes_apply_only_to_uncategorized_and_handle_conflicts(self):
        kiwi = await self.add_stored("1", {"description": "KIWI Oslo"})
        manual = await self.add_stored("2", {"description": "Kiwi"}, "Manual")
        rema = await self.add_stored("3", {"merchant": {"name": "REMA 1000"}})
        grocery = await category_rules.create_category("Grocery")
        kiwi_rule = await category_rules.create_keyword(grocery["id"], "kiwi")
        self.assertEqual(await self.get_category(kiwi), "Grocery")
        self.assertEqual(await self.get_category(manual), "Manual")
        await category_rules.create_keyword(grocery["id"], "rema")
        self.assertEqual(await self.get_category(rema), "Grocery")

        await transaction_store.set_transaction_category(manual, None)
        await category_rules.update_keyword(grocery["id"], kiwi_rule["id"], "KIWI")
        self.assertEqual(await self.get_category(manual), "Grocery")

        other = await category_rules.create_category("Other")
        conflicting_rule = await category_rules.create_keyword(other["id"], "kiwi")
        ambiguous = await self.add_stored("4", {"description": "Kiwi"})
        await category_rules.create_keyword(other["id"], "unrelated")
        self.assertIsNone(await self.get_category(ambiguous))
        self.assertEqual(await self.get_category(kiwi), "Grocery")

        await category_rules.delete_keyword(other["id"], conflicting_rule["id"])
        self.assertEqual(await self.get_category(ambiguous), "Grocery")
        await category_rules.delete_category(other["id"])
        await category_rules.rename_category(grocery["id"], "Food")
        self.assertEqual(await self.get_category(kiwi), "Grocery")
        fresh = await self.add_stored("5", {"description": "Kiwi"})
        await category_rules.create_keyword(grocery["id"], "new rule")
        self.assertEqual(await self.get_category(fresh), "Food")
        await category_rules.delete_category(grocery["id"])
        self.assertEqual(await self.get_category(fresh), "Food")
        self.assertEqual(await category_rules.list_categories(), {"categories": []})

    async def test_duplicate_and_missing_rules_are_reported(self):
        category = await category_rules.create_category("Grocery")
        await category_rules.create_keyword(category["id"], "Kiwi")
        with self.assertRaises(HTTPException) as duplicate_category:
            await category_rules.create_category("grocery")
        self.assertEqual(duplicate_category.exception.status_code, 409)
        with self.assertRaises(HTTPException) as duplicate_keyword:
            await category_rules.create_keyword(category["id"], "kiwi")
        self.assertEqual(duplicate_keyword.exception.status_code, 409)
        with self.assertRaises(HTTPException) as missing:
            await category_rules.delete_keyword(category["id"], uuid4())
        self.assertEqual(missing.exception.status_code, 404)

    async def test_sync_categorizes_new_booked_transactions_and_keeps_manual_edits(self):
        category = await category_rules.create_category("Grocery")
        await category_rules.create_keyword(category["id"], "rema")
        previous = await self.add_stored("previous", {"description": "Rema"})
        with patch.object(
            transaction_sync.accounts, "fetch_accounts", new_callable=AsyncMock,
            return_value={"accounts": [{"key": "test-key", "accountNumber": "test-account"}]},
        ), patch.object(
            transaction_sync.bank_transactions, "fetch_transactions", new_callable=AsyncMock,
            return_value={"transactions": [transaction(description="REMA 1000")]},
        ):
            await transaction_sync.sync_transactions("test-key", date(2026, 12, 16))
            cursor = await self.connection.execute(
                "SELECT id, category FROM bank_transactions WHERE present = TRUE"
            )
            transaction_id, auto_category = await cursor.fetchone()
            self.assertEqual(auto_category, "Grocery")
            self.assertEqual(await self.get_category(previous), "Grocery")
            await transaction_store.set_transaction_category(transaction_id, "Manual")
            await transaction_sync.sync_transactions("test-key", date(2026, 12, 16))
            self.assertEqual(await self.get_category(transaction_id), "Manual")

    async def test_rule_changes_roll_back_if_classification_fails(self):
        category = await category_rules.create_category("Grocery")
        await self.add_stored("invalid", ["invalid transaction data"])
        with self.assertRaises(HTTPException) as error:
            await category_rules.create_keyword(category["id"], "kiwi")
        self.assertEqual(error.exception.status_code, 500)
        listing = await category_rules.list_categories()
        self.assertEqual(listing["categories"][0]["keywords"], [])

    async def test_sync_rolls_back_if_classification_fails(self):
        category = await category_rules.create_category("Grocery")
        await category_rules.create_keyword(category["id"], "rema")
        await self.add_stored("invalid", ["invalid transaction data"])
        with patch.object(
            transaction_sync.accounts, "fetch_accounts", new_callable=AsyncMock,
            return_value={"accounts": [{"key": "test-key", "accountNumber": "test-account"}]},
        ), patch.object(
            transaction_sync.bank_transactions, "fetch_transactions", new_callable=AsyncMock,
            return_value={"transactions": [transaction(description="REMA")]},
        ):
            with self.assertRaises(HTTPException) as error:
                await transaction_sync.sync_transactions("test-key", date(2026, 12, 16))
        self.assertEqual(error.exception.status_code, 500)
        cursor = await self.connection.execute(
            "SELECT non_unique_id, present FROM bank_transactions"
        )
        self.assertEqual(await cursor.fetchall(), [("invalid", True)])
