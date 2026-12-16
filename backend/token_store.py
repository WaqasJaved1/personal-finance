import os
from contextlib import asynccontextmanager
from typing import Optional

import psycopg
from cryptography.fernet import Fernet, InvalidToken


class TokenStoreError(Exception):
    pass


class TokenStore:
    def __init__(self, connection, cipher: Fernet):
        self.connection = connection
        self.cipher = cipher

    async def load(self) -> Optional[str]:
        cursor = await self.connection.execute(
            "SELECT encrypted_token FROM bank_refresh_token WHERE id = 1"
        )
        row = await cursor.fetchone()
        if row is None:
            return None
        try:
            return self.cipher.decrypt(row[0].encode("ascii")).decode("utf-8")
        except (InvalidToken, UnicodeError) as exc:
            raise TokenStoreError("Unable to decrypt the stored bank token") from exc

    async def save(self, token: Optional[str]) -> None:
        if token is None:
            await self.connection.execute(
                "DELETE FROM bank_refresh_token WHERE id = 1"
            )
            return
        encrypted = self.cipher.encrypt(token.encode("utf-8")).decode("ascii")
        await self.connection.execute(
            """
            INSERT INTO bank_refresh_token (id, encrypted_token) VALUES (1, %s)
            ON CONFLICT (id) DO UPDATE SET encrypted_token = EXCLUDED.encrypted_token
            """,
            (encrypted,),
        )


@asynccontextmanager
async def open_store():
    database_url = os.getenv("DATABASE_URL")
    key = os.getenv("BANK_TOKEN_ENCRYPTION_KEY")
    if not database_url or not key:
        raise TokenStoreError("Database URL or bank token encryption key is not configured")
    try:
        cipher = Fernet(key.encode("ascii"))
    except (ValueError, UnicodeError) as exc:
        raise TokenStoreError("Bank token encryption key is invalid") from exc

    try:
        async with await psycopg.AsyncConnection.connect(database_url) as connection:
            # Serialize refreshes, including across processes, to protect rotated tokens.
            await connection.execute("SELECT pg_advisory_xact_lock(756473281)")
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS bank_refresh_token (
                    id SMALLINT PRIMARY KEY CHECK (id = 1),
                    encrypted_token TEXT NOT NULL
                )
                """
            )
            yield TokenStore(connection, cipher)
    except psycopg.Error as exc:
        raise TokenStoreError("Bank token database operation failed") from exc
