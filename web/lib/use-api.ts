'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, errorMessage } from './api';

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  status: number | null;
  loading: boolean;
  /** Loads again; resolves to whether it worked. */
  reload: () => Promise<boolean>;
}

/** Loads `GET /api<path>` on mount and whenever `path` changes. Pass null to skip. */
export function useApi<T>(path: string | null): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(path !== null);

  const reload = useCallback(async () => {
    if (path === null) return false;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError(null);
      setStatus(200);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      setStatus(err instanceof ApiError ? err.status : null);
      return false;
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, status, loading, reload };
}

/** useApi for a list the server sends in batches (`?limit=`): `loadMore` asks for the next batch as well. */
export function useListApi<T>(path: string, batch: number): ApiState<T> & { loadMore: () => void } {
  const [limit, setLimit] = useState(batch);
  const state = useApi<T>(`${path}${limit > batch ? `?limit=${limit}` : ''}`);
  return { ...state, loadMore: () => setLimit((n) => n + batch) };
}
