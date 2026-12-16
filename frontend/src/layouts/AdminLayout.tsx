import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useOutletContext } from 'react-router-dom';
import { useBankConnection } from '../features/bank/useBankConnection';
import { useStoredTransactions } from '../features/transactions/useStoredTransactions';

type AdminContext = {
  bank: ReturnType<typeof useBankConnection>;
  stored: ReturnType<typeof useStoredTransactions>;
  savingRules: boolean;
  setSavingRules: (saving: boolean) => void;
  busy: boolean;
};

export function useAdmin() {
  return useOutletContext<AdminContext>();
}

export default function AdminLayout() {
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
  const mutating = bank.syncing || stored.savingId !== null || savingRules;

  return (
    <section aria-labelledby="admin-heading">
      <h2 id="admin-heading">Administration</h2>
      <nav className="admin-nav" aria-label="Administration">
        <Link to="/" aria-disabled={mutating} onClick={(event) => { if (mutating) event.preventDefault(); }}>Dashboard</Link>
        <NavLink to="/admin/transactions" aria-disabled={mutating} onClick={(event) => { if (mutating) event.preventDefault(); }}>Transactions</NavLink>
        <NavLink to="/admin/categories" aria-disabled={mutating} onClick={(event) => { if (mutating) event.preventDefault(); }}>Categories</NavLink>
      </nav>
      <Outlet context={{ bank, stored, savingRules, setSavingRules, busy } satisfies AdminContext} />
    </section>
  );
}
