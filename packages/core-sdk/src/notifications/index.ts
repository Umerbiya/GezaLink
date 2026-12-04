/**
 * Notification categories, channels and the preference rules (v2 S5.5, spec `engagement.md` §5).
 *
 * Pure and dependency free. The SQL door `_set_notification_preference` and the function `_notification_allowed` are the authority (they hold the
 * same three lists, and `notifications.db.test.ts` reads them back from the database); this is what lets the preference centre draw its
 * matrix and say "locked" before the round trip.
 *
 * A **category** is what a person switches; a **channel** is where it arrives. Not every pair exists: chat has no in-app bell (the inbox is
 * the in-app surface), an offer is a push, and marketing mail is the only marketing there is. `NOTIFICATION_CHANNELS_OF` is the set of pairs.
 * `billing` and `security` are **locked on**: a person cannot switch off the notices of money or of the account. Marketing is **off by default**.
 */

export const NOTIFICATION_CATEGORIES = [
  'messages',
  'offers',
  'viewings',
  'listing_status',
  'billing',
  'security',
  'saved_search_alerts',
  'marketing',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CHANNELS = ['in_app', 'push', 'email'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** The channels a category can arrive on. A cell outside this set does not exist (no row, no switch). */
export const NOTIFICATION_CHANNELS_OF: Record<NotificationCategory, readonly NotificationChannel[]> = {
  messages: ['push', 'email'],
  offers: ['push'],
  viewings: ['in_app', 'push'],
  listing_status: ['in_app', 'push', 'email'],
  billing: ['in_app', 'push', 'email'],
  security: ['in_app', 'push', 'email'],
  saved_search_alerts: ['in_app', 'push'],
  marketing: ['email'],
};

/** Categories that cannot be switched off, on any channel (spec §5: "billing and security emails cannot be switched off"). */
export const NOTIFICATION_LOCKED_CATEGORIES = ['billing', 'security'] as const satisfies readonly NotificationCategory[];

/** Categories that are off until the person switches them on. */
export const NOTIFICATION_DEFAULT_OFF_CATEGORIES = ['marketing'] as const satisfies readonly NotificationCategory[];

export const NOTIFICATION_LOCALES = ['en', 'am'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

export const isNotificationCategory = (value: unknown): value is NotificationCategory =>
  (NOTIFICATION_CATEGORIES as readonly unknown[]).includes(value);
export const isNotificationChannel = (value: unknown): value is NotificationChannel =>
  (NOTIFICATION_CHANNELS as readonly unknown[]).includes(value);

export const isNotificationLocked = (category: NotificationCategory): boolean =>
  (NOTIFICATION_LOCKED_CATEGORIES as readonly NotificationCategory[]).includes(category);

export const isNotificationChannelOf = (category: NotificationCategory, channel: NotificationChannel): boolean =>
  NOTIFICATION_CHANNELS_OF[category].includes(channel);

/** One cell of the matrix, as the preference centre draws it. */
export interface NotificationPreferenceCell {
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
  locked: boolean;
}

/**
 * The effective value of a cell: a locked category is on whatever was stored, a stored choice wins, otherwise the category's default.
 * `stored` is the person's explicit choice for this cell, or `undefined` when they never made one.
 */
export function effectivePreference(category: NotificationCategory, stored: boolean | undefined): boolean {
  if (isNotificationLocked(category)) return true;
  if (stored !== undefined) return stored;
  return !(NOTIFICATION_DEFAULT_OFF_CATEGORIES as readonly NotificationCategory[]).includes(category);
}

/** Every existing cell, in display order, resolved against the person's stored choices (`"<category>:<channel>" -> boolean`). */
export function resolvePreferences(stored: Readonly<Record<string, boolean>>): NotificationPreferenceCell[] {
  const cells: NotificationPreferenceCell[] = [];
  for (const category of NOTIFICATION_CATEGORIES) {
    for (const channel of NOTIFICATION_CHANNELS_OF[category]) {
      cells.push({ category, channel, enabled: effectivePreference(category, stored[`${category}:${channel}`]), locked: isNotificationLocked(category) });
    }
  }
  return cells;
}
