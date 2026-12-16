import { useState } from 'react';
import CategoryEditor from './CategoryEditor';
import type { useStoredTransactions } from './useStoredTransactions';
import { useCategoryOptions } from './useCategoryOptions';

export default function TransactionsPanel({ stored, disabled }: {
  stored: ReturnType<typeof useStoredTransactions>;
  disabled: boolean;
}) {
  const [uncategorizedOnly, setUncategorizedOnly] = useState(false);
  const categoryOptions = useCategoryOptions(stored.rulesRevision);
  const visibleTransactions = uncategorizedOnly
    ? stored.transactions.filter((transaction) => transaction.category === null)
    : stored.transactions;

  return (
    <section className="panel" aria-labelledby="transactions-heading" aria-busy={stored.loading}>
      <div className="section-heading">
        <div><h2 id="transactions-heading">Stored transactions</h2><p className="muted">All accounts · Currently present synced transactions</p></div>
        <button className="subtle" disabled={disabled} onClick={() => void stored.reload()}>Reload stored transactions</button>
      </div>
      <label className="transaction-filter">
        View transactions
        <select value={uncategorizedOnly ? 'uncategorized' : 'all'} disabled={disabled}
          onChange={(event) => setUncategorizedOnly(event.target.value === 'uncategorized')}>
          <option value="all">All transactions</option>
          <option value="uncategorized">Uncategorized only</option>
        </select>
      </label>
      {categoryOptions.loading && <p role="status">Loading category choices...</p>}
      {categoryOptions.error && <div className="error" role="alert">
        Category choices are unavailable. {categoryOptions.error} You can still type a category.
        {' '}<button className="small subtle" disabled={disabled || categoryOptions.loading}
          onClick={() => void categoryOptions.reload()}>Retry category choices</button>
      </div>}
      {!categoryOptions.loading && !categoryOptions.error && categoryOptions.categories.length === 0 &&
        <p className="hint">No existing categories to select. You can still type a category.</p>}
      {stored.loading && <p role="status">Loading stored transactions…</p>}
      {stored.error && <div className="error" role="alert">{stored.error}
        {stored.transactions.length > 0 && <p>Showing previously loaded data; it may be out of date.</p>}</div>}
      {!stored.loading && !stored.error && stored.transactions.length === 0 &&
        <div className="empty"><h3>No stored transactions yet</h3><p>Connect your bank, choose an account and sync this month to get started.</p></div>}
      {!stored.loading && !stored.error && stored.transactions.length > 0 && visibleTransactions.length === 0 &&
        <div className="empty" role="status"><h3>No uncategorized transactions</h3><p>All stored transactions have categories. Select All transactions to view them.</p></div>}
      {visibleTransactions.length > 0 && <div className="table-scroll"><table>
        <caption className="sr-only">Stored transactions and editable free-text categories</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Transaction / account</th><th scope="col" className="amount">Amount</th><th scope="col">Category</th></tr></thead>
        <tbody>{visibleTransactions.map((transaction) => <tr key={transaction.id}>
          <td className="date">{transaction.booking_date}</td>
          <td><span className="description">{transaction.description || 'No description'}</span>
            <span className="account-detail">{transaction.account_name || 'Account'} · {transaction.account_number}</span></td>
          <td className={`amount ${transaction.amount.startsWith('-') ? '' : 'income'}`}>{transaction.amount} <span>{transaction.currency}</span></td>
          <td><CategoryEditor transaction={transaction} disabled={disabled} saving={stored.savingId === transaction.id}
            categories={categoryOptions.categories} categoriesDisabled={categoryOptions.loading || categoryOptions.error !== null}
            onSave={stored.saveCategory} /></td>
        </tr>)}</tbody>
      </table></div>}
      <p className="hint">Choose an existing category or type free text (up to 100 characters), then Save. Save a blank category or use Clear for Uncategorized. Stored data stays available without a bank connection.</p>
    </section>
  );
}
