import { useEffect, useState } from 'react';
import CategoryManager from './CategoryManager';
import {
  ApiError, errorMessage, getAccounts, getTransactions, syncTransactions, updateCategory,
  type Account, type SyncResult, type Transaction,
} from './api';

function CategoryEditor({ transaction, disabled, saving, onSave }: {
  transaction: Transaction;
  disabled: boolean;
  saving: boolean;
  onSave: (id: string, category: string | null) => Promise<void>;
}) {
  const [draft, setDraft] = useState(transaction.category ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => { setDraft(transaction.category ?? ''); }, [transaction.category]);

  async function save(category: string | null) {
    setError(null);
    setSaved(false);
    try {
      await onSave(transaction.id, category);
      setDraft(category ?? '');
      setSaved(true);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <form className="category-editor" onSubmit={(event) => {
      event.preventDefault();
      void save(draft.trim() || null);
    }}>
      <label className="sr-only" htmlFor={`category-${transaction.id}`}>
        Category for {transaction.description ?? 'transaction'} on {transaction.booking_date}
      </label>
      <input id={`category-${transaction.id}`} value={draft} maxLength={100}
        placeholder="Uncategorized" disabled={disabled}
        onChange={(event) => { setDraft(event.target.value); setSaved(false); setError(null); }} />
      <div className="category-actions">
        <button type="submit" className="small" disabled={disabled || (draft.trim() || null) === transaction.category}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="small subtle" disabled={disabled || transaction.category === null}
          onClick={() => void save(null)}>Clear</button>
      </div>
      {error && <p className="row-error" role="alert">{error}</p>}
      {saved && <span className="saved" role="status">Category saved</span>}
    </form>
  );
}

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountKey, setAccountKey] = useState('');
  const [bankState, setBankState] = useState<'loading' | 'connected' | 'disconnected' | 'error'>('loading');
  const [bankError, setBankError] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loadingTransactions, setLoadingTransactions] = useState(true);
  const [transactionError, setTransactionError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [showCategories, setShowCategories] = useState(false);
  const [savingRules, setSavingRules] = useState(false);

  async function loadAccounts(signal?: AbortSignal) {
    setBankState('loading');
    setBankError(null);
    try {
      const next = await getAccounts(signal);
      if (signal?.aborted) return;
      setAccounts(next);
      setAccountKey((current) => next.some((account) => account.key === current) ? current : next[0]?.key ?? '');
      setBankState('connected');
    } catch (failure) {
      if (signal?.aborted) return;
      setBankState(failure instanceof ApiError && failure.status === 401 ? 'disconnected' : 'error');
      setBankError(errorMessage(failure));
    }
  }

  async function loadTransactions(signal?: AbortSignal) {
    setLoadingTransactions(true);
    setTransactionError(null);
    try {
      const next = await getTransactions(signal);
      if (!signal?.aborted) setTransactions(next);
    } catch (failure) {
      if (!signal?.aborted) setTransactionError(errorMessage(failure));
    } finally {
      if (!signal?.aborted) setLoadingTransactions(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadAccounts(controller.signal);
    void loadTransactions(controller.signal);
    return () => controller.abort();
  }, []);

  async function sync() {
    if (!accountKey) return;
    setSyncing(true);
    setSyncError(null);
    setSyncResult(null);
    try {
      setSyncResult(await syncTransactions(accountKey));
      await loadTransactions();
    } catch (failure) {
      setSyncError(errorMessage(failure));
      if (failure instanceof ApiError && failure.status === 401) {
        setBankState('disconnected');
        setBankError(failure.message);
      }
    } finally {
      setSyncing(false);
    }
  }

  async function saveCategory(id: string, category: string | null) {
    setSavingId(id);
    try {
      const savedCategory = await updateCategory(id, category);
      setTransactions((current) => current.map((row) => row.id === id ? { ...row, category: savedCategory } : row));
    } finally {
      setSavingId(null);
    }
  }

  const busy = syncing || loadingTransactions || savingId !== null || savingRules;

  return (
    <main>
      <header className="page-header">
        <div><p className="eyebrow">YOUR MONEY, AT A GLANCE</p><h1>Personal finance</h1>
          <p className="muted">A simple space to sync, review and categorize your transactions.</p></div>
        <span className="local-badge">Local · Single user</span>
      </header>

      <section className="panel bank-panel" aria-labelledby="bank-heading">
        <div className="section-heading"><h2 id="bank-heading">SpareBank 1</h2>
          <span className={`badge ${bankState === 'connected' ? 'connected' : ''}`}>
            {bankState === 'loading' ? 'Checking connection…' : bankState === 'connected' ? 'Connected' : bankState === 'disconnected' ? 'Not connected' : 'Connection unavailable'}
          </span></div>
        {bankState === 'loading' && <p role="status">Loading bank accounts…</p>}
        {bankError && <p role={bankState === 'disconnected' ? 'status' : 'alert'} className={bankState === 'disconnected' ? 'muted' : 'error'}>{bankError}</p>}
        {bankState === 'connected' && accounts.length === 0 && <p role="status">No accounts are available from the bank.</p>}
        <div className="bank-controls">
          {bankState === 'connected' && accounts.length > 0 && <>
            <div className="account-field"><label htmlFor="account">Account to sync</label>
              <select id="account" value={accountKey} disabled={busy} onChange={(event) => {
                setAccountKey(event.target.value); setSyncResult(null); setSyncError(null);
              }}>
                {accounts.map((account, index) => <option key={account.key} value={account.key}>
                  {account.name || `Account ${index + 1}`}{account.accountNumber ? ` · ${account.accountNumber}` : ''}
                </option>)}
              </select></div>
            <button disabled={busy || !accountKey} onClick={() => void sync()}>
              {syncing ? 'Syncing…' : 'Sync this month'}
            </button>
          </>}
          {bankState !== 'connected' && bankState !== 'loading' &&
            <a className="button" href="/api/auth/login">Connect to SpareBank 1</a>}
          <button className="subtle" disabled={busy || bankState === 'loading'} onClick={() => void loadAccounts()}>
            Check connection
          </button>
        </div>
        <p className="hint">Sync is manual: booked transactions from the first of this month through today, in Norwegian time. No hourly or background sync.</p>
        {bankState !== 'connected' && <p className="hint">
          Authorization opens the bank in this tab. After success, the configured backend returns you here.
          If you see JSON or cancel login, return to <a href="/">this app</a> using your browser history or open
          {' '}<strong>http://localhost:5173</strong> again, then check the connection. Tokens stay on the backend.
        </p>}
        {syncError && <p className="error" role="alert">{syncError}</p>}
        {syncResult && <div className="sync-result" role="status">
          <strong>Sync completed</strong> · {syncResult.from_date} to {syncResult.to_date}
          <p>{syncResult.inserted} inserted · {syncResult.matched} matched · {syncResult.missing} marked missing · {syncResult.skipped_pending} pending skipped</p>
        </div>}
      </section>

      <section className="panel" aria-labelledby="rules-heading">
        <div className="section-heading">
          <div><h2 id="rules-heading">Category rules</h2><p className="muted">Organize categories and keyword matching rules.</p></div>
          <button className="subtle" aria-expanded={showCategories} aria-controls="category-management"
            disabled={savingRules} onClick={() => setShowCategories((current) => !current)}>
            {showCategories ? 'Hide categories' : 'Manage categories'}
          </button>
        </div>
        {showCategories && <div id="category-management"><CategoryManager disabled={busy}
          onBusyChange={setSavingRules} onRulesChanged={loadTransactions} /></div>}
      </section>

      <section className="panel" aria-labelledby="transactions-heading" aria-busy={loadingTransactions}>
        <div className="section-heading">
          <div><h2 id="transactions-heading">Stored transactions</h2><p className="muted">All accounts · Currently present synced transactions</p></div>
          <button className="subtle" disabled={busy} onClick={() => void loadTransactions()}>Reload stored transactions</button>
        </div>
        {loadingTransactions && <p role="status">Loading stored transactions…</p>}
        {transactionError && <div className="error" role="alert">{transactionError}
          {transactions.length > 0 && <p>Showing previously loaded data; it may be out of date.</p>}</div>}
        {!loadingTransactions && !transactionError && transactions.length === 0 &&
          <div className="empty"><h3>No stored transactions yet</h3><p>Connect your bank, choose an account and sync this month to get started.</p></div>}
        {transactions.length > 0 && <div className="table-scroll"><table>
          <caption className="sr-only">Stored transactions and editable free-text categories</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Transaction / account</th><th scope="col" className="amount">Amount</th><th scope="col">Category</th></tr></thead>
          <tbody>{transactions.map((transaction) => <tr key={transaction.id}>
            <td className="date">{transaction.booking_date}</td>
            <td><span className="description">{transaction.description || 'No description'}</span>
              <span className="account-detail">{transaction.account_name || 'Account'} · {transaction.account_number}</span></td>
            <td className={`amount ${transaction.amount.startsWith('-') ? '' : 'income'}`}>{transaction.amount} <span>{transaction.currency}</span></td>
            <td><CategoryEditor transaction={transaction} disabled={busy} saving={savingId === transaction.id} onSave={saveCategory} /></td>
          </tr>)}</tbody>
        </table></div>}
        <p className="hint">Categories are free text (up to 100 characters). Save a blank category or use Clear for Uncategorized. Stored data stays available without a bank connection.</p>
      </section>
      <footer>For local use only. Keep the backend and database private.</footer>
    </main>
  );
}
