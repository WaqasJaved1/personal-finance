import os
import unittest
from unittest.mock import AsyncMock, patch

import psycopg
from cryptography.fernet import Fernet

import auth
import token_store
from token_store import TokenStore, TokenStoreError


class TokenStoreTests(unittest.IsolatedAsyncioTestCase):
    async def test_invalid_key_fails_before_connecting(self):
        with patch.dict(
            os.environ, {"DATABASE_URL": "postgresql://unused", "BANK_TOKEN_ENCRYPTION_KEY": "invalid"}
        ), patch.object(
            token_store.psycopg.AsyncConnection, "connect", new_callable=AsyncMock
        ) as connect:
            with self.assertRaises(TokenStoreError):
                async with token_store.open_store():
                    self.fail("Invalid key must not open the store")
            connect.assert_not_awaited()

    async def test_stores_encrypted_token_and_rejects_wrong_key(self):
        connection = AsyncMock()
        cipher = Fernet(Fernet.generate_key())
        store = TokenStore(connection, cipher)
        await store.save("private-refresh-token")
        encrypted = connection.execute.await_args.args[1][0]
        self.assertNotIn("private-refresh-token", encrypted)

        cursor = AsyncMock()
        cursor.fetchone.return_value = (encrypted,)
        connection.execute.return_value = cursor
        self.assertEqual(await store.load(), "private-refresh-token")
        with self.assertRaises(TokenStoreError):
            await TokenStore(connection, Fernet(Fernet.generate_key())).load()

    @unittest.skipUnless(
        os.getenv("RUN_POSTGRES_TESTS") == "1", "PostgreSQL test not requested"
    )
    async def test_postgres_round_trip_in_temporary_table(self):
        connection = await psycopg.AsyncConnection.connect(
            os.environ["DATABASE_URL"]
        )
        try:
            await connection.execute(
                """
                CREATE TEMPORARY TABLE bank_refresh_token (
                    id SMALLINT PRIMARY KEY CHECK (id = 1),
                    encrypted_token TEXT NOT NULL
                )
                """
            )
            key = Fernet.generate_key().decode("ascii")
            with patch.dict(os.environ, {"BANK_TOKEN_ENCRYPTION_KEY": key}), patch.object(
                token_store.psycopg.AsyncConnection, "connect",
                new_callable=AsyncMock, return_value=connection,
            ):
                async with token_store.open_store() as store:
                    await store.save("test-token")
                    self.assertEqual(await store.load(), "test-token")
                    cursor = await connection.execute(
                        "SELECT encrypted_token FROM bank_refresh_token WHERE id = 1"
                    )
                    encrypted = (await cursor.fetchone())[0]
                    self.assertNotIn("test-token", encrypted)
                    await store.save(None)
                    self.assertIsNone(await store.load())
        finally:
            await connection.close()
