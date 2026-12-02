import Constants from 'expo-constants';
import * as Device from 'expo-device';
import type * as NotificationsNS from 'expo-notifications';
import { type Href, router } from 'expo-router';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';

import { useErrorRetry } from '@/hooks/use-error-retry';
import { resolveDeepLink } from '@/lib/deep-link';
import { classifyError, type AppErrorKind } from '@/lib/errors';
import { captureError } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useNetwork, useOnReconnect } from '@/providers/network-provider';
import {
  type AppNotification,
  deleteNotification as deleteNotificationRepo,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  registerPushToken,
} from '@/services/api/notifications-repo';

interface NotificationsContextValue {
  notifications: AppNotification[];
  unreadCount: number;
  hydrated: boolean;
  pushEnabled: boolean;
  /** Whether remote push is even possible here (false in Expo Go). */
  pushSupported: boolean;
  /** Classified reason the last fetch failed — `notifications` is only whatever
   * was previously loaded while this is set. `null` once synced successfully. */
  errorKind: AppErrorKind | null;
  refresh: () => void;
  /** Guarded retry for use with `ErrorView` — deduped/debounced, see `useErrorRetry`. */
  retry: () => void;
  retrying: boolean;
  markRead: (id: string) => void;
  markAllRead: () => void;
  deleteNotification: (id: string) => void;
  /** Prompts for permission and registers the Expo push token (dev build only). */
  enablePush: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

// expo-notifications removed remote push from Expo Go (SDK 53+) and THROWS on import
// there — so it is loaded lazily and only outside Expo Go. The in-app notification
// center (reads `in_app_notifications`) works everywhere regardless.
const IS_EXPO_GO = Constants.executionEnvironment === 'storeClient';
const PUSH_SUPPORTED = !IS_EXPO_GO && Device.isDevice;

let notifModule: typeof NotificationsNS | null | undefined;
function loadNotifications(): typeof NotificationsNS | null {
  if (!PUSH_SUPPORTED) return null;
  if (notifModule === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      notifModule = require('expo-notifications') as typeof NotificationsNS;
    } catch {
      notifModule = null;
    }
  }
  return notifModule ?? null;
}

let handlerSet = false;
function ensureHandler(n: typeof NotificationsNS) {
  if (handlerSet) return;
  handlerSet = true;
  n.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

async function getExpoToken(request: boolean): Promise<string | null> {
  const n = loadNotifications();
  if (!n) return null;
  ensureHandler(n);
  let status = (await n.getPermissionsAsync()).status;
  if (status !== 'granted' && request) {
    status = (await n.requestPermissionsAsync()).status;
  }
  if (status !== 'granted') return null;
  if (Platform.OS === 'android') {
    await n
      .setNotificationChannelAsync('default', {
        name: 'Default',
        importance: n.AndroidImportance.DEFAULT,
      })
      .catch(() => {});
  }
  try {
    const projectId = (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId;
    const token = await n.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return token.data;
  } catch {
    return null;
  }
}

/** In-app notification center + (dev-build) Expo push registration (project.md §4.6). */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { isOnline } = useNetwork();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [errorKind, setErrorKind] = useState<AppErrorKind | null>(null);

  const fetchAndApply = useCallback(async () => {
    if (!user) return;
    try {
      setNotifications(await fetchNotifications());
      setErrorKind(null);
    } catch (err) {
      const kind = classifyError(err, isOnline);
      setErrorKind(kind);
      captureError(err, { provider: 'notifications', kind });
    }
  }, [user, isOnline]);

  const refresh = useCallback(() => {
    void fetchAndApply();
  }, [fetchAndApply]);
  const { retry, retrying } = useErrorRetry(fetchAndApply);

  // Pull the fresh list once connectivity is restored — the in-app center has no
  // other signal that a fetch it silently swallowed (see `fetchAndApply`'s catch
  // above) can now succeed.
  useOnReconnect(retry);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!user) {
        if (active) {
          setNotifications([]);
          setHydrated(true);
          setPushEnabled(false);
          setErrorKind(null);
        }
        return;
      }
      await fetchAndApply();
      if (active) setHydrated(true);
      // Register the token silently if push is supported and already granted.
      const token = await getExpoToken(false);
      if (token) {
        try {
          await registerPushToken(token, Platform.OS);
          if (active) setPushEnabled(true);
        } catch {
          // ignore
        }
      }
    };
    void run();
    return () => {
      active = false;
    };
    // Deliberately keyed on `user` only — `fetchAndApply`'s identity also
    // changes with `isOnline`, but this initial-load-and-register-push effect
    // shouldn't re-run (and re-register the push token) on every connectivity
    // flap. Reconnect-triggered refetches are handled separately via `retry`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Permission can also be granted from the OS Settings app while this app is
  // backgrounded (not just via the in-app Enable button) — re-check silently on
  // every foreground so the Enable button hides without needing an app restart.
  useEffect(() => {
    if (!user || !PUSH_SUPPORTED) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void (async () => {
        const token = await getExpoToken(false);
        if (token) {
          try {
            await registerPushToken(token, Platform.OS);
            setPushEnabled(true);
          } catch {
            // ignore
          }
        }
      })();
    });
    return () => sub.remove();
  }, [user]);

  // `refresh` gets a new identity whenever `user` changes; keep a ref to the latest
  // one so the listener effect below doesn't need it as a dependency and can register
  // the expo-notifications listeners exactly once for the provider's lifetime instead
  // of tearing them down/re-adding them on every sign-in/sign-out.
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  // Live delivery (Phase 8): Postgres `postgres_changes` realtime is gone along
  // with direct Supabase access, so a new `in_app_notifications` row no longer
  // pings the center itself. Replaced with a focus-triggered refetch — every
  // foreground transition re-pulls the list through the RPC (works even in
  // Expo Go, where there is no push to trigger a background refresh either) —
  // plus a floor poll interval so a notification that arrives while the app is
  // already in the foreground still shows up within a bounded time, matching
  // the migration plan's "something changed, refetch the RPC" pattern for every
  // realtime site this phase removes.
  const POLL_INTERVAL_MS = 45_000;
  useEffect(() => {
    if (!user) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshRef.current();
    });
    const interval = setInterval(() => refreshRef.current(), POLL_INTERVAL_MS);
    return () => {
      sub.remove();
      clearInterval(interval);
    };
  }, [user]);

  useEffect(() => {
    const n = loadNotifications();
    if (!n) return;

    // Foreground arrival → pull the fresh list so the badge/center update.
    const received = n.addNotificationReceivedListener(() => refreshRef.current());

    // Tap on a push (foreground or background) → deep-link to the target route.
    const navigateFromData = (data: unknown) => {
      const link = (data as { deepLink?: unknown } | null)?.deepLink;
      const target = typeof link === 'string' ? resolveDeepLink(link) : null;
      if (target) {
        try {
          router.push(target as Href);
        } catch {
          // route may not exist in this build — ignore
        }
      }
    };
    const responded = n.addNotificationResponseReceivedListener((response) => {
      refreshRef.current();
      navigateFromData(response.notification.request.content.data);
    });

    // Cold start from a notification tap.
    void n
      .getLastNotificationResponseAsync()
      .then((response) => {
        if (response) navigateFromData(response.notification.request.content.data);
      })
      .catch(() => {
        // ignore — cold-start deep link is best-effort
      });

    return () => {
      received.remove();
      responded.remove();
    };
  }, []);

  const markRead = useCallback(
    (id: string) => {
      setNotifications((prev) => prev.map((no) => (no.id === id ? { ...no, isRead: true } : no)));
      if (user) void markNotificationRead(id).catch(() => {});
    },
    [user],
  );

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((no) => ({ ...no, isRead: true })));
    if (user) void markAllNotificationsRead().catch(() => {});
  }, [user]);

  const deleteNotification = useCallback(
    (id: string) => {
      setNotifications((prev) => prev.filter((no) => no.id !== id));
      if (user) {
        void deleteNotificationRepo(id).catch((err) => {
          console.error('[notifications] Failed to delete notification:', err);
        });
      }
    },
    [user],
  );

  const enablePush = useCallback(async () => {
    const token = await getExpoToken(true);
    if (token && user) {
      try {
        await registerPushToken(token, Platform.OS);
        setPushEnabled(true);
      } catch {
        // ignore
      }
    }
  }, [user]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <NotificationsContext.Provider
      value={{
        notifications,
        unreadCount,
        hydrated,
        pushEnabled,
        pushSupported: PUSH_SUPPORTED,
        errorKind,
        refresh,
        retry,
        retrying,
        markRead,
        markAllRead,
        deleteNotification,
        enablePush,
      }}
    >
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error('useNotifications must be used within a NotificationsProvider');
  return ctx;
}
