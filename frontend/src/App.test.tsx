import { cleanup, render as renderUI, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import type { RuleCategory, Transaction } from './api';

function render(ui: ReactNode, path = '/admin/transactions') {
  return renderUI(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);
}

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

function mockBackend(options: { accountStatus?: number; storedStatus?: number; rows?: Transaction[]; syncStatus?: number; patchStatus?: number; categories?: RuleCategory[]; categoryStatus?: number } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/sparebank/accounts') return respond(accounts, options.accountStatus ?? 200);
    if (url === '/api/categories') return respond({ categories: options.categories ?? [] }, options.categoryStatus ?? 200);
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
  vi.useRealTimers();
});

describe('finance workflow', () => {
  it('shows monthly total expenditure, category bars and a planned-spending line using only stored data', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    const fetchMock = mockBackend({ rows: [
      { ...transaction, amount: '-3000', category: 'Housing' },
      { ...transaction, amount: '-200', category: 'Grocery' },
      { ...transaction, amount: '-50', category: null },
      { ...transaction, amount: '-500', category: 'Transfers & savings' },
      { ...transaction, amount: '100', category: 'Grocery' },
      { ...transaction, amount: '-60', currency: 'EUR', category: 'Shopping' },
    ] });
    render(<App />, '/');
    expect(screen.getByText('Loading expenditure...')).toBeTruthy();
    const meter = await screen.findByRole('meter', { name: 'Monthly expenditure against plan' });
    expect(meter.getAttribute('aria-valuenow')).toBe('8.12');
    expect(meter.getAttribute('aria-valuetext')).toContain('NOK 3,250.00 spent of NOK 40,000.00 planned');
    expect(screen.getByText('NOK 36,750.00')).toBeTruthy();
    const chart = within(screen.getByRole('list', { name: 'Expenditure by category' }));
    expect(chart.getByText('Housing')).toBeTruthy();
    expect(chart.getByText('NOK 3,000.00')).toBeTruthy();
    expect(chart.getByText('NOK 200.00')).toBeTruthy();
    expect(chart.getByText('Uncategorized')).toBeTruthy();
    expect(screen.getByText(/Non-NOK expense transactions excluded: EUR \(1\)/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/sparebank/transactions/stored', expect.objectContaining({ cache: 'no-store' }));
  });

  it('shows zero expenditure with an empty chart rather than inventing category data', async () => {
    mockBackend({ rows: [] });
    render(<App />, '/');
    expect(await screen.findByText('No expenditure recorded this month')).toBeTruthy();
    expect(screen.getByText('NOK 0.00')).toBeTruthy();
    expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('0');
    expect(screen.queryByRole('list', { name: 'Expenditure by category' })).toBeNull();
  });

  it('shows spending beyond the plan without overflowing the budget line', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    mockBackend({ rows: [{ ...transaction, amount: '-60000', category: 'Housing' }] });
    render(<App />, '/');
    const meter = await screen.findByRole('meter');
    expect(meter.getAttribute('aria-valuenow')).toBe('100');
    expect(screen.getByText('150.0% of plan used')).toBeTruthy();
    expect(screen.getByText(/over plan/).textContent).toContain('NOK 20,000.00');
    expect((meter.firstElementChild as HTMLElement).style.width).toBe('100%');
  });

  it('shows dashboard load errors, supports retry and marks stale figures on a failed refresh', async () => {
    const user = userEvent.setup();
    const options = { storedStatus: 503, rows: [] };
    mockBackend(options);
    render(<App />, '/');
    expect((await screen.findByRole('alert')).textContent).toContain('storage is unavailable');
    expect(screen.queryByRole('meter')).toBeNull();
    options.storedStatus = 200;
    await user.click(screen.getByRole('button', { name: 'Refresh dashboard' }));
    await screen.findByRole('meter');
    expect(screen.queryByRole('alert')).toBeNull();
    options.storedStatus = 503;
    await user.click(screen.getByRole('button', { name: 'Refresh dashboard' }));
    expect((await screen.findByRole('alert')).textContent).toContain('may be out of date');
    expect(screen.getByRole('meter')).toBeTruthy();
  });

  it('selects an existing category while preserving free-text entry and sharing one choices request across rows', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend({
      categories: [{ id: 'existing-category', name: 'Housing', keywords: [] }],
      rows: [
        transaction,
        { ...transaction, id: 'a1d5a5d6-efc2-4405-a589-aed2ce82a961', description: 'Another purchase', category: 'Legacy label' },
      ],
    });
    render(<App />);
    expect(screen.getByText('Loading category choices...')).toBeTruthy();
    await screen.findByText('Synthetic purchase');
    await user.selectOptions(screen.getByRole('combobox', { name: 'View transactions' }), 'all');
    const row = within(screen.getByText('Synthetic purchase').closest('tr')!);
    const dropdown = row.getByRole('combobox', { name: /Choose existing category/ });
    await waitFor(() => expect((dropdown as HTMLSelectElement).disabled).toBe(false));
    await user.selectOptions(dropdown, 'Housing');
    expect((row.getByRole('textbox', { name: /^Category for/ }) as HTMLInputElement).value).toBe('Housing');
    expect(row.getByRole('textbox', { name: 'Review rule keyword' })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
    await user.click(row.getByRole('checkbox', { name: 'Create matching rule' }));
    await user.click(row.getByRole('button', { name: 'Save' }));
    await screen.findByText('Category saved');
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/sparebank/transactions/${transaction.id}/category`,
      expect.objectContaining({ body: '{"category":"Housing"}' }));
    await user.click(row.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect((dropdown as HTMLSelectElement).value).toBe(''));
    await user.type(row.getByRole('textbox'), 'New custom label');
    expect((dropdown as HTMLSelectElement).value).toBe('');
    expect((row.getByRole('textbox') as HTMLInputElement).value).toBe('New custom label');
    expect((screen.getByRole('textbox', { name: /Category for Another purchase/ }) as HTMLInputElement).value).toBe('Legacy label');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/categories')).toHaveLength(1);
  });

  it('allows free-text editing when category choices fail and retries without losing the draft', async () => {
    const user = userEvent.setup();
    const options = { categoryStatus: 503, categories: [{ id: 'existing-category', name: 'Housing', keywords: [] }] };
    mockBackend(options);
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain('Category choices are unavailable');
    await screen.findByText('Synthetic purchase');
    const dropdown = screen.getByRole('combobox', { name: /Choose existing category/ });
    expect((dropdown as HTMLSelectElement).disabled).toBe(true);
    await user.type(screen.getByRole('textbox'), 'Custom');
    options.categoryStatus = 200;
    await user.click(screen.getByRole('button', { name: 'Retry category choices' }));
    await waitFor(() => expect((dropdown as HTMLSelectElement).disabled).toBe(false));
    expect((screen.getByRole('textbox', { name: /^Category for/ }) as HTMLInputElement).value).toBe('Custom');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(within(dropdown).getByRole('option', { name: 'Housing' })).toBeTruthy();
  });

  it('starts on the dashboard and opens separate admin pages through Settings', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend();
    render(<App />, '/');
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Stored transactions' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Administration' })).toBeNull();
    await screen.findByRole('meter');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    await screen.findByText('Synthetic purchase');
    expect(screen.getByRole('link', { name: 'Transactions' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('textbox', { name: 'New category name' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Categories' }));
    await screen.findByText('No rule categories yet. Create a category, then add a keyword.');
    expect(screen.getByRole('link', { name: 'Categories' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('region', { name: 'Stored transactions' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'SpareBank 1' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Dashboard' }));
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'New category name' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy();
    await screen.findByRole('meter');
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it.each(['/admin', '/admin/transactions'])('supports direct entry at %s', async (path) => {
    mockBackend();
    render(<App />, path);
    await screen.findByText('Synthetic purchase');
    expect(screen.getByRole('link', { name: 'Transactions' }).getAttribute('aria-current')).toBe('page');
  });

  it('supports direct entry to Categories without displaying the transaction page', async () => {
    mockBackend();
    render(<App />, '/admin/categories');
    await screen.findByText('No rule categories yet. Create a category, then add a keyword.');
    expect(screen.getByRole('textbox', { name: 'New category name' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Stored transactions' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Categories' }).getAttribute('aria-current')).toBe('page');
  });

  it('shows a not-found page for unknown URLs without loading financial data', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend();
    render(<App />, '/missing');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('link', { name: 'Go to Dashboard' }));
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    await screen.findByRole('meter');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('defaults to uncategorized transactions and restores all rows when the filter is cleared', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend({ rows: [
      transaction,
      { ...transaction, id: 'a1d5a5d6-efc2-4405-a589-aed2ce82a961', description: 'Categorized purchase', category: 'Groceries' },
      { ...transaction, id: 'e1d5a5d6-efc2-4405-a589-aed2ce82a961', description: 'Literal label purchase', category: 'Uncategorized' },
    ] });
    render(<App />);
    await screen.findByText('Synthetic purchase');
    const filter = screen.getByRole('combobox', { name: 'View transactions' });
    expect((filter as HTMLSelectElement).value).toBe('uncategorized');
    expect(screen.getByText('Synthetic purchase')).toBeTruthy();
    expect(screen.queryByText('Categorized purchase')).toBeNull();
    expect(screen.queryByText('Literal label purchase')).toBeNull();
    await user.selectOptions(filter, 'all');
    expect(screen.getByText('Categorized purchase')).toBeTruthy();
    expect(screen.getByText('Literal label purchase')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('updates the filtered list after saving or clearing categories and preserves the filter on reload', async () => {
    const user = userEvent.setup();
    mockBackend();
    render(<App />);
    await screen.findByText('Synthetic purchase');
    const filter = screen.getByRole('combobox', { name: 'View transactions' });
    await user.selectOptions(filter, 'uncategorized');
    await user.type(screen.getByRole('textbox'), 'Groceries');
    await user.click(screen.getByRole('checkbox', { name: 'Create matching rule' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('No uncategorized transactions');
    expect(screen.queryByText('No stored transactions yet')).toBeNull();
    expect(screen.queryByText('Synthetic purchase')).toBeNull();
    await user.selectOptions(filter, 'all');
    expect(screen.getByText('Synthetic purchase')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await screen.findByText('Category saved');
    await user.selectOptions(filter, 'uncategorized');
    expect(screen.getByText('Synthetic purchase')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Reload stored transactions' }));
    await waitFor(() => expect((filter as HTMLSelectElement).disabled).toBe(false));
    expect((filter as HTMLSelectElement).value).toBe('uncategorized');
    expect(screen.getByText('Synthetic purchase')).toBeTruthy();
  });

  it('shows loading and empty states without syncing automatically', async () => {
    const fetchMock = mockBackend({ rows: [] });
    render(<App />);
    expect(screen.getByText('Loading bank accounts…')).toBeTruthy();
    expect(screen.getByText('Loading stored transactions…')).toBeTruthy();
    await screen.findByText('No stored transactions yet');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  const ruleCategoryId = 'c1d5a5d6-efc2-4405-a589-aed2ce82a961';
  const keywordId = 'd1d5a5d6-efc2-4405-a589-aed2ce82a961';

  function mockRules(initial: RuleCategory[] = []) {
    const fetchMock = mockBackend();
    const fallback = fetchMock.getMockImplementation()!;
    let categories = initial;
    let assignedCategory: string | null = null;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/sparebank/transactions/stored') {
        return respond({ transactions: [{ ...transaction, category: assignedCategory }] });
      }
      if (!url.startsWith('/api/categories')) return fallback(input, init);
      if (url === '/api/categories' && method === 'GET') return respond({ categories });
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, string> : {};
      if (url === '/api/categories' && method === 'POST') {
        const category = { id: ruleCategoryId, name: body.name!, keywords: [] };
        categories = [...categories, category];
        return respond(category, 201);
      }
      if (url === `/api/categories/${ruleCategoryId}` && method === 'PATCH') {
        categories = categories.map((item) => ({ ...item, name: body.name! }));
        return respond({ id: ruleCategoryId, name: body.name });
      }
      if (url === `/api/categories/${ruleCategoryId}` && method === 'DELETE') {
        categories = [];
        return new Response(null, { status: 204 });
      }
      if (url.includes('/keywords') && (method === 'POST' || method === 'PATCH')) {
        const keyword = { id: keywordId, keyword: body.keyword! };
        categories = categories.map((item) => ({ ...item, keywords: [keyword] }));
        assignedCategory ??= categories[0]?.name ?? null;
        return respond({ ...keyword, category_id: ruleCategoryId }, method === 'POST' ? 201 : 200);
      }
      if (url.endsWith(`/keywords/${keywordId}`) && method === 'DELETE') {
        categories = categories.map((item) => ({ ...item, keywords: [] }));
        return new Response(null, { status: 204 });
      }
      throw new Error('Unexpected rule request');
    });
    return fetchMock;
  }

  describe('category rule management', () => {
    it('reviews an editable transaction keyword before creating the missing category and rule', async () => {
      const user = userEvent.setup();
      const fetchMock = mockRules();
      render(<App />);
      await screen.findByText('Synthetic purchase');
      await user.selectOptions(screen.getByRole('combobox', { name: 'View transactions' }), 'all');
      const stored = within(screen.getByRole('region', { name: 'Stored transactions' }));
      await user.type(stored.getByRole('textbox'), 'Housing');
      const keyword = stored.getByRole('textbox', { name: 'Review rule keyword' });
      expect((keyword as HTMLInputElement).value).toBe('Synthetic purchase');
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
      await user.clear(keyword);
      await user.type(keyword, ' Sirilia Boligsameie ');
      await user.click(stored.getByRole('button', { name: 'Save' }));
      await screen.findByText('Category and rule saved');
      await waitFor(() => expect((stored.getByRole('textbox') as HTMLInputElement).value).toBe('Housing'));
      await user.click(screen.getByRole('link', { name: 'Categories' }));
      await screen.findByRole('textbox', { name: 'Edit keyword Sirilia Boligsameie in Housing' });
      expect(fetchMock).toHaveBeenCalledWith('/api/categories', expect.objectContaining({ method: 'POST', body: '{"name":"Housing"}' }));
      expect(fetchMock).toHaveBeenCalledWith(`/api/categories/${ruleCategoryId}/keywords`, expect.objectContaining({
        method: 'POST', body: '{"keyword":"Sirilia Boligsameie"}',
      }));
      const labelIndex = fetchMock.mock.calls.findIndex(([url]) => String(url).endsWith('/category'));
      const ruleIndex = fetchMock.mock.calls.findIndex(([url, init]) => String(url).endsWith('/keywords') && init?.method === 'POST');
      expect(labelIndex).toBeLessThan(ruleIndex);
    });

    it('reuses an existing case-insensitive category and keyword without duplicate writes', async () => {
      const user = userEvent.setup();
      const fetchMock = mockRules([{
        id: ruleCategoryId, name: 'Housing', keywords: [{ id: keywordId, keyword: 'SYNTHETIC PURCHASE' }],
      }]);
      render(<App />);
      await screen.findByText('Synthetic purchase');
      await user.type(screen.getByRole('textbox'), 'housing');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url === '/api/sparebank/transactions/stored')).toHaveLength(2));
      expect(fetchMock).toHaveBeenCalledWith('/api/categories', expect.anything());
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
    });

    it('reports a saved label separately from a failed rule even when the filtered row disappears', async () => {
      const user = userEvent.setup();
      const fetchMock = mockRules();
      const fallback = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((input, init) => {
        if (input === `/api/categories/${ruleCategoryId}/keywords` && init?.method === 'POST') {
          return Promise.resolve(respond({}, 503));
        }
        return fallback(input, init);
      });
      render(<App />);
      await screen.findByText('Synthetic purchase');
      await user.selectOptions(screen.getByRole('combobox', { name: 'View transactions' }), 'uncategorized');
      await user.type(screen.getByRole('textbox'), 'Housing');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect((await screen.findByRole('alert')).textContent).toContain('category was saved, but its rule could not be saved');
      expect(screen.queryByText('Synthetic purchase')).toBeNull();
      expect(screen.queryByText('Category saved')).toBeNull();
      await user.selectOptions(screen.getByRole('combobox', { name: 'View transactions' }), 'all');
      expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Housing');
    });

    it('requires a reviewed keyword when the description is missing, or permits a label-only save', async () => {
      const user = userEvent.setup();
      const fetchMock = mockBackend({ rows: [{ ...transaction, description: null }] });
      render(<App />);
      const category = await screen.findByRole('textbox');
      await user.selectOptions(screen.getByRole('combobox', { name: 'View transactions' }), 'all');
      await user.type(category, 'Housing');
      expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
      await user.click(screen.getByRole('checkbox', { name: 'Create matching rule' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Category saved');
      expect(fetchMock.mock.calls.some(([url, init]) => String(url).startsWith('/api/categories') && init?.method === 'POST')).toBe(false);
    });

    it('creates, renames and deletes categories and keywords, refreshing transactions after rule changes', async () => {
      const user = userEvent.setup();
      const fetchMock = mockRules();
      render(<App />);
      await screen.findByText('Synthetic purchase');
      await user.click(screen.getByRole('link', { name: 'Categories' }));
      await screen.findByText('No rule categories yet. Create a category, then add a keyword.');
      await user.type(screen.getByRole('textbox', { name: 'New category name' }), ' Grocery ');
      await user.click(screen.getByRole('button', { name: 'Create category' }));
      await screen.findByRole('region', { name: 'Rule category Grocery' });
      expect(fetchMock).toHaveBeenCalledWith('/api/categories', expect.objectContaining({
        method: 'POST', body: '{"name":"Grocery"}',
      }));
      const storedCalls = () => fetchMock.mock.calls.filter(([url]) => url === '/api/sparebank/transactions/stored').length;
      expect(storedCalls()).toBe(1);

      await user.type(screen.getByRole('textbox', { name: 'New keyword for Grocery' }), ' kiwi ');
      await user.click(screen.getByRole('button', { name: 'Add keyword' }));
      await screen.findByRole('textbox', { name: 'Edit keyword kiwi in Grocery' });
      await waitFor(() => expect(storedCalls()).toBe(2));
      expect(fetchMock).toHaveBeenCalledWith(`/api/categories/${ruleCategoryId}/keywords`, expect.objectContaining({
        method: 'POST', body: '{"keyword":"kiwi"}',
      }));

      const keyword = screen.getByRole('textbox', { name: 'Edit keyword kiwi in Grocery' });
      await user.clear(keyword);
      await user.type(keyword, 'rema');
      await user.click(screen.getByRole('button', { name: 'Save keyword' }));
      await screen.findByRole('textbox', { name: 'Edit keyword rema in Grocery' });
      expect(fetchMock).toHaveBeenCalledWith(`/api/categories/${ruleCategoryId}/keywords/${keywordId}`, expect.objectContaining({
        method: 'PATCH', body: '{"keyword":"rema"}',
      }));

      const name = screen.getByRole('textbox', { name: 'Rename category Grocery' });
      await user.clear(name);
      await user.type(name, 'Food');
      await user.click(screen.getByRole('button', { name: 'Rename' }));
      await screen.findByRole('region', { name: 'Rule category Food' });
      expect(fetchMock).toHaveBeenCalledWith(`/api/categories/${ruleCategoryId}`, expect.objectContaining({
        method: 'PATCH', body: '{"name":"Food"}',
      }));

      await user.click(screen.getByRole('button', { name: 'Delete keyword' }));
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(0);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('group', { name: 'Confirm deletion' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Delete keyword' }));
      await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
      await screen.findByText('No keywords yet. This category will not match any transactions.');
      await user.click(screen.getByRole('button', { name: 'Delete category' }));
      expect(screen.getByRole('group', { name: 'Confirm deletion' }).textContent).toContain('Existing transaction labels will be kept');
      await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
      await screen.findByText('No rule categories yet. Create a category, then add a keyword.');
      expect(fetchMock).toHaveBeenCalledWith(`/api/categories/${ruleCategoryId}/keywords/${keywordId}`, expect.objectContaining({ method: 'DELETE' }));
      expect(fetchMock).toHaveBeenCalledWith(`/api/categories/${ruleCategoryId}`, expect.objectContaining({ method: 'DELETE' }));
      expect(storedCalls()).toBe(6);
      await user.click(screen.getByRole('link', { name: 'Transactions' }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'View transactions' }), 'all');
      expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Grocery');
    });

    it('shows loading and recoverable rule-list failures independently of stored transactions', async () => {
      const user = userEvent.setup();
      const fetchMock = mockRules();
      render(<App />);
      await screen.findByText('Synthetic purchase');
      fetchMock.mockImplementationOnce(async () => respond({}, 503));
      await user.click(screen.getByRole('link', { name: 'Categories' }));
      expect((await screen.findByRole('alert')).textContent).toContain('storage is unavailable');
      expect((screen.getByRole('button', { name: 'Create category' }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.queryByText('Synthetic purchase')).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Reload categories' }));
      await screen.findByText('No rule categories yet. Create a category, then add a keyword.');
      expect(screen.queryByRole('alert')).toBeNull();
      await user.click(screen.getByRole('link', { name: 'Transactions' }));
      expect(screen.getByText('Synthetic purchase')).toBeTruthy();
    });

    it.each([
      [409, 'already exists'],
      [404, 'no longer exists'],
      [422, 'Names and keywords'],
    ])('preserves rule input and reports HTTP %s without a sync-ambiguity message', async (status, message) => {
      const user = userEvent.setup();
      const fetchMock = mockRules();
      render(<App />);
      await user.click(screen.getByRole('link', { name: 'Categories' }));
      await screen.findByText('No rule categories yet. Create a category, then add a keyword.');
      const input = screen.getByRole('textbox', { name: 'New category name' });
      await user.type(input, 'Grocery');
      fetchMock.mockImplementationOnce(async () => respond({}, status));
      await user.click(screen.getByRole('button', { name: 'Create category' }));
      expect((await screen.findByRole('alert')).textContent).toContain(message);
      expect(screen.queryByText(/Ambiguous transactions/)).toBeNull();
      expect((input as HTMLInputElement).value).toBe('Grocery');
      await user.click(screen.getByRole('button', { name: 'Create category' }));
      await screen.findByRole('region', { name: 'Rule category Grocery' });
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('rejects blank trimmed input and locks rule and transaction mutations during saves', async () => {
      const user = userEvent.setup();
      const fetchMock = mockRules();
      render(<App />);
      await user.click(screen.getByRole('link', { name: 'Categories' }));
      await screen.findByText('No rule categories yet. Create a category, then add a keyword.');
      const input = screen.getByRole('textbox', { name: 'New category name' });
      await user.type(input, '   ');
      expect((screen.getByRole('button', { name: 'Create category' }) as HTMLButtonElement).disabled).toBe(true);
      await user.clear(input);
      await user.type(input, 'Grocery');
      let finish!: (response: Response) => void;
      fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
      await user.click(screen.getByRole('button', { name: 'Create category' }));
      expect(await screen.findByText('Saving rules...')).toBeTruthy();
      for (const name of ['Create category', 'Reload categories']) {
        expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
      }
      expect(screen.getByRole('link', { name: 'Transactions' }).getAttribute('aria-disabled')).toBe('true');
      finish(respond({ id: ruleCategoryId, name: 'Grocery', keywords: [] }, 201));
      await screen.findByRole('region', { name: 'Rule category Grocery' });
    });

    it('does not mask a transaction refresh failure after a committed rule edit', async () => {
      const user = userEvent.setup();
      const fetchMock = mockRules([{ id: ruleCategoryId, name: 'Grocery', keywords: [] }]);
      const fallback = fetchMock.getMockImplementation()!;
      let failRefresh = false;
      fetchMock.mockImplementation((input, init) => {
        if (failRefresh && input === '/api/sparebank/transactions/stored') return Promise.resolve(respond({}, 503));
        return fallback(input, init);
      });
      render(<App />);
      await screen.findByText('Synthetic purchase');
      await user.click(screen.getByRole('link', { name: 'Categories' }));
      await screen.findByRole('region', { name: 'Rule category Grocery' });
      failRefresh = true;
      await user.type(screen.getByRole('textbox', { name: 'New keyword for Grocery' }), 'kiwi');
      await user.click(screen.getByRole('button', { name: 'Add keyword' }));
      await screen.findByRole('textbox', { name: 'Edit keyword kiwi in Grocery' });
      expect((await screen.findByRole('alert')).textContent).toContain('Stored transactions may be out of date');
      expect((screen.getByRole('textbox', { name: 'New keyword for Grocery' }) as HTMLInputElement).value).toBe('');
    });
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
    const fallback = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) => input === '/api/sparebank/accounts'
      ? Promise.resolve(respond({ accounts: [] })) : fallback(input, init));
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
    expect(fetchMock).toHaveBeenCalledTimes(3);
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
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('patches by database UUID, trims free text, clears with null and preserves decimal strings', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend();
    render(<App />);
    await screen.findByText('Synthetic purchase');
    await user.selectOptions(screen.getByRole('combobox', { name: 'View transactions' }), 'all');
    const row = screen.getByText('Synthetic purchase').closest('tr')!;
    const input = within(row).getByRole('textbox');
    await user.type(input, '  Groceries  ');
    await user.click(screen.getByRole('checkbox', { name: 'Create matching rule' }));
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
    await user.click(screen.getByRole('checkbox', { name: 'Create matching rule' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('storage is unavailable');
    expect((input as HTMLInputElement).value).toBe('Travel');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText('Category saved')).toBeNull();
  });

  it('shows a network error and can retry the connection', async () => {
    const user = userEvent.setup();
    const fetchMock = mockBackend({ rows: [] });
    const fallback = fetchMock.getMockImplementation()!;
    let failConnection = true;
    fetchMock.mockImplementation((input, init) => {
      if (input === '/api/sparebank/accounts' && failConnection) {
        failConnection = false;
        return Promise.reject(new TypeError('Synthetic network error'));
      }
      return fallback(input, init);
    });
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain('Could not reach the backend');
    await user.click(screen.getByRole('button', { name: 'Check connection' }));
    expect(await screen.findByText('Connected')).toBeTruthy();
  });
});
