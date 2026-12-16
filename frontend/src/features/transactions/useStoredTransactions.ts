import { useCallback, useState } from 'react';
import { ApiError, errorMessage, getTransactions, updateCategory, type Transaction } from '../../api';
import { ensureCategoryRule } from '../categories/ensureCategoryRule';

export function useStoredTransactions() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [rulesRevision, setRulesRevision] = useState(0);

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const next = await getTransactions(signal);
      if (!signal?.aborted) setTransactions(next);
    } catch (failure) {
      if (!signal?.aborted) setError(errorMessage(failure));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  async function saveCategory(id: string, category: string | null, keyword?: string) {
    setSavingId(id);
    setError(null);
    try {
      const savedCategory = await updateCategory(id, category);
      setTransactions((current) => current.map((row) => row.id === id ? { ...row, category: savedCategory } : row));
      if (savedCategory && keyword !== undefined) {
        try {
          await ensureCategoryRule(savedCategory, keyword);
        } catch (failure) {
          const message = `The transaction category was saved, but its rule could not be saved. ${errorMessage(failure)} Open Categories in the admin area to add or retry the keyword.`;
          setError(message);
          throw new ApiError(failure instanceof ApiError ? failure.status : 0, message);
        } finally {
          setRulesRevision((current) => current + 1);
        }
        await reload();
      }
    } finally {
      setSavingId(null);
    }
  }

  return { transactions, loading, error, savingId, rulesRevision, reload, saveCategory, busy: loading || savingId !== null };
}
