import { useEffect, useState } from 'react';
import BankPanel from './features/bank/BankPanel';
import { useBankConnection } from './features/bank/useBankConnection';
import CategoryRulesPanel from './features/categories/CategoryRulesPanel';
import TransactionsPanel from './features/transactions/TransactionsPanel';
import { useStoredTransactions } from './features/transactions/useStoredTransactions';

export default function App() {
  const stored = useStoredTransactions();
  const bank = useBankConnection(stored.reload);
  const [savingRules, setSavingRules] = useState(false);
  const reloadAccounts = bank.reload;
  const reloadTransactions = stored.reload;

  useEffect(() => {
    const controller = new AbortController();
    void reloadAccounts(controller.signal);
    void reloadTransactions(controller.signal);
    return () => controller.abort();
  }, [reloadAccounts, reloadTransactions]);

  const busy = bank.syncing || stored.busy || savingRules;

  return (
    <main>
      <header className="page-header">
        <div><p className="eyebrow">YOUR MONEY, AT A GLANCE</p><h1>Personal finance</h1>
          <p className="muted">A simple space to sync, review and categorize your transactions.</p></div>
        <span className="local-badge">Local · Single user</span>
      </header>

      <BankPanel bank={bank} disabled={busy} />
      <CategoryRulesPanel disabled={busy} saving={savingRules} revision={stored.rulesRevision}
        onBusyChange={setSavingRules} onRulesChanged={stored.reload} />
      <TransactionsPanel stored={stored} disabled={busy} />

      <footer>For local use only. Keep the backend and database private.</footer>
    </main>
  );
}
