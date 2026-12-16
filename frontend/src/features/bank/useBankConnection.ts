import { useCallback, useState } from 'react';
import { ApiError, errorMessage, getAccounts, syncTransactions, type Account, type SyncResult } from '../../api';

export function useBankConnection(onSynced: () => Promise<void>) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountKey, setAccountKey] = useState('');
  const [state, setState] = useState<'loading' | 'connected' | 'disconnected' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);

  const reload = useCallback(async (signal?: AbortSignal) => {
    setState('loading');
    setError(null);
    try {
      const next = await getAccounts(signal);
      if (signal?.aborted) return;
      setAccounts(next);
      setAccountKey((current) => next.some((account) => account.key === current) ? current : next[0]?.key ?? '');
      setState('connected');
    } catch (failure) {
      if (signal?.aborted) return;
      setState(failure instanceof ApiError && failure.status === 401 ? 'disconnected' : 'error');
      setError(errorMessage(failure));
    }
  }, []);

  function selectAccount(key: string) {
    setAccountKey(key);
    setSyncResult(null);
    setSyncError(null);
  }

  async function sync() {
    if (!accountKey) return;
    setSyncing(true);
    setSyncError(null);
    setSyncResult(null);
    try {
      setSyncResult(await syncTransactions(accountKey));
      await onSynced();
    } catch (failure) {
      setSyncError(errorMessage(failure));
      if (failure instanceof ApiError && failure.status === 401) {
        setState('disconnected');
        setError(failure.message);
      }
    } finally {
      setSyncing(false);
    }
  }

  return { accounts, accountKey, state, error, syncing, syncError, syncResult, reload, selectAccount, sync };
}
