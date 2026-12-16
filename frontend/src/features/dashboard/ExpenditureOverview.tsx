import type { ExpenditureSummary } from './expenditureSummary';

export default function ExpenditureOverview({ summary }: { summary: ExpenditureSummary }) {
  return <section className="panel expenditure-overview" aria-labelledby="expenditure-heading">
    <div className="expenditure-heading-group">
      <h3 id="expenditure-heading">Total expenditure</h3>
      <p className="expenditure-total">{summary.total}</p>
    </div>
    <div className="expenditure-budget">
      <div className="budget-labels">
        <span>{summary.usage} of plan used</span>
        <span>Planned: <strong>{summary.planned}</strong></span>
      </div>
      <div className={`budget-track ${summary.overBudget ? 'over-budget' : ''}`} role="meter"
        aria-label="Monthly expenditure against plan" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={summary.progress}
        aria-valuetext={`${summary.total} spent of ${summary.planned} planned; ${summary.usage} used`}>
        <div className="budget-fill" style={{ width: `${summary.progress}%` }} />
      </div>
      <p className={summary.overBudget ? 'budget-warning' : 'budget-remaining'}>
        <strong>{summary.balance}</strong> {summary.overBudget ? 'over plan' : 'remaining'}
      </p>
    </div>
  </section>;
}
