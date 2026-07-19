import Constants from 'expo-constants';
import * as Device from 'expo-device';
import type * as NotificationsNS from 'expo-notifications';
import { Platform } from 'react-native';

// expo-notifications removed remote push from Expo Go (SDK 53+) and THROWS on
// import there — so it is loaded lazily and only outside Expo Go. The in-app
// notification center (reads in_app_notifications) works everywhere regardless.
const IS_EXPO_GO = Constants.executionEnvironment === 'storeClient';

/** True when this build can actually receive remote push (dev/prod build, real device). */
export const PUSH_SUPPORTED = !IS_EXPO_GO && Device.isDevice;

let notifModule: typeof NotificationsNS | null | undefined;
export function loadNotifications(): typeof NotificationsNS | null {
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

/**
 * Resolves this device's Expo push token, requesting OS permission only when
 * `request` is true (so silent startup registration never nags the user).
 * Returns null in Expo Go, on simulators, or when permission is denied.
 */
export async function getExpoPushToken(request: boolean): Promise<string | null> {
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
