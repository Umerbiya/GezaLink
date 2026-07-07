import Constants from 'expo-constants';
import * as Device from 'expo-device';
import type * as NotificationsNS from 'expo-notifications';
import { type Href, router } from 'expo-router';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { useAuth } from '@/providers/auth-provider';
import {
  type AppNotification,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  registerPushToken,
} from '@/services/supabase/notifications-repo';

interface NotificationsContextValue {
  notifications: AppNotification[];
  unreadCount: number;
  hydrated: boolean;
  pushEnabled: boolean;
  /** Whether remote push is even possible here (false in Expo Go). */
  pushSupported: boolean;
  refresh: () => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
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
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);

  const refresh = useCallback(() => {
    if (!user) return;
    void (async () => {
      try {
        setNotifications(await fetchNotifications());
      } catch {
        // offline: keep current
      }
    })();
  }, [user]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!user) {
        if (active) {
          setNotifications([]);
          setHydrated(true);
          setPushEnabled(false);
        }
        return;
      }
      try {
        const list = await fetchNotifications();
        if (active) setNotifications(list);
      } catch {
        // keep current
      }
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
  }, [user]);

  useEffect(() => {
    const n = loadNotifications();
    if (!n) return;

    // Foreground arrival → pull the fresh list so the badge/center update.
    const received = n.addNotificationReceivedListener(() => refresh());

    // Tap on a push (foreground or background) → deep-link to the target route.
    const navigateFromData = (data: unknown) => {
      const link = (data as { deepLink?: unknown } | null)?.deepLink;
      if (typeof link === 'string' && link.startsWith('/')) {
        try {
          router.push(link as Href);
        } catch {
          // route may not exist in this build — ignore
        }
      }
    };
    const responded = n.addNotificationResponseReceivedListener((response) => {
      refresh();
      navigateFromData(response.notification.request.content.data);
    });

    // Cold start from a notification tap.
    void n.getLastNotificationResponseAsync().then((response) => {
      if (response) navigateFromData(response.notification.request.content.data);
    });

    return () => {
      received.remove();
      responded.remove();
    };
  }, [refresh]);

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
        refresh,
        markRead,
        markAllRead,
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
