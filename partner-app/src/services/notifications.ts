import type { AppNotification, NotificationPrefs } from '@/types';
import { rpc } from './rpc';

export function listNotifications() {
  return rpc<AppNotification[]>('get_broker_notifications');
}

export function getNotificationPrefs() {
  return rpc<NotificationPrefs>('get_notification_prefs');
}

export function updateNotificationPrefs(prefs: NotificationPrefs) {
  return rpc<{ ok: boolean }>('update_notification_prefs', { p_prefs: prefs });
}

/** Registers this device's Expo push token against the signed-in profile. */
export function registerPushToken(token: string, platform: string) {
  return rpc<{ ok: boolean }>('register_push_token', { p_token: token, p_platform: platform });
}

export function markNotificationRead(id: string) {
  return rpc<{ ok: boolean }>('mark_broker_notification_read', { p_id: id });
}

export function markAllNotificationsRead() {
  return rpc<{ ok: boolean }>('mark_all_broker_notifications_read');
}
