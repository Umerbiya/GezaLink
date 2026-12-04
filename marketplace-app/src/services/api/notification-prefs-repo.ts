import type { ContractInputs, ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * The preference centre (S5.5, spec `engagement.md` §5): contract-first endpoints (`packages/core-sdk/src/contracts/notifications.ts`).
 * A failure is the client's `{ message }` error with the bare code, shown through `notificationErrorMessage`.
 */

export type NotificationPreferences = ContractOutputs['notifications.getPreferences'];
export type NotificationCell = NotificationPreferences['cells'][number];
export type NotificationLocale = ContractInputs['notifications.setLocale']['locale'];

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const fetchNotificationPreferences = async (): Promise<NotificationPreferences> =>
  unwrap(await apiClient.contract('notifications.getPreferences', {}));

export const saveNotificationPreference = async (cell: Pick<NotificationCell, 'category' | 'channel' | 'enabled'>): Promise<NotificationCell> =>
  unwrap(await apiClient.contract('notifications.setPreference', cell));

export const saveNotificationLocale = async (locale: NotificationLocale): Promise<NotificationLocale> =>
  unwrap(await apiClient.contract('notifications.setLocale', { locale })).locale;
