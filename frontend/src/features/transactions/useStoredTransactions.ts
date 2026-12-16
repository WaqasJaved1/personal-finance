import { useCallback, useState } from 'react';
import { errorMessage, getTransactions, updateCategory, type Transaction } from '../../api';

export function useStoredTransactions() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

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

  async function saveCategory(id: string, category: string | null) {
    setSavingId(id);
    try {
      const savedCategory = await updateCategory(id, category);
      setTransactions((current) => current.map((row) => row.id === id ? { ...row, category: savedCategory } : row));
    } finally {
      setSavingId(null);
    }
  }

  return { transactions, loading, error, savingId, reload, saveCategory, busy: loading || savingId !== null };
}
