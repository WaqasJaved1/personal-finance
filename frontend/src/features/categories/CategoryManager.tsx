import { useEffect, useState } from 'react';
import {
  createRuleCategory, deleteKeyword, deleteRuleCategory, errorMessage, getCategories,
  renameRuleCategory, saveKeyword, type RuleCategory,
} from '../../api';

function RuleForm({ label, initial = '', button, disabled, clearOnSave = false, onSave }: {
  label: string;
  initial?: string;
  button: string;
  disabled: boolean;
  clearOnSave?: boolean;
  onSave: (value: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(initial);
  useEffect(() => { setValue(initial); }, [initial]);
  return <form className="rule-form" onSubmit={async (event) => {
    event.preventDefault();
    if (await onSave(value.trim()) && clearOnSave) setValue('');
  }}>
    <label>
      {label}
      <input value={value} required maxLength={100} disabled={disabled}
        onChange={(event) => setValue(event.target.value)} />
    </label>
    <button className="small" disabled={disabled || !value.trim() || (!clearOnSave && value.trim() === initial)}>
      {button}
    </button>
  </form>;
}

type DeleteTarget = { categoryId: string; keywordId?: string; label: string };

export default function CategoryManager({ disabled, revision, onBusyChange, onRulesChanged }: {
  disabled: boolean;
  revision: number;
  onBusyChange: (busy: boolean) => void;
  onRulesChanged: () => Promise<void>;
}) {
  const [categories, setCategories] = useState<RuleCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);

  async function load(signal?: AbortSignal) {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await getCategories(signal);
      if (!signal?.aborted) setCategories(next);
    } catch (failure) {
      if (!signal?.aborted) setLoadError(errorMessage(failure));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [revision]);

  async function mutate(action: () => Promise<void>, success: string, appliesRules = true): Promise<boolean> {
    setSaving(true);
    onBusyChange(true);
    setError(null);
    setMessage(null);
    try {
      await action();
      setMessage(success);
      if (appliesRules) await onRulesChanged();
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }

  const busy = disabled || saving || loading || loadError !== null;

  return <div className="category-management">
    <p className="muted">Keywords match case-insensitive substrings in descriptions, cleaned descriptions and merchant names.
      Matches across different categories leave a transaction uncategorized.</p>
    <p className="hint">Keyword changes, category renames/deletions and sync apply rules to all stored uncategorized
      transactions across all accounts, including missing records. Existing assignments are preserved.
      Renaming or deleting a rule category does not change existing transaction labels.
      Transaction category edits offer a reviewed keyword rule by default; uncheck Create matching rule to save only a label.
      Clearing a label leaves it uncategorized until rules next run.</p>
    <button className="subtle" disabled={disabled || saving || loading} onClick={() => void load()}>Reload categories</button>
    {loading && <p role="status">Loading categories...</p>}
    {loadError && <p className="error" role="alert">{loadError} Previously loaded rules may be out of date.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {saving && <p role="status">Saving rules...</p>}
    {message && <p className="saved" role="status">{message}</p>}

    {deleting && <div className="delete-confirmation" role="group" aria-label="Confirm deletion">
      <p>Delete {deleting.label}? {deleting.keywordId ? '' : 'All its keywords will also be deleted. '}
        Existing transaction labels will be kept. Remaining rules will run on uncategorized transactions.</p>
      <button className="small danger" disabled={busy} onClick={() => void mutate(async () => {
        if (deleting.keywordId) {
          await deleteKeyword(deleting.categoryId, deleting.keywordId);
          setCategories((current) => current.map((category) => category.id === deleting.categoryId
            ? { ...category, keywords: category.keywords.filter((keyword) => keyword.id !== deleting.keywordId) }
            : category));
        } else {
          await deleteRuleCategory(deleting.categoryId);
          setCategories((current) => current.filter((category) => category.id !== deleting.categoryId));
        }
        setDeleting(null);
      }, 'Deleted. Existing transaction labels were preserved.')}>Confirm delete</button>
      {' '}<button className="small subtle" disabled={saving} onClick={() => setDeleting(null)}>Cancel</button>
    </div>}

    <RuleForm label="New category name" button="Create category" disabled={busy} clearOnSave onSave={(name) =>
      mutate(async () => {
        const category = await createRuleCategory(name);
        setCategories((current) => [...current, category]);
      }, 'Category created. Add keywords to make a rule.', false)} />

    {!loading && !loadError && categories.length === 0 && <p className="empty">No rule categories yet. Create a category, then add a keyword.</p>}
    <div className="rule-cards">{categories.map((category) =>
      <section className="rule-card" key={category.id} aria-label={`Rule category ${category.name}`}>
        <div className="section-heading">
          <h3>{category.name}</h3>
          <button className="small subtle" disabled={busy || deleting !== null} onClick={() =>
            setDeleting({ categoryId: category.id, label: `category "${category.name}"` })}>Delete category</button>
        </div>
        <RuleForm label={`Rename category ${category.name}`} initial={category.name} button="Rename" disabled={busy}
          onSave={(name) => mutate(async () => {
            const savedName = await renameRuleCategory(category.id, name);
            setCategories((current) => current.map((item) => item.id === category.id ? { ...item, name: savedName } : item));
          }, 'Category renamed. Existing transaction labels were preserved.')} />
        {category.keywords.length === 0 && <p className="hint">No keywords yet. This category will not match any transactions.</p>}
        <ul className="keyword-list">{category.keywords.map((keyword) =>
          <li key={keyword.id}>
            <RuleForm label={`Edit keyword ${keyword.keyword} in ${category.name}`} initial={keyword.keyword}
              button="Save keyword" disabled={busy} onSave={(value) => mutate(async () => {
                const saved = await saveKeyword(category.id, value, keyword.id);
                setCategories((current) => current.map((item) => item.id === category.id
                  ? { ...item, keywords: item.keywords.map((entry) => entry.id === saved.id ? saved : entry) } : item));
              }, 'Keyword updated. Rules applied to uncategorized transactions.')} />
            <button className="small subtle" disabled={busy || deleting !== null} onClick={() =>
              setDeleting({ categoryId: category.id, keywordId: keyword.id, label: `keyword "${keyword.keyword}"` })}>Delete keyword</button>
          </li>)}</ul>
        <RuleForm label={`New keyword for ${category.name}`} button="Add keyword" disabled={busy} clearOnSave
          onSave={(keyword) => mutate(async () => {
            const saved = await saveKeyword(category.id, keyword);
            setCategories((current) => current.map((item) => item.id === category.id
              ? { ...item, keywords: [...item.keywords, saved] } : item));
          }, 'Keyword added. Rules applied to uncategorized transactions.')} />
      </section>)}</div>
  </div>;
}
