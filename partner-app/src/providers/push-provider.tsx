import { type Href, useRouter } from 'expo-router';
import React, { useEffect } from 'react';
import { Platform } from 'react-native';

import { getExpoPushToken, loadNotifications } from '@/lib/push';
import { useAuth } from '@/providers/auth-provider';
import { registerPushToken } from '@/services/notifications';

/**
 * Registers the device's Expo push token once a broker is signed in and wires
 * tap-to-navigate deep links. Best-effort throughout: no-ops in Expo Go / on
 * simulators, and never blocks the UI. The in-app notification center is the
 * source of truth; push is a courtesy banner layer.
 */
export function PushProvider({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const router = useRouter();

  // Register the token when a session is present. Requests OS permission the
  // first time so approved brokers get push without visiting settings.
  useEffect(() => {
    if (!session) return;
    let active = true;
    void (async () => {
      const token = await getExpoPushToken(true);
      if (!active || !token) return;
      try {
        await registerPushToken(token, Platform.OS);
      } catch {
        // ignore — server-side prefs / retries handle the rest
      }
    })();
    return () => {
      active = false;
    };
  }, [session]);

  // Tap on a push (foreground/background/cold-start) → deep-link to the target.
  useEffect(() => {
    const n = loadNotifications();
    if (!n) return;

    const navigateFromData = (data: unknown) => {
      const raw = (data as { deepLink?: unknown } | null)?.deepLink;
      if (typeof raw !== 'string' || !raw.startsWith('/')) return;
      // The offer RPCs/edge function emit the tenant-app deep link `/offers/{id}`;
      // the partner app's detail route is the singular `/offer/{id}` (tab/detail
      // convention, matching deal/[id] & listing/[id]). Normalize so broker push
      // taps land on the negotiation screen instead of failing silently.
      const link = raw.replace(/^\/offers\//, '/offer/');
      try {
        router.push(link as Href);
      } catch {
        // route may not exist in this build — ignore
      }
    };

    const responded = n.addNotificationResponseReceivedListener((response) => {
      navigateFromData(response.notification.request.content.data);
    });

    void n.getLastNotificationResponseAsync().then((response) => {
      if (response) navigateFromData(response.notification.request.content.data);
    });

    return () => {
      responded.remove();
    };
  }, [router]);

  return <>{children}</>;
}
