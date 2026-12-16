import CategoryManager from '../features/categories/CategoryManager';
import { useAdmin } from '../layouts/AdminLayout';

export default function CategoriesPage() {
  const { stored, savingRules, setSavingRules, busy } = useAdmin();
  return <section className="panel" aria-labelledby="rules-heading">
    <div className="section-heading">
      <div><h2 id="rules-heading">Categories</h2><p className="muted">Organize categories and keyword matching rules.</p></div>
    </div>
    {stored.error && <p className="error" role="alert">{stored.error} Stored transactions may be out of date.</p>}
    <CategoryManager disabled={busy} revision={stored.rulesRevision} onBusyChange={setSavingRules} onRulesChanged={stored.reload} />
    {savingRules && <p className="hint">Please wait for the rule change to finish before leaving this page.</p>}
  </section>;
}
