import { Link, Navigate, Route, Routes, useMatch } from 'react-router-dom';
import AdminLayout from './layouts/AdminLayout';
import CategoriesPage from './pages/CategoriesPage';
import DashboardPage from './pages/DashboardPage';
import TransactionsPage from './pages/TransactionsPage';

export default function App() {
  const inAdmin = useMatch('/admin/*') !== null;
  const onDashboard = useMatch('/') !== null;
  return (
    <main className={onDashboard ? 'dashboard-shell' : undefined}>
      <header className="page-header">
        <div><h1>Personal finance</h1></div>
        <div className="header-actions">
          <span className="local-badge">Local · Single user</span>
          {!inAdmin && <Link className="settings-link" to="/admin/transactions">Settings</Link>}
        </div>
      </header>

      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Navigate to="transactions" replace />} />
          <Route path="transactions" element={<TransactionsPage />} />
          <Route path="categories" element={<CategoriesPage />} />
        </Route>
        <Route path="*" element={<section className="panel"><h2>Page not found</h2><Link to="/">Go to Dashboard</Link></section>} />
      </Routes>

    </main>
  );
}
