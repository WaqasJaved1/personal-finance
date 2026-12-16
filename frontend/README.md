# Personal finance frontend

Local, single-user React + TypeScript app. Requires Node.js 22.12+ and npm.

## Run locally

For a containerized build-and-deploy pipeline with Nginx, see
[Docker deployment](../README.md). The steps below are for Vite development.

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

## Pages and navigation

- `/` opens the **Dashboard**, which reads stored transactions to show monthly expenditure.
- The small **Settings** link opens `/admin/transactions`.
- **Transactions** contains the bank connection, manual sync and stored list.
- **Categories** at `/admin/categories` contains category and keyword management.
- Admin navigation switches between these pages or returns to Dashboard.
  `/admin` redirects to Transactions. Unknown paths show a not-found page.

The app uses React Router with browser history. Direct links and reloads work
with the Vite dev server. Static hosting must serve `index.html` for frontend
routes while forwarding `/api/*` to the backend. The admin area is an
organizational separation, not an authentication or authorization mechanism.

## Dashboard

The dashboard shows total expenditure, a category bar chart (shares of total
spending), and a filled line comparing actual spending with a fixed **NOK 40,000**
monthly plan. Spending beyond the plan is shown explicitly; the line stops at
100% rather than overflowing.

The total and budget line share a compact horizontal card on desktop.
The category panel sizes naturally to its content, with all bars in one column.
Content can grow and scroll rather than clipping categories or amounts.
Smaller screens stack the budget card.

Figures include currently present stored transactions across all accounts,
from the first of the current month through today using `Europe/Oslo` dates.
Only negative NOK amounts count. Categories `Income` and `Transfers & savings`
are excluded, ignoring case and surrounding whitespace. Positive amounts,
including refunds, do not offset expenditure. Uncategorized spending is included;
category labels are grouped ignoring case. Non-NOK expense transactions are
flagged with currency/counts and excluded, never converted.

Amounts are summed with exact decimal arithmetic and rounded to two decimals
only for display. **Refresh dashboard** reloads the database without bank access
or a sync. Loading, no-spending and error states are shown; failed refreshes
explicitly mark any previous figures as potentially stale.

## Bank connection

There is no login-status endpoint. The app requests accounts when entering admin and
when **Check connection** is clicked. Only HTTP 401 means authorization is
needed; other failures are shown as errors, not a disconnected state.
Stored transactions load independently, even without bank access.

**Connect to SpareBank 1** navigates the entire tab through the proxy to
`/auth/login` and then to the bank. This is not a fetch request.
The existing state cookie has `/auth/callback` scope and is sent to the
backend callback on the same host. After the backend validates state,
exchanges the code and stores the refresh token, it redirects to the fixed
`FRONTEND_URL`. No tokens or OAuth codes are passed to the frontend.
The OAuth return URL remains the Dashboard. Open Settings then Transactions to
check the bank connection again after returning.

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
- **View transactions** defaults to Uncategorized only, showing rows whose
  category is `null`. Select All transactions to include categorized rows.
  Filtering is local, stays selected on
  reload and updates after category changes; it does not trigger a bank sync.
- Select an existing rule category from a row's dropdown or enter free text,
  then Save. The dropdown and text field share the same draft and keyword-review
  flow. Choices load once for the list, refresh after rule changes, and reload
  when returning from Categories. Failed choice loading has a retry control and
  does not prevent typing. Categories are trimmed on save, maximum 100 characters.
  Clear or save an empty field to send `null` (Uncategorized). Failed saves
  retain the draft and display an error. Category requests use database UUIDs.
- When assigning a category, **Create matching rule** is checked by default.
  Review or edit the keyword prefilled from the full transaction description
  before saving (1–100 characters). Uncheck it to save only the transaction
  label. Saving reuses an existing case-insensitive category/keyword or creates
  the missing entries, then refreshes transactions. Categories reload when
  their page is opened.
  Clearing a label never creates a rule. If the label saves but rule creation
  fails, an explicit error explains how to retry on the Categories page.
- Amounts remain decimal strings and are displayed without floating-point
  conversion or rounding.

## Category rules

Open **Settings**, then **Categories** to create, rename or delete rule categories and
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

- [App](./src/App.tsx) defines routes and the shared page shell.
- [Pages](./src/pages/) compose Dashboard, Transactions and Categories.
- [Admin layout](./src/layouts/AdminLayout.tsx) owns admin navigation, initial
  loading, transaction refreshes and shared busy state across its pages.
- [Bank](./src/features/bank/) owns connection checks, account selection and
  manual sync. Its hook manages requests and state; its panel renders the UI.
- [Transactions](./src/features/transactions/) owns stored-data loading,
  category persistence, the transaction table and per-row category drafts.
- [Categories](./src/features/categories/) owns rule management. Rule changes
  request a transaction refresh through a callback.
- [API client](./src/api.ts) owns HTTP calls, response validation and safe error
  messages. Feature modules do not call each other's backend operations.

Keep feature-specific state within its module and cross-feature coordination in
the admin layout. The existing [workflow tests](./src/App.test.tsx) exercise the routed UI
without depending on internal hook or module layout.

## Validation

```sh
npm test
npm run build
```

Tests use synthetic data only. The build performs strict TypeScript checking.
`dist/` is a static build. Vite's development proxy is not included in it;
the [Docker deployment](../README.md) provides Nginx for local static hosting,
frontend-route fallback, `/api` proxying and the fixed local OAuth callback.
Public hosting would still require TLS and an access-control review.
