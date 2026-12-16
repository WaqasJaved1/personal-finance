import { useCallback, useEffect, useState } from 'react';
import { errorMessage, getTransactions } from '../../api';
import { buildExpenditureSummary, type ExpenditureSummary } from './expenditureSummary';

export function useExpenditureSummary() {
  const [summary, setSummary] = useState<ExpenditureSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const transactions = await getTransactions(signal);
      if (!signal?.aborted) setSummary(buildExpenditureSummary(transactions, new Date()));
    } catch (failure) {
      if (!signal?.aborted) setError(errorMessage(failure));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  return { summary, loading, error, reload };
}
