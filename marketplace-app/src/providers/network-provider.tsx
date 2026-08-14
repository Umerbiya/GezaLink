import * as Network from 'expo-network';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { deriveConnectivityStatus, type ConnectivityStatus } from '@/lib/connectivity';

interface NetworkContextValue {
  status: ConnectivityStatus;
  isOnline: boolean;
  isConnected: boolean;
  isInternetReachable: boolean;
  type: Network.NetworkStateType | null;
  /** Forces a fresh read from the OS — used for a manual "retry" affordance. */
  checkNow: () => Promise<void>;
  /**
   * Registers `callback` to run once whenever connectivity transitions from a
   * non-online status back to `online`. Returns an unsubscribe function. Prefer
   * the `useOnReconnect` hook over calling this directly.
   */
  subscribeToReconnect: (callback: () => void) => () => void;
}

const NetworkContext = createContext<NetworkContextValue | null>(null);

/**
 * Single source of truth for device connectivity — mounted exactly once at the
 * app root (`_layout.tsx`), above every other provider. Two things depend on
 * that single-mount guarantee:
 *
 * 1. The native `addNetworkStateListener` subscription opened below is process-
 *    lifetime, not component-lifetime. Re-mounting this provider (or scattering
 *    ad hoc `useNetworkState()` calls across other components, as the previous
 *    implementation did in `NetworkBanner`) would open redundant native
 *    listeners. On iOS in particular that risks starving the shared
 *    `NWPathMonitor` instance expo-network keeps internally: once its listener
 *    count drops to zero it calls `monitor.cancel()`, and Apple's
 *    `NWPathMonitor` cannot be restarted after `cancel()` — so a mount/unmount
 *    churn can silently stop delivering events for good.
 * 2. Every consumer (banner, data providers) reads from this one context
 *    instead of subscribing independently, so there is exactly one listener
 *    and one piece of state to keep correct.
 *
 * Root cause this replaces: connectivity state used to live only inside
 * `NetworkBanner` via `useNetworkState()`. That hook itself is fine, but
 * nothing else in the app could observe it — so `listings-provider`,
 * `appointments-provider`, etc. fetched once on mount and, on failure, latched
 * an `error` flag that only a manual pull-to-refresh could clear. The device
 * could reconnect and the *banner* would correctly hide, while the "couldn't
 * load, tap to retry" screen underneath it stayed frozen — which is what
 * actually read as "the app keeps showing the offline state". Fixed by adding
 * the `subscribeToReconnect` pub/sub below, which those providers now use
 * (`useOnReconnect`) to retry themselves automatically.
 */
export function NetworkProvider({ children }: { children: ReactNode }) {
  // Assume online until the first real read completes, matching the previous
  // banner's behavior of never flashing "offline" during the ~milliseconds it
  // takes `getNetworkStateAsync` to resolve on launch.
  const [isConnected, setIsConnected] = useState(true);
  const [isInternetReachable, setIsInternetReachable] = useState(true);
  const [type, setType] = useState<Network.NetworkStateType | null>(null);

  // Mirrors `status` outside of React state so the effect below can detect an
  // offline→online transition without taking `status` as a dependency (which
  // would tear down and re-add the native listener on every change).
  const statusRef = useRef<ConnectivityStatus>('online');
  const listenersRef = useRef(new Set<() => void>());

  const applyState = useCallback((state: Network.NetworkState) => {
    const nextConnected = state.isConnected ?? true;
    const nextReachable = state.isInternetReachable ?? true;
    const nextStatus = deriveConnectivityStatus(state.isConnected, state.isInternetReachable);

    setIsConnected(nextConnected);
    setIsInternetReachable(nextReachable);
    setType(state.type ?? null);

    const prevStatus = statusRef.current;
    statusRef.current = nextStatus;
    if (prevStatus !== 'online' && nextStatus === 'online') {
      // Snapshot before iterating: a callback that itself unsubscribes (e.g. a
      // provider that only wants one retry) must not mutate the set mid-loop.
      for (const listener of [...listenersRef.current]) listener();
    }
  }, []);

  const checkNow = useCallback(async () => {
    try {
      applyState(await Network.getNetworkStateAsync());
    } catch {
      // getNetworkStateAsync only throws when the native module itself is
      // unavailable (unsupported platform/runtime) — not on a transient
      // connectivity failure — so there is no meaningful state to fall back to.
    }
  }, [applyState]);

  useEffect(() => {
    let mounted = true;

    // Initial read on mount — expo-network's native listener does not replay
    // the current state to a newly-attached JS listener (Android registers its
    // ConnectivityManager callback once at native-module init, well before this
    // effect runs, so we'd otherwise have no state until the *next* change).
    void (async () => {
      try {
        const state = await Network.getNetworkStateAsync();
        if (mounted) applyState(state);
      } catch {
        // Native module unavailable (unsupported platform/runtime) — nothing to
        // fall back to; the default "online" state stands until proven otherwise.
      }
    })();

    // The persistent listener: opened once, for the life of the app.
    const subscription = Network.addNetworkStateListener((state) => {
      if (mounted) applyState(state);
    });

    // Belt-and-suspenders resync on foreground resume. Android's
    // registerDefaultNetworkCallback and iOS's NWPathMonitor both keep
    // observing in the background, but the RN JS thread can be suspended while
    // backgrounded and drop an event that arrives during that window. Re-reading
    // on every resume guarantees the UI can never be stuck on a stale reading
    // after the app comes back from the background.
    const appStateSub = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'active') void checkNow();
    });

    return () => {
      mounted = false;
      subscription.remove();
      appStateSub.remove();
    };
  }, [applyState, checkNow]);

  const subscribeToReconnect = useCallback((callback: () => void) => {
    listenersRef.current.add(callback);
    return () => {
      listenersRef.current.delete(callback);
    };
  }, []);

  const status = deriveConnectivityStatus(isConnected, isInternetReachable);

  const value: NetworkContextValue = {
    status,
    isOnline: status === 'online',
    isConnected,
    isInternetReachable,
    type,
    checkNow,
    subscribeToReconnect,
  };

  return <NetworkContext.Provider value={value}>{children}</NetworkContext.Provider>;
}

export function useNetwork(): NetworkContextValue {
  const ctx = useContext(NetworkContext);
  if (!ctx) throw new Error('useNetwork must be used within a NetworkProvider');
  return ctx;
}

/**
 * Fires `onReconnect` once each time connectivity transitions from offline back
 * to online. Data providers use this to retry a failed fetch without requiring
 * the user to pull-to-refresh or restart the app. `onReconnect` is read from a
 * ref so callers can pass an inline closure without re-subscribing on every
 * render — keep it cheap/idempotent, since a flapping connection can trigger it
 * more than once in quick succession.
 */
export function useOnReconnect(onReconnect: () => void): void {
  const { subscribeToReconnect } = useNetwork();
  const callbackRef = useRef(onReconnect);
  useEffect(() => {
    callbackRef.current = onReconnect;
  }, [onReconnect]);

  useEffect(() => subscribeToReconnect(() => callbackRef.current()), [subscribeToReconnect]);
}
