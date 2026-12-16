import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

const transaction = {
  id: 'b1d5a5d6-efc2-4405-a589-aed2ce82a961',
  booking_date: '2026-12-05',
  amount: '-12.3400',
  currency: 'NOK',
  category: null,
  account_number: 'synthetic-account',
  account_name: 'Test account',
  description: 'Synthetic purchase',
};
const accounts = { accounts: [
  { key: 'first-key', name: 'First account' },
  { key: 'key /+?', name: 'Test account', accountNumber: 'synthetic-account' },
] };
const result = {
  from_date: '2026-12-01', to_date: '2026-12-16',
  inserted: 1, matched: 2, missing: 3, skipped_pending: 4,
};

function respond(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

function mockBackend(options: { accountStatus?: number; storedStatus?: number; rows?: typeof transaction[]; syncStatus?: number; patchStatus?: number } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/sparebank/accounts') return respond(accounts, options.accountStatus ?? 200);
    if (url === '/api/sparebank/transactions/stored') {
      return respond({ transactions: options.rows ?? [transaction] }, options.storedStatus ?? 200);
    }
    if (url.startsWith('/api/sparebank/transactions/sync?')) return respond(result, options.syncStatus ?? 200);
    if (url.endsWith('/category')) {
      const body: unknown = JSON.parse(String(init?.body));
      return respond({ id: transaction.id, ...(typeof body === 'object' && body !== null ? body : {}) }, options.patchStatus ?? 200);
    }
    throw new Error('Unexpected synthetic test request');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('finance workflow', () => {
  it('shows loading and empty states without syncing automatically', async () => {
    const fetchMock = mockBackend({ rows: [] });
    render(<App />);
    expect(screen.getByText('Loading bank accounts…')).toBeTruthy();
    expect(screen.getByText('Loading stored transactions…')).toBeTruthy();
    await screen.findByText('No stored transactions yet');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('offers top-level authorization on 401 while keeping stored transactions available', async () => {
    mockBackend({ accountStatus: 401 });
    render(<App />);
    const connect = await screen.findByRole('link', { name: 'Connect to SpareBank 1' });
    expect(connect.getAttribute('href')).toBe('/api/auth/login');
    expect(await screen.findByText('Synthetic purchase')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sync this month' })).toBeNull();
  });

  it('does not confuse storage or bank failures with a disconnected bank', async () => {
    mockBackend({ accountStatus: 503, storedStatus: 503 });
    render(<App />);
    await screen.findByText('Connection unavailable');
    expect(screen.queryByText('Not connected')).toBeNull();
    expect((await screen.findAllByRole('alert')).length).toBe(2);
    expect(screen.queryByText('No stored transactions yet')).toBeNull();
  });

  it('handles an empty bank account list without offering sync', async () => {
    const fetchMock = mockBackend({ rows: [] });
    fetchMock.mockImplementationOnce(async () => respond({ accounts: [] }));
    render(<App />);
    expect(await screen.findByText('No accounts are available from the bank.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sync this month' })).toBeNull();
  });

  it('uses the account key for manual sync, displays every count and reloads stored rows', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend();
    render(<App />);
    const sync = await screen.findByRole('button', { name: 'Sync this month' });
    await screen.findByText('Synthetic purchase');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Account to sync' }), 'key /+?');
    await user.click(sync);
    await screen.findByText('Sync completed');
    expect(screen.getByText('1 inserted · 2 matched · 3 marked missing · 4 pending skipped')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sparebank/transactions/sync?account_key=key+%2F%2B%3F',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/sparebank/transactions/stored')).toHaveLength(2);
  });

  it('reports ambiguous syncs without claiming success or removing stored rows', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend({ syncStatus: 409 });
    render(<App />);
    await screen.findByText('Synthetic purchase');
    await user.click(await screen.findByRole('button', { name: 'Sync this month' }));
    expect((await screen.findByRole('alert')).textContent).toContain('No changes were saved');
    expect(screen.queryByText('Sync completed')).toBeNull();
    expect(screen.getByText('Synthetic purchase')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('patches by database UUID, trims free text, clears with null and preserves decimal strings', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend();
    render(<App />);
    await screen.findByText('Synthetic purchase');
    const row = screen.getByText('Synthetic purchase').closest('tr')!;
    const input = within(row).getByRole('textbox');
    await user.type(input, '  Groceries  ');
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    await screen.findByText('Category saved');
    expect(fetchMock).toHaveBeenLastCalledWith(
      `/api/sparebank/transactions/${transaction.id}/category`,
      expect.objectContaining({ method: 'PATCH', body: '{"category":"Groceries"}' }),
    );
    await user.click(within(row).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(''));
    expect(fetchMock).toHaveBeenLastCalledWith(
      `/api/sparebank/transactions/${transaction.id}/category`,
      expect.objectContaining({ body: '{"category":null}' }),
    );
    expect(within(row).getByText('-12.3400')).toBeTruthy();
  });

  it('keeps unsaved category text on failure and allows retry', async () => {
    const user = userEvent.setup();
    mockBackend({ patchStatus: 503 });
    render(<App />);
    const input = await screen.findByRole('textbox');
    await user.type(input, 'Travel');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('storage is unavailable');
    expect((input as HTMLInputElement).value).toBe('Travel');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText('Category saved')).toBeNull();
  });

  it('shows a network error and can retry the connection', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend({ rows: [] });
    fetchMock.mockRejectedValueOnce(new TypeError('Synthetic network error'));
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain('Could not reach the backend');
    await user.click(screen.getByRole('button', { name: 'Check connection' }));
    expect(await screen.findByText('Connected')).toBeTruthy();
  });
});
