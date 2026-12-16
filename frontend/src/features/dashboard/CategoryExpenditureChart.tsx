import type { ExpenditureSummary } from './expenditureSummary';

export default function CategoryExpenditureChart({ summary }: { summary: ExpenditureSummary }) {
  return <section className="panel expenditure-category-panel" aria-labelledby="category-expenditure-heading">
    <h3 id="category-expenditure-heading">Expenditure by category</h3>
    {summary.categories.length === 0
      ? <div className="empty"><h3>No expenditure recorded this month</h3>
        <p>Sync transactions in Settings, or check that stored transactions are in NOK and booked this month.</p></div>
      : <ul className="expenditure-chart" aria-label="Expenditure by category">
        {summary.categories.map((category) => <li key={category.name}>
          <div className="category-chart-label">
            <span>{category.name}</span>
            <div className="category-chart-values"><strong>{category.amount}</strong>
              <span className="category-share">{category.share.toFixed(1)}%</span></div>
          </div>
          <div className="category-chart-track" aria-hidden="true">
            <div className="category-chart-fill" style={{ width: `${category.share}%` }} />
          </div>
        </li>)}
      </ul>}
  </section>;
}
