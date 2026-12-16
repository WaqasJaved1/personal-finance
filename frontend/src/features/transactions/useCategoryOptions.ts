import { useCallback, useEffect, useState } from 'react';
import { errorMessage, getCategories, type RuleCategory } from '../../api';

export function useCategoryOptions(revision: number) {
  const [categories, setCategories] = useState<RuleCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const next = await getCategories(signal);
      if (!signal?.aborted) setCategories(next);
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
  }, [reload, revision]);

  return { categories, loading, error, reload };
}
