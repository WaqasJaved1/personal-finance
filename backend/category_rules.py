from uuid import UUID, uuid4

import psycopg
from fastapi import HTTPException

from transaction_store import open_transaction_store


async def ensure_category_tables(connection):
    await connection.execute(
        """
        CREATE TABLE IF NOT EXISTS spending_categories (
            id UUID PRIMARY KEY,
            name TEXT NOT NULL,
            normalized_name TEXT NOT NULL UNIQUE
        )
        """
    )
    await connection.execute(
        """
        CREATE TABLE IF NOT EXISTS category_keywords (
            id UUID PRIMARY KEY,
            category_id UUID NOT NULL REFERENCES spending_categories(id) ON DELETE CASCADE,
            keyword TEXT NOT NULL,
            normalized_keyword TEXT NOT NULL,
            UNIQUE (category_id, normalized_keyword)
        )
        """
    )


def match_category(transaction, rules):
    if not isinstance(transaction, dict):
        raise HTTPException(status_code=500, detail="Invalid stored transaction data")
    merchant = transaction.get("merchant")
    fields = [transaction.get("description"), transaction.get("cleanedDescription")]
    if isinstance(merchant, dict):
        fields.append(merchant.get("name"))
    texts = [field.casefold() for field in fields if isinstance(field, str)]
    matches = {
        category for category, keyword in rules
        if any(keyword in text for text in texts)
    }
    return next(iter(matches)) if len(matches) == 1 else None


async def apply_rules_to_uncategorized(connection):
    cursor = await connection.execute(
        """
        SELECT c.name, k.normalized_keyword
        FROM spending_categories AS c
        JOIN category_keywords AS k ON k.category_id = c.id
        """
    )
    rules = await cursor.fetchall()
    if not rules:
        return
    cursor = await connection.execute(
        "SELECT id, data FROM bank_transactions WHERE category IS NULL"
    )
    updates = []
    for transaction_id, transaction in await cursor.fetchall():
        category = match_category(transaction, rules)
        if category is not None:
            updates.append((category, transaction_id))
    if updates:
        async with connection.cursor() as cursor:
            await cursor.executemany(
                "UPDATE bank_transactions SET category = %s WHERE id = %s AND category IS NULL",
                updates,
            )


async def list_categories():
    async with open_transaction_store() as connection:
        await ensure_category_tables(connection)
        cursor = await connection.execute(
            """
            SELECT c.id, c.name, k.id, k.keyword
            FROM spending_categories AS c
            LEFT JOIN category_keywords AS k ON k.category_id = c.id
            ORDER BY c.normalized_name, k.normalized_keyword, k.id
            """
        )
        categories = {}
        for category_id, name, keyword_id, keyword in await cursor.fetchall():
            if category_id not in categories:
                categories[category_id] = {"id": category_id, "name": name, "keywords": []}
            if keyword_id is not None:
                categories[category_id]["keywords"].append({"id": keyword_id, "keyword": keyword})
        return {"categories": list(categories.values())}


async def create_category(name: str):
    async with open_transaction_store() as connection:
        await ensure_category_tables(connection)
        category_id = uuid4()
        try:
            await connection.execute(
                "INSERT INTO spending_categories (id, name, normalized_name) VALUES (%s, %s, %s)",
                (category_id, name, name.casefold()),
            )
        except psycopg.errors.UniqueViolation as exc:
            raise HTTPException(status_code=409, detail="Category already exists") from exc
        return {"id": category_id, "name": name, "keywords": []}


async def rename_category(category_id: UUID, name: str):
    async with open_transaction_store() as connection:
        await ensure_category_tables(connection)
        try:
            cursor = await connection.execute(
                """
                UPDATE spending_categories SET name = %s, normalized_name = %s
                WHERE id = %s RETURNING id, name
                """,
                (name, name.casefold(), category_id),
            )
        except psycopg.errors.UniqueViolation as exc:
            raise HTTPException(status_code=409, detail="Category already exists") from exc
        row = await cursor.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Category not found")
        await apply_rules_to_uncategorized(connection)
        return {"id": row[0], "name": row[1]}


async def delete_category(category_id: UUID):
    async with open_transaction_store() as connection:
        await ensure_category_tables(connection)
        cursor = await connection.execute(
            "DELETE FROM spending_categories WHERE id = %s RETURNING id", (category_id,)
        )
        if await cursor.fetchone() is None:
            raise HTTPException(status_code=404, detail="Category not found")
        await apply_rules_to_uncategorized(connection)


async def create_keyword(category_id: UUID, keyword: str):
    async with open_transaction_store() as connection:
        await ensure_category_tables(connection)
        cursor = await connection.execute(
            "SELECT id FROM spending_categories WHERE id = %s", (category_id,)
        )
        if await cursor.fetchone() is None:
            raise HTTPException(status_code=404, detail="Category not found")
        keyword_id = uuid4()
        try:
            await connection.execute(
                """
                INSERT INTO category_keywords (id, category_id, keyword, normalized_keyword)
                VALUES (%s, %s, %s, %s)
                """,
                (keyword_id, category_id, keyword, keyword.casefold()),
            )
        except psycopg.errors.UniqueViolation as exc:
            raise HTTPException(status_code=409, detail="Keyword already exists in category") from exc
        await apply_rules_to_uncategorized(connection)
        return {"id": keyword_id, "category_id": category_id, "keyword": keyword}


async def update_keyword(category_id: UUID, keyword_id: UUID, keyword: str):
    async with open_transaction_store() as connection:
        await ensure_category_tables(connection)
        try:
            cursor = await connection.execute(
                """
                UPDATE category_keywords SET keyword = %s, normalized_keyword = %s
                WHERE id = %s AND category_id = %s RETURNING id, category_id, keyword
                """,
                (keyword, keyword.casefold(), keyword_id, category_id),
            )
        except psycopg.errors.UniqueViolation as exc:
            raise HTTPException(status_code=409, detail="Keyword already exists in category") from exc
        row = await cursor.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Keyword not found")
        await apply_rules_to_uncategorized(connection)
        return {"id": row[0], "category_id": row[1], "keyword": row[2]}


async def delete_keyword(category_id: UUID, keyword_id: UUID):
    async with open_transaction_store() as connection:
        await ensure_category_tables(connection)
        cursor = await connection.execute(
            """
            DELETE FROM category_keywords
            WHERE id = %s AND category_id = %s RETURNING id
            """,
            (keyword_id, category_id),
        )
        if await cursor.fetchone() is None:
            raise HTTPException(status_code=404, detail="Keyword not found")
        await apply_rules_to_uncategorized(connection)
