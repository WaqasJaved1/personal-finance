import BankPanel from '../features/bank/BankPanel';
import TransactionsPanel from '../features/transactions/TransactionsPanel';
import { useAdmin } from '../layouts/AdminLayout';

export default function TransactionsPage() {
  const { bank, stored, busy } = useAdmin();
  return <>
    <h2 className="page-title">Transactions</h2>
    <BankPanel bank={bank} disabled={busy} />
    <TransactionsPanel stored={stored} disabled={busy} />
  </>;
}
