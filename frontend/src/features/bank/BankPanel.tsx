import type { useBankConnection } from './useBankConnection';

export default function BankPanel({ bank, disabled }: {
  bank: ReturnType<typeof useBankConnection>;
  disabled: boolean;
}) {
  return (
    <section className="panel bank-panel" aria-labelledby="bank-heading">
      <div className="section-heading"><h2 id="bank-heading">SpareBank 1</h2>
        <span className={`badge ${bank.state === 'connected' ? 'connected' : ''}`}>
          {bank.state === 'loading' ? 'Checking connection…' : bank.state === 'connected' ? 'Connected' : bank.state === 'disconnected' ? 'Not connected' : 'Connection unavailable'}
        </span></div>
      {bank.state === 'loading' && <p role="status">Loading bank accounts…</p>}
      {bank.error && <p role={bank.state === 'disconnected' ? 'status' : 'alert'} className={bank.state === 'disconnected' ? 'muted' : 'error'}>{bank.error}</p>}
      {bank.state === 'connected' && bank.accounts.length === 0 && <p role="status">No accounts are available from the bank.</p>}
      <div className="bank-controls">
        {bank.state === 'connected' && bank.accounts.length > 0 && <>
          <div className="account-field"><label htmlFor="account">Account to sync</label>
            <select id="account" value={bank.accountKey} disabled={disabled}
              onChange={(event) => bank.selectAccount(event.target.value)}>
              {bank.accounts.map((account, index) => <option key={account.key} value={account.key}>
                {account.name || `Account ${index + 1}`}{account.accountNumber ? ` · ${account.accountNumber}` : ''}
              </option>)}
            </select></div>
          <button disabled={disabled || !bank.accountKey} onClick={() => void bank.sync()}>
            {bank.syncing ? 'Syncing…' : 'Sync this month'}
          </button>
        </>}
        {bank.state !== 'connected' && bank.state !== 'loading' &&
          <a className="button" href="/api/auth/login">Connect to SpareBank 1</a>}
        <button className="subtle" disabled={disabled || bank.state === 'loading'} onClick={() => void bank.reload()}>
          Check connection
        </button>
      </div>
      <p className="hint">Sync is manual: booked transactions from the first of this month through today, in Norwegian time. No hourly or background sync.</p>
      {bank.state !== 'connected' && <p className="hint">
        Authorization opens the bank in this tab. After success, the configured backend returns you here.
        If you see JSON or cancel login, return to <a href="/">this app</a> using your browser history or open
        {' '}<strong>http://localhost:5173</strong> again, open Settings then Transactions, and check the connection. Tokens stay on the backend.
      </p>}
      {bank.syncError && <p className="error" role="alert">{bank.syncError}</p>}
      {bank.syncResult && <div className="sync-result" role="status">
        <strong>Sync completed</strong> · {bank.syncResult.from_date} to {bank.syncResult.to_date}
        <p>{bank.syncResult.inserted} inserted · {bank.syncResult.matched} matched · {bank.syncResult.missing} marked missing · {bank.syncResult.skipped_pending} pending skipped</p>
      </div>}
    </section>
  );
}
