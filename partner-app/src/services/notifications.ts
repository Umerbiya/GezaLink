import type { AppNotification } from '@/types';
import { rpc } from './rpc';

export function listNotifications() {
  return rpc<AppNotification[]>('get_broker_notifications');
}

export function markNotificationRead(id: string) {
  return rpc<{ ok: boolean }>('mark_broker_notification_read', { p_id: id });
}

export function markAllNotificationsRead() {
  return rpc<{ ok: boolean }>('mark_all_broker_notifications_read');
}
