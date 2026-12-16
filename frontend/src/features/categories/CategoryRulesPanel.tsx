import { useState } from 'react';
import CategoryManager from './CategoryManager';

export default function CategoryRulesPanel({ disabled, saving, revision, onBusyChange, onRulesChanged }: {
  disabled: boolean;
  saving: boolean;
  revision: number;
  onBusyChange: (busy: boolean) => void;
  onRulesChanged: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section className="panel" aria-labelledby="rules-heading">
      <div className="section-heading">
        <div><h2 id="rules-heading">Category rules</h2><p className="muted">Organize categories and keyword matching rules.</p></div>
        <button className="subtle" aria-expanded={expanded} aria-controls="category-management"
          disabled={saving} onClick={() => setExpanded((current) => !current)}>
          {expanded ? 'Hide categories' : 'Manage categories'}
        </button>
      </div>
      {expanded && <div id="category-management"><CategoryManager disabled={disabled} revision={revision}
        onBusyChange={onBusyChange} onRulesChanged={onRulesChanged} /></div>}
    </section>
  );
}
