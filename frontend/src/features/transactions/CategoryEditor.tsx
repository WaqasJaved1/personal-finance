import { useEffect, useState } from 'react';
import { errorMessage, type Transaction } from '../../api';

export default function CategoryEditor({ transaction, disabled, saving, onSave }: {
  transaction: Transaction;
  disabled: boolean;
  saving: boolean;
  onSave: (id: string, category: string | null) => Promise<void>;
}) {
  const [draft, setDraft] = useState(transaction.category ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => { setDraft(transaction.category ?? ''); }, [transaction.category]);

  async function save(category: string | null) {
    setError(null);
    setSaved(false);
    try {
      await onSave(transaction.id, category);
      setDraft(category ?? '');
      setSaved(true);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <form className="category-editor" onSubmit={(event) => {
      event.preventDefault();
      void save(draft.trim() || null);
    }}>
      <label className="sr-only" htmlFor={`category-${transaction.id}`}>
        Category for {transaction.description ?? 'transaction'} on {transaction.booking_date}
      </label>
      <input id={`category-${transaction.id}`} value={draft} maxLength={100}
        placeholder="Uncategorized" disabled={disabled}
        onChange={(event) => { setDraft(event.target.value); setSaved(false); setError(null); }} />
      <div className="category-actions">
        <button type="submit" className="small" disabled={disabled || (draft.trim() || null) === transaction.category}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="small subtle" disabled={disabled || transaction.category === null}
          onClick={() => void save(null)}>Clear</button>
      </div>
      {error && <p className="row-error" role="alert">{error}</p>}
      {saved && <span className="saved" role="status">Category saved</span>}
    </form>
  );
}
