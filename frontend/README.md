# Personal finance frontend

Local, single-user React + TypeScript app. Requires Node.js 22.12+ and npm.

## Run locally

1. Start PostgreSQL and the FastAPI backend at `http://localhost:8000`.
   Follow the [backend setup](../backend/README.md) for credentials and token storage.
   Run Uvicorn from `backend/` with
   `./venv/bin/uvicorn main:app --host localhost --port 8000 --no-access-log`
   to avoid logging OAuth codes and account keys in request URLs.
2. Set `FRONTEND_URL=http://localhost:5173/` in `backend/.env`, then restart
   the backend. Keep the existing registered `BANK_REDIRECT_URI` pointing to
   the backend callback, normally `http://localhost:8000/auth/callback`.
3. In this directory run `npm ci`, then `npm run dev`.
4. Open **http://localhost:5173**. Use `localhost` consistently, not a mix of
   `localhost` and `127.0.0.1`: OAuth cookies are host-bound, not port-bound.

The dev server uses a fixed port and binds to localhost. `/api/*` requests
proxy to the backend without adding CORS or exposing bank credentials.
The app does not store tokens, transactions or categories in browser storage,
log financial data, or load third-party assets. Do not expose either server
or the database to a public network: the APIs are not application-authenticated.

## Bank connection

There is no login-status endpoint. The app requests accounts on startup and
when **Check connection** is clicked. Only HTTP 401 means authorization is
needed; other failures are shown as errors, not a disconnected state.
Stored transactions load independently, even without bank access.

**Connect to SpareBank 1** navigates the entire tab through the proxy to
`/auth/login` and then to the bank. This is not a fetch request.
The existing state cookie has `/auth/callback` scope and is sent to the
backend callback on the same host. After the backend validates state,
exchanges the code and stores the refresh token, it redirects to the fixed
`FRONTEND_URL`. No tokens or OAuth codes are passed to the frontend.
The app checks accounts again on return.

If `FRONTEND_URL` is unset, the callback retains its original JSON response.
On cancellation or callback failure, return to the app with browser history
or reopen its URL, then check the connection or reconnect. Callback errors
are not redirected as successful logins.

## Transactions

- Select an account; syncing sends its **key**, not its account number.
- **Sync this month** is manual only, using the backend's Norwegian date range.
  Success displays inserted, matched, missing and skipped-pending counts,
  then reloads stored rows. A 409 reports ambiguity and no saved changes.
- The stored list shows **all accounts**, independently of the sync selector.
  Reload fetches only the database; it never triggers a bank sync.
- **View transactions** defaults to All transactions. Select Uncategorized only
  to show rows whose category is `null`. Filtering is local, stays selected on
  reload and updates after category changes; it does not trigger a bank sync.
- Categories are free text, trimmed on save, maximum 100 characters.
  Clear or save an empty field to send `null` (Uncategorized). Failed saves
  retain the draft and display an error. Category requests use database UUIDs.
- When assigning a category, **Create matching rule** is checked by default.
  Review or edit the keyword prefilled from the full transaction description
  before saving (1–100 characters). Uncheck it to save only the transaction
  label. Saving reuses an existing case-insensitive category/keyword or creates
  the missing entries, then refreshes transactions and any open rule manager.
  Clearing a label never creates a rule. If the label saves but rule creation
  fails, an explicit error explains how to retry via Manage categories.
- Amounts remain decimal strings and are displayed without floating-point
  conversion or rounding.

## Category rules

Open **Manage categories** to create, rename or delete rule categories and
add, edit or delete their keywords. Deletions require confirmation. Names
and keywords are trimmed, required and limited to 100 characters. Category
names are case-insensitively unique; keywords are unique within each category.
Duplicate and missing-record errors are shown without discarding input.

Keywords match case-insensitive substrings in descriptions, cleaned descriptions
and merchant names. Matches in different categories leave a transaction
uncategorized. Keyword changes, category renames/deletions and sync apply rules
to all stored uncategorized transactions, across all accounts and including
missing records. The app reloads stored transactions after rule changes.
Existing non-null labels are preserved: renaming/deleting a rule category does
not rename/clear transaction labels. Label-only edits do not create rule
categories. Clearing a transaction label does not immediately reapply rules.
See [matching behavior and endpoints](../backend/README.md#automatic-category-rules).

## Frontend structure

- [App](./src/App.tsx) composes the page and coordinates initial loading,
  transaction refreshes and shared busy state.
- [Bank](./src/features/bank/) owns connection checks, account selection and
  manual sync. Its hook manages requests and state; its panel renders the UI.
- [Transactions](./src/features/transactions/) owns stored-data loading,
  category persistence, the transaction table and per-row category drafts.
- [Categories](./src/features/categories/) owns rule management and its
  expandable panel. Rule changes request a transaction refresh through a callback.
- [API client](./src/api.ts) owns HTTP calls, response validation and safe error
  messages. Feature modules do not call each other's backend operations.

Keep feature-specific state within its module and cross-feature coordination in
App. The existing [workflow tests](./src/App.test.tsx) exercise the composed UI
without depending on internal hook or module layout.

## Validation

```sh
npm test
npm run build
```

Tests use synthetic data only. The build performs strict TypeScript checking.
`dist/` is a static build, not a deployment solution. Vite's development proxy
is not included in it; production hosting would require a local reverse proxy
for `/api`, an appropriate fixed OAuth return URL, and an access-control review.
