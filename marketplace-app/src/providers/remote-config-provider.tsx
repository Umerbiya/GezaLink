import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { storageKeys } from '@/config/app-config';
import {
  DEFAULT_REMOTE_CONFIG,
  fetchRemoteConfig,
  isFlagOn,
  loadCachedConfig,
  saveCachedConfig,
  shouldRefresh,
  type RemoteConfig,
} from '@/config/remote-config';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';

interface RemoteConfigContextValue {
  config: RemoteConfig;
  /** True once a config from the server (not just the cache) has been applied this session. */
  isFresh: boolean;
  refresh: () => Promise<void>;
}

const RemoteConfigContext = createContext<RemoteConfigContextValue | null>(null);

/**
 * Feature flags and operating constants from `GET /v1/config`, loaded at boot (cached copy first, so flags are
 * known offline), re-fetched on sign-in/out because flags are evaluated per user, and again each time the app
 * comes back to the foreground (throttled to the server's 30 s cache). Mount it below `AuthProvider`.
 */
export function RemoteConfigProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [config, setConfig] = useState<RemoteConfig>(DEFAULT_REMOTE_CONFIG);
  const [isFresh, setIsFresh] = useState(false);
  const lastAttempt = useRef(0);

  const apply = useCallback((next: RemoteConfig) => {
    setConfig(next);
    setIsFresh(true);
    void saveCachedConfig(AsyncStorage, storageKeys.remoteConfig, next);
  }, []);

  // Boot: the cached copy right away, then the network.
  useEffect(() => {
    let active = true;
    void loadCachedConfig(AsyncStorage, storageKeys.remoteConfig).then((cached) => {
      if (active && cached) setConfig((current) => (current === DEFAULT_REMOTE_CONFIG ? cached : current));
    });
    return () => {
      active = false;
    };
  }, []);

  // Boot, and again whenever the signed-in user changes (flags depend on who is asking). The cleanup drops a
  // response that arrives after the user has changed, so one user's flags never land on the next.
  useEffect(() => {
    let active = true;
    lastAttempt.current = Date.now();
    void fetchRemoteConfig(apiClient).then((next) => {
      if (active && next) apply(next);
    });
    return () => {
      active = false;
    };
  }, [userId, apply]);

  // Foreground, throttled to the server's cache window.
  useEffect(() => {
    let active = true;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !shouldRefresh(lastAttempt.current, Date.now())) return;
      lastAttempt.current = Date.now();
      void fetchRemoteConfig(apiClient).then((next) => {
        if (active && next) apply(next);
      });
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [apply]);

  const refresh = useCallback(async () => {
    lastAttempt.current = Date.now();
    const next = await fetchRemoteConfig(apiClient);
    if (next) apply(next);
  }, [apply]);

  const value = useMemo(() => ({ config, isFresh, refresh }), [config, isFresh, refresh]);
  return <RemoteConfigContext.Provider value={value}>{children}</RemoteConfigContext.Provider>;
}

export function useRemoteConfig(): RemoteConfigContextValue {
  const ctx = useContext(RemoteConfigContext);
  if (!ctx) throw new Error('useRemoteConfig must be used within a RemoteConfigProvider');
  return ctx;
}

/** Is `key` on for the current user? False for an unknown flag and before any config has loaded. */
export function useFlag(key: string): boolean {
  return isFlagOn(useRemoteConfig().config, key);
}

/** The flag test itself, for a rule that reads several flags (`lib/app-flags.ts`). */
export function useFlags(): (key: string) => boolean {
  const { config } = useRemoteConfig();
  return (key) => isFlagOn(config, key);
}
