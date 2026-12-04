/**
 * The pure side of the preference centre (S5.5): which cells make a row, and which line explains a refusal. Client components cannot import a
 * module's index (server code), so this restates only what the screen needs, from the shared lists in `@Gezalink/core-sdk/notifications`.
 * `notification-prefs.test.ts` holds the error codes to the contracts and to both message files.
 */

import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationPreferenceCell,
} from '@Gezalink/core-sdk/notifications';

export interface PreferenceRow {
  category: NotificationCategory;
  /** Billing and security: every switch is on and cannot be turned off. */
  locked: boolean;
  /** Off until the person switches it on (marketing). */
  offByDefault: boolean;
  cells: Partial<Record<NotificationChannel, NotificationPreferenceCell>>;
}

/** One row per category that has at least one cell, in display order, with the cells keyed by channel. */
export function toRows(cells: readonly NotificationPreferenceCell[]): PreferenceRow[] {
  return NOTIFICATION_CATEGORIES.flatMap((category) => {
    const mine = cells.filter((c) => c.category === category);
    if (mine.length === 0) return [];
    return [
      {
        category,
        locked: mine.every((c) => c.locked),
        offByDefault: category === 'marketing',
        cells: Object.fromEntries(mine.map((c) => [c.channel, c])) as PreferenceRow['cells'],
      },
    ];
  });
}

/** The channel columns, in display order. */
export const CHANNEL_COLUMNS = NOTIFICATION_CHANNELS;

/** Every code a preference call can refuse with, each with its own line in `notificationPrefs.errors`. */
export const PREFERENCE_ERROR_CODES: readonly string[] = [
  'unauthenticated',
  'forbidden',
  'account_suspended',
  'notification_locked',
  'invalid_notification_preference',
  'invalid_notification_locale',
];

/** The key of the line that explains a failed call (a service carries the bare code in `message`). Anything else is the generic line. */
export function preferenceErrorKey(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code === 'UNAUTHENTICATED' ? 'unauthenticated' : (error?.message ?? '').trim();
  return `errors.${PREFERENCE_ERROR_CODES.includes(code) ? code : 'generic'}`;
}
