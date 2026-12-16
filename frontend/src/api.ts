export interface Account {
  key: string;
  name?: string;
  accountNumber?: string;
}

export interface Transaction {
  id: string;
  booking_date: string;
  amount: string;
  currency: string;
  category: string | null;
  account_number: string;
  account_name: string | null;
  description: string | null;
}

export interface SyncResult {
  from_date: string;
  to_date: string;
  inserted: number;
  matched: number;
  missing: number;
  skipped_pending: number;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : 'An unexpected error occurred. Please try again.';
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError(502, 'The backend returned an invalid response.');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiError(502, 'The backend returned an invalid response.');
  }
  return value;
}

function nullableText(value: unknown): string | null {
  return value === null ? null : text(value);
}

async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      cache: 'no-store',
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(120_000)])
        : AbortSignal.timeout(120_000),
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError(0, 'Could not reach the backend or the request timed out. Check that it is running and retry.');
  }
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: 'Your bank connection needs authorization. Connect to SpareBank 1 again.',
      403: 'The bank denied access. Check your bank API permissions.',
      404: path.startsWith('/categories')
        ? 'This category or keyword no longer exists. Reload categories.'
        : 'This transaction no longer exists. Reload stored transactions.',
      409: path.startsWith('/categories')
        ? 'That category name or keyword already exists. Names are unique ignoring case; keywords must be unique within a category.'
        : 'Ambiguous transactions stopped the sync. No changes were saved. Resolve the ambiguity before trying again.',
      422: path.startsWith('/categories')
        ? 'Names and keywords must contain 1–100 characters after trimming.'
        : 'The request is invalid. Categories must be 1–100 characters, or cleared.',
      502: 'The bank or backend returned an error. Please try again.',
      503: 'Backend storage is unavailable. Check the database and backend configuration.',
    };
    // Do not display raw upstream error bodies: they can contain financial data.
    throw new ApiError(response.status, messages[response.status] ?? `Request failed (HTTP ${response.status}). Please try again.`);
  }
  if (response.status === 204) return undefined;
  try {
    return await response.json();
  } catch {
    throw new ApiError(502, 'The backend returned an invalid JSON response.');
  }
}

export async function getAccounts(signal?: AbortSignal): Promise<Account[]> {
  const data = record(await request('/sparebank/accounts', signal ? { signal } : {}));
  if (!Array.isArray(data.accounts)) throw new ApiError(502, 'Invalid account list.');
  return data.accounts.map((value: unknown) => {
    const account = record(value);
    const key = text(account.key);
    if (!key.trim()) throw new ApiError(502, 'An account has no usable key.');
    return {
      key,
      ...(typeof account.name === 'string' ? { name: account.name } : {}),
      ...(typeof account.accountNumber === 'string' ? { accountNumber: account.accountNumber } : {}),
    };
  });
}

export async function getTransactions(signal?: AbortSignal): Promise<Transaction[]> {
  const data = record(await request('/sparebank/transactions/stored', signal ? { signal } : {}));
  if (!Array.isArray(data.transactions)) throw new ApiError(502, 'Invalid stored transaction list.');
  return data.transactions.map((value: unknown) => {
    const row = record(value);
    const amount = text(row.amount);
    if (!/^-?\d+(\.\d+)?$/.test(amount)) throw new ApiError(502, 'Invalid transaction amount.');
    return {
      id: text(row.id),
      booking_date: text(row.booking_date),
      amount,
      currency: text(row.currency),
      category: nullableText(row.category),
      account_number: text(row.account_number),
      account_name: nullableText(row.account_name),
      description: nullableText(row.description),
    };
  });
}

export async function syncTransactions(accountKey: string): Promise<SyncResult> {
  const data = record(await request(
    `/sparebank/transactions/sync?${new URLSearchParams({ account_key: accountKey })}`,
    { method: 'POST' },
  ));
  function count(key: string): number {
    const value = data[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new ApiError(502, 'Invalid sync result.');
    }
    return value;
  }
  return {
    from_date: text(data.from_date),
    to_date: text(data.to_date),
    inserted: count('inserted'),
    matched: count('matched'),
    missing: count('missing'),
    skipped_pending: count('skipped_pending'),
  };
}

export async function updateCategory(id: string, category: string | null): Promise<string | null> {
  const data = record(await request(`/sparebank/transactions/${encodeURIComponent(id)}/category`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category }),
  }));
  if (text(data.id) !== id) throw new ApiError(502, 'The backend returned a different transaction.');
  return nullableText(data.category);
}

export interface CategoryKeyword {
  id: string;
  keyword: string;
}

export interface RuleCategory {
  id: string;
  name: string;
  keywords: CategoryKeyword[];
}

function parseKeyword(value: unknown): CategoryKeyword {
  const data = record(value);
  return { id: text(data.id), keyword: text(data.keyword) };
}

function parseCategory(value: unknown): RuleCategory {
  const data = record(value);
  if (!Array.isArray(data.keywords)) throw new ApiError(502, 'Invalid category keywords.');
  return { id: text(data.id), name: text(data.name), keywords: data.keywords.map(parseKeyword) };
}

function jsonBody(method: 'POST' | 'PATCH', body: { name: string } | { keyword: string }): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function categoryPath(id: string): string {
  return `/categories/${encodeURIComponent(id)}`;
}

export async function getCategories(signal?: AbortSignal): Promise<RuleCategory[]> {
  const data = record(await request('/categories', signal ? { signal } : {}));
  if (!Array.isArray(data.categories)) throw new ApiError(502, 'Invalid category list.');
  return data.categories.map(parseCategory);
}

export async function createRuleCategory(name: string): Promise<RuleCategory> {
  return parseCategory(await request('/categories', jsonBody('POST', { name })));
}

export async function renameRuleCategory(id: string, name: string): Promise<string> {
  const data = record(await request(categoryPath(id), jsonBody('PATCH', { name })));
  if (text(data.id) !== id) throw new ApiError(502, 'The backend returned a different category.');
  return text(data.name);
}

export async function deleteRuleCategory(id: string): Promise<void> {
  await request(categoryPath(id), { method: 'DELETE' });
}

export async function saveKeyword(categoryId: string, keyword: string, keywordId?: string): Promise<CategoryKeyword> {
  const path = `${categoryPath(categoryId)}/keywords${keywordId ? `/${encodeURIComponent(keywordId)}` : ''}`;
  const data = record(await request(path, jsonBody(keywordId ? 'PATCH' : 'POST', { keyword })));
  const saved = parseKeyword(data);
  if (text(data.category_id) !== categoryId || (keywordId && saved.id !== keywordId)) {
    throw new ApiError(502, 'The backend returned a different keyword.');
  }
  return saved;
}

export async function deleteKeyword(categoryId: string, keywordId: string): Promise<void> {
  await request(`${categoryPath(categoryId)}/keywords/${encodeURIComponent(keywordId)}`, { method: 'DELETE' });
}
