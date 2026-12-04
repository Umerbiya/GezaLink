/**
 * Notification contracts — the preference centre (S5.5, spec `engagement.md` §5).
 *
 * Owned by the `notifications` module (master plan §4, M6). A person's switches are a category (messages, offers, viewings, listing status,
 * billing, security, saved-search alerts, marketing) by a channel (in-app, push, email); a cell that does not exist for a category is not in the
 * list. `billing` and `security` are locked ON (every cell `locked: true`, and a request to turn one off is `notification_locked`); marketing is off
 * until chosen. The language the notices are written in (`en` or `am`) is part of the same screen.
 *
 * Every role may read and change its own switches (staff have a bell too); a suspended account may read and cannot change.
 */

import { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, NOTIFICATION_LOCALES } from '../notifications';
import { defineEndpoint, z } from './define';

export const notificationCategory = z.enum(NOTIFICATION_CATEGORIES);
export const notificationChannel = z.enum(NOTIFICATION_CHANNELS);
export const notificationLocale = z.enum(NOTIFICATION_LOCALES);

export const notificationCell = z.object({
  category: notificationCategory,
  channel: notificationChannel,
  enabled: z.boolean(),
  /** `true` for billing and security: the switch is on and cannot be turned off. */
  locked: z.boolean(),
});

export const notificationPreferences = z.object({
  locale: notificationLocale,
  /** Every cell that exists, in display order. */
  cells: z.array(notificationCell),
});

export const getPreferences = defineEndpoint({
  method: 'GET',
  path: '/me/notification-preferences',
  auth: 'required',
  input: z.object({}),
  output: notificationPreferences,
  errors: ['unauthenticated', 'forbidden'],
  summary: "The caller's notification switches (category by channel) and the language of their notices.",
});

export const setPreference = defineEndpoint({
  method: 'PUT',
  path: '/me/notification-preferences',
  auth: 'required',
  input: z.object({ category: notificationCategory, channel: notificationChannel, enabled: z.boolean() }),
  output: notificationCell,
  errors: ['unauthenticated', 'forbidden', 'account_suspended', 'invalid_notification_preference', 'notification_locked'],
  summary: 'Switch one category on one channel on or off. Billing and security cannot be switched off.',
});

export const setLocale = defineEndpoint({
  method: 'PUT',
  path: '/me/notification-locale',
  auth: 'required',
  input: z.object({ locale: notificationLocale }),
  output: z.object({ locale: notificationLocale }),
  errors: ['unauthenticated', 'forbidden', 'account_suspended', 'invalid_notification_locale'],
  summary: 'Choose the language (English or Amharic) the notices are written in.',
});
