import { supabase } from '@/lib/supabase';

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  deepLink: string | null;
  isRead: boolean;
  createdAt: number;
}

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  deep_link: string | null;
  is_read: boolean;
  created_at: string;
}

export async function fetchNotifications(): Promise<AppNotification[]> {
  const { data, error } = await supabase.rpc('get_my_notifications');
  if (error) throw error;
  return ((data as NotificationRow[]) ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    deepLink: r.deep_link,
    isRead: !!r.is_read,
    createdAt: Date.parse(r.created_at) || Date.now(),
  }));
}

export async function registerPushToken(token: string, platform: string): Promise<void> {
  const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: platform });
  if (error) throw error;
}

export async function markNotificationRead(id: string): Promise<void> {
  const { error } = await supabase.rpc('mark_notification_read', { p_id: id });
  if (error) throw error;
}

export async function markAllNotificationsRead(): Promise<void> {
  const { error } = await supabase.rpc('mark_all_notifications_read');
  if (error) throw error;
}

export async function deleteNotification(id: string): Promise<void> {
  // `in_app_notifications` has RLS enabled with no policies (every mutation goes
  // through a SECURITY DEFINER RPC, see db/2026-07-02-c7-notifications.sql) — a
  // direct table delete is always rejected with 403.
  const { error } = await supabase.rpc('delete_notification', { p_id: id });
  if (error) throw error;
}
