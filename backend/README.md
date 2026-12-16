# Backend token storage

The backend stores the bank refresh token encrypted in PostgreSQL. Access tokens
remain in memory. When the server restarts, the first bank API request uses the
stored refresh token to obtain a new access token.

1. Install the backend requirements in the virtual environment.
2. Set `DATABASE_URL` in `backend/.env`.
3. Generate an encryption key with:
   `./venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`
4. Add the generated value to `backend/.env` as `BANK_TOKEN_ENCRYPTION_KEY`.
   Keep it secret and back it up separately from the database. Losing or changing
   the key makes the stored token unreadable.
5. Start PostgreSQL and the backend, then complete `/auth/login` once. The backend
   creates the token table on first use; the database user needs table-creation
   permissions.

The token store is for one bank connection and the endpoints are not protected
by application authentication. Keep the server local. Token expiry is not
tracked yet; `/auth/refresh` can be used to refresh an expired access token.

## Local frontend and OAuth return

For the local Docker/Nginx deployment, see the [deployment setup](../README.md).
It supplies bank configuration at runtime and uses the Nginx callback on
`http://localhost:8080/auth/callback`, without exposing the backend's port.

See the [React frontend](../frontend/README.md) for local setup and usage.
Set `FRONTEND_URL=http://localhost:5173/` in `backend/.env` and restart the
backend to redirect successful OAuth callbacks to the app. The value is a
fixed local HTTP app root (localhost, 127.0.0.1 or ::1), not a request-supplied
return URL. Leave it unset to preserve the existing JSON callback response.
Errors still return backend errors, not success redirects.

Keep the bank-registered `BANK_REDIRECT_URI` pointing to the backend's
`/auth/callback`; use the same hostname for the app and callback so the
browser sends the OAuth state cookie. The redirect happens only after token
exchange and persistence; no bank tokens are sent to the frontend.
The frontend checks `/sparebank/accounts` for usable bank access rather than
assuming that returning from the bank means login succeeded. Only a 401
signals that authorization is needed; database and upstream errors remain errors.
Run locally with `./venv/bin/uvicorn main:app --host localhost --port 8000 --no-access-log`
from this directory. Disable request URL logging in any other local proxy too:
OAuth callback codes and account keys appear in query strings.

## Viewing transactions

`GET /sparebank/transactions?account_key=...` fetches one account's transactions
directly from the bank without storing them. Use the `key` returned by
`/sparebank/accounts`. The optional `from_date` and `to_date` parameters use
`YYYY-MM-DD`; missing dates default respectively to the first of the current
month and today in Norwegian time. The start must not be later than the end.
The bank controls any response limits, and this endpoint does not paginate.

The endpoint requests both recent and historical transactions. The bank may
report a partial response; the endpoint returns an error rather than presenting
incomplete data as a successful response. Transaction IDs can change between
sessions, so they cannot be used as durable identifiers for a future sync.

## Syncing booked transactions

`POST /sparebank/transactions/sync?account_key=...` manually syncs one account
for the current month through today, using Norwegian time. It skips pending
transactions and returns counts for inserted, matched, missing and skipped
transactions. The bank's date filter uses transaction date; a transaction's
booking date may differ.

The backend assigns a UUID and matches booked transactions by account number,
month, `nonUniqueId`, booking date, amount and currency. These fields are a
best-effort match, not a bank-guaranteed identifier. Ambiguous matches stop the
entire sync with HTTP 409; missing matching fields also stop it. A successful
sync marks previously stored records absent from the bank response as
`present = false` instead of deleting them. Changed matching fields create a
new record and mark the previous one absent.

The request asks the bank for up to 10,000 rows and stops at that limit.
SpareBank 1 may impose other limits, so completeness cannot be guaranteed.
The sync doesn't run automatically. Transaction data, including account and
payment details, is stored in PostgreSQL **without application-level
encryption**. Protect the database and backups, and keep the unauthenticated
backend local.

## Categorizing stored transactions

`GET /sparebank/transactions/stored` lists currently present synced transactions,
including their database UUID and category. Amounts are returned as decimal
strings. Set a category with
`PATCH /sparebank/transactions/{transaction_id}/category` and a JSON body such
as `{"category": "Groceries"}`; use `{"category": null}` to clear it.
Categories are free text, and `null` means Uncategorized.

The backend adds the nullable column automatically on the first transaction
store access. The database user must own the existing table to alter it.
Categories are retained when a transaction matches during sync. If matching
fields change and sync creates a new record, it may be categorized by a rule.

## Automatic category rules

Manage categories and their keywords with these JSON endpoints:

| Method | Path | Body |
| --- | --- | --- |
| GET | `/categories` | — |
| POST | `/categories` | `{"name": "Grocery"}` |
| PATCH | `/categories/{category_id}` | `{"name": "Food"}` |
| DELETE | `/categories/{category_id}` | — |
| POST | `/categories/{category_id}/keywords` | `{"keyword": "kiwi"}` |
| PATCH | `/categories/{category_id}/keywords/{keyword_id}` | `{"keyword": "rema"}` |
| DELETE | `/categories/{category_id}/keywords/{keyword_id}` | — |

`GET /categories` returns `{"categories": [{"id": "...", "name": "Grocery",
"keywords": [{"id": "...", "keyword": "kiwi"}]}]}`. IDs are UUIDs. Names
and keywords are trimmed and must contain 1–100 characters. Category names
are case-insensitively unique; keywords are unique within each category.
The same keyword can be used in different categories. Duplicates return 409,
missing IDs return 404, and invalid input returns 422.

Keywords match case-insensitive substrings in the bank transaction's
`description`, `cleanedDescription`, or `merchant.name`. Multiple matches in
the same category are fine. If rules from different categories match, the
transaction stays uncategorized.

Adding, editing, or deleting a keyword, renaming or deleting a category, and
running a sync apply the current rules to **all stored uncategorized**
transactions, including other accounts and records no longer present at the
bank. Existing non-null categories, whether assigned manually or by a rule,
are never changed by these operations. Clearing a category leaves it uncategorized
until rules are next applied. Renaming or deleting a category does not rename
or clear existing transaction labels; deleting it also deletes its keywords.

These are separate from free-text transaction categories: a manually assigned
category does not automatically create a rule category. The backend creates
the rule tables on first use; the database user needs table-creation permissions.
