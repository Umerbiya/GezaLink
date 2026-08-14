import { useCallback, useRef, useState } from 'react';

const DEFAULT_COOLDOWN_MS = 1500;

/**
 * Wraps a retry callback (a provider's `reload`/`refresh`, or a screen's own
 * refetch) with two guards that the pre-existing ad hoc "tap retry" /
 * `useOnReconnect(() => { if (error) void reload() })" call sites didn't have:
 *
 * 1. **Concurrency dedupe** — a second tap (or a reconnect firing while a manual
 *    retry is still in flight) is ignored instead of starting an overlapping
 *    fetch, which could otherwise race and leave state set by whichever
 *    request happens to resolve last.
 * 2. **Cooldown debounce** — a flapping connection (offline/online several times
 *    in a couple seconds, common on a weak signal) can fire `useOnReconnect`
 *    repeatedly; without a cooldown that becomes a retry storm hitting the
 *    backend on every flap instead of once the connection actually settles.
 *
 * Exposes `retrying` so callers can show the button's loading state without
 * each screen re-implementing its own `isRetrying` boolean.
 */
export function useErrorRetry(
  retryFn: () => void | Promise<void>,
  options?: { cooldownMs?: number },
): { retry: () => void; retrying: boolean } {
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);
  const lastAttemptRef = useRef(0);
  const cooldownMs = options?.cooldownMs ?? DEFAULT_COOLDOWN_MS;

  const retry = useCallback(() => {
    if (retryingRef.current) return;
    const now = Date.now();
    if (now - lastAttemptRef.current < cooldownMs) return;
    lastAttemptRef.current = now;
    retryingRef.current = true;
    setRetrying(true);
    void Promise.resolve(retryFn()).finally(() => {
      retryingRef.current = false;
      setRetrying(false);
    });
  }, [retryFn, cooldownMs]);

  return { retry, retrying };
}
