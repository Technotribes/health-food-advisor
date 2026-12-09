import { useCallback, useEffect, useRef, useState } from 'react';
import { AppApiError, createRequestAbortController, normalizeApiError } from '../api';

export type AsyncStatus = 'idle' | 'loading' | 'success' | 'empty' | 'error';

export interface AsyncState<T> {
  status: AsyncStatus;
  data: T | null;
  error: AppApiError | null;
  isLoading: boolean;
  isError: boolean;
  isEmpty: boolean;
  isNetworkUnavailable: boolean;
  execute: () => Promise<void>;
  retry: () => Promise<void>;
  reset: () => void;
}

export interface UseAsyncStateOptions<T> {
  immediate?: boolean;
  isEmpty?: (data: T) => boolean;
}

/**
 * Reusable async state hook supporting initial loading, empty responses,
 * normalized API/network errors, retry, and AbortController cancellation.
 */
export function useAsyncState<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  options: UseAsyncStateOptions<T> = {}
): AsyncState<T> {
  const { immediate = false, isEmpty: checkEmpty } = options;

  const [status, setStatus] = useState<AsyncStatus>(
    immediate ? 'loading' : 'idle'
  );
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<AppApiError | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const cancelInFlight = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  const execute = useCallback(async () => {
    cancelInFlight();
    const controller = createRequestAbortController();
    abortRef.current = controller;

    setStatus('loading');
    setError(null);

    try {
      const result = await fetcherRef.current(controller.signal);
      if (controller.signal.aborted) {
        return;
      }

      const empty =
        checkEmpty !== undefined
          ? checkEmpty(result)
          : Array.isArray(result)
            ? result.length === 0
            : result === null || result === undefined;

      setData(result);
      setStatus(empty ? 'empty' : 'success');
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      const normalized = normalizeApiError(err);
      if (normalized.code === 'CANCELED') {
        return;
      }
      setError(normalized);
      setStatus('error');
    }
  }, [cancelInFlight, checkEmpty]);

  const reset = useCallback(() => {
    cancelInFlight();
    setData(null);
    setError(null);
    setStatus('idle');
  }, [cancelInFlight]);

  useEffect(() => {
    if (immediate) {
      void execute();
    }
    return () => {
      cancelInFlight();
    };
  }, [immediate, execute, cancelInFlight]);

  return {
    status,
    data,
    error,
    isLoading: status === 'loading',
    isError: status === 'error',
    isEmpty: status === 'empty',
    isNetworkUnavailable: error?.code === 'NETWORK_UNAVAILABLE',
    execute,
    retry: execute,
    reset,
  };
}
