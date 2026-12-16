import { useEffect, useState } from 'react';
import { errorMessage, type RuleCategory, type Transaction } from '../../api';

export default function CategoryEditor({ transaction, disabled, saving, categories, categoriesDisabled, onSave }: {
  transaction: Transaction;
  disabled: boolean;
  saving: boolean;
  categories: readonly RuleCategory[];
  categoriesDisabled: boolean;
  onSave: (id: string, category: string | null, keyword?: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(transaction.category ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [createRule, setCreateRule] = useState(true);
  const [keyword, setKeyword] = useState(transaction.description?.trim() ?? '');
  const changingCategory = Boolean(draft.trim()) && draft.trim() !== transaction.category;
  const invalidKeyword = changingCategory && createRule && (!keyword.trim() || keyword.trim().length > 100);

  useEffect(() => { setDraft(transaction.category ?? ''); }, [transaction.category]);

  function changeDraft(value: string) {
    setDraft(value);
    setSaved(null);
    setError(null);
  }

  async function save(category: string | null) {
    setError(null);
    setSaved(null);
    try {
      await onSave(transaction.id, category, category && createRule ? keyword.trim() : undefined);
      setDraft(category ?? '');
      setSaved(category && createRule ? 'Category and rule saved' : 'Category saved');
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <form className="category-editor" onSubmit={(event) => {
      event.preventDefault();
      void save(draft.trim() || null);
    }}>
      <label className="sr-only" htmlFor={`category-choice-${transaction.id}`}>
        Choose existing category for {transaction.description ?? 'transaction'} on {transaction.booking_date}
      </label>
      <select className="category-choice" id={`category-choice-${transaction.id}`}
        value={categories.some((category) => category.name === draft) ? draft : ''}
        disabled={disabled || categoriesDisabled || categories.length === 0}
        onChange={(event) => changeDraft(event.target.value)}>
        <option value="" disabled>Choose existing category</option>
        {categories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}
      </select>
      <label className="sr-only" htmlFor={`category-${transaction.id}`}>
        Category for {transaction.description ?? 'transaction'} on {transaction.booking_date}
      </label>
      <input id={`category-${transaction.id}`} value={draft} maxLength={100}
        placeholder="Uncategorized" disabled={disabled}
        onChange={(event) => changeDraft(event.target.value)} />
      {changingCategory && <div className="rule-preview">
        <label className="checkbox-label">
          <input type="checkbox" checked={createRule} disabled={disabled}
            onChange={(event) => setCreateRule(event.target.checked)} />
          Create matching rule
        </label>
        {createRule && <>
          <label htmlFor={`keyword-${transaction.id}`}>Review rule keyword</label>
          <input id={`keyword-${transaction.id}`} value={keyword} maxLength={100} disabled={disabled}
            onChange={(event) => setKeyword(event.target.value)} />
          <p className="hint">Use 1–100 characters. Creates or reuses the category and keyword.
            Rules apply to other matching uncategorized transactions. Existing assignments stay unchanged.</p>
        </>}
      </div>}
      <div className="category-actions">
        <button type="submit" className="small" disabled={disabled || invalidKeyword || (draft.trim() || null) === transaction.category}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="small subtle" disabled={disabled || transaction.category === null}
          onClick={() => void save(null)}>Clear</button>
      </div>
      {error && <p className="row-error" role="alert">{error}</p>}
      {saved && <span className="saved" role="status">{saved}</span>}
    </form>
  );
}
