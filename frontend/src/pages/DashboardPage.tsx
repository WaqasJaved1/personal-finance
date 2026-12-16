import CategoryExpenditureChart from '../features/dashboard/CategoryExpenditureChart';
import ExpenditureOverview from '../features/dashboard/ExpenditureOverview';
import { useExpenditureSummary } from '../features/dashboard/useExpenditureSummary';

export default function DashboardPage() {
  const { summary, loading, error, reload } = useExpenditureSummary();

  return <section className="dashboard-page" aria-labelledby="dashboard-heading" aria-busy={loading}>
    <div className="section-heading">
      <div><h2 id="dashboard-heading">Dashboard</h2>
        <p className="muted">{summary?.month ?? 'Current month'} · All accounts · NOK</p></div>
      <button className="subtle" disabled={loading} onClick={() => void reload()}>Refresh dashboard</button>
    </div>
    {loading && <p role="status">Loading expenditure...</p>}
    {error && <p className="error" role="alert">{error}
      {summary && ' Previously loaded figures are shown and may be out of date.'}</p>}
    {summary && <>
      {summary.excludedCurrencies.length > 0 && <p className="currency-warning" role="status">
        Non-NOK expense transactions excluded: {summary.excludedCurrencies.map((item) => `${item.currency} (${item.count})`).join(', ')}.
        No currency conversion is applied.
      </p>}
      <ExpenditureOverview summary={summary} />
      <CategoryExpenditureChart summary={summary} />
    </>}
  </section>;
}
