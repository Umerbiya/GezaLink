/**
 * `notifications` — the preference centre (S5.5, spec `engagement.md` §5).
 *
 * A person's switches are rows of `notification_preferences` (category by channel), written only by the SQL door
 * `_set_notification_preference`; the language of their notices is `profiles.notification_prefs ->> 'locale'`, written by
 * `_set_notification_locale`. `billing` and `security` are locked ON: the door refuses to turn one off (`notification_locked`) and a CHECK
 * on the table says the same. Marketing is off until chosen. What the sender does with them is `send.ts`.
 *
 * Authorization: every role has its own switches (`notification.preferences`, an `own` write key: a suspended account is refused
 * `account_suspended`, a deleted one everything). Reading your own switches is a read of your own rows, keyed on `auth.uid()` inside the SQL
 * function; there is no one else's row to ask for.
 */

import {
  isNotificationCategory,
  isNotificationChannel,
  isNotificationChannelOf,
  NOTIFICATION_LOCALES,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationLocale,
  type NotificationPreferenceCell,
} from '@Gezalink/core-sdk/notifications';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { door } from './plumbing';

export interface NotificationPreferences {
  locale: NotificationLocale;
  cells: NotificationPreferenceCell[];
}

// permissions: n/a — the caller's own rows only: the SQL function reads `auth.uid()`, so there is no other person's row to ask for
export async function getMyNotificationPreferences(tx: Tx, _actor: Actor): Promise<NotificationPreferences> {
  const rows = await door(tx, () => tx.$queryRaw<Array<{ prefs: NotificationPreferences }>>`SELECT public._my_notification_preferences() AS prefs`);
  const prefs = rows[0]?.prefs;
  if (!prefs) throw new DomainError('internal_error');
  return prefs;
}

export interface SetPreferenceInput {
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
}

/** Switch one cell. `invalid_notification_preference` for a pair that does not exist, `notification_locked` for an attempt to turn billing or security off. */
export async function setMyNotificationPreference(tx: Tx, actor: Actor, input: SetPreferenceInput): Promise<NotificationPreferenceCell> {
  assertCan(actor, 'notification.preferences', { ownerId: actor.id });
  // Fail before the round trip for what no database could accept; the door repeats every check.
  if (!isNotificationCategory(input.category) || !isNotificationChannel(input.channel) || !isNotificationChannelOf(input.category, input.channel)) {
    throw new DomainError('invalid_notification_preference');
  }
  const rows = await door(
    tx,
    () => tx.$queryRaw<Array<{ cell: NotificationPreferenceCell }>>`
      SELECT public._set_notification_preference(${input.category}, ${input.channel}, ${input.enabled}) AS cell`,
  );
  const cell = rows[0]?.cell;
  if (!cell) throw new DomainError('internal_error');
  return cell;
}

/** Choose the language of the notices. `invalid_notification_locale` for anything but `en` or `am`. */
export async function setMyNotificationLocale(tx: Tx, actor: Actor, input: { locale: NotificationLocale }): Promise<{ locale: NotificationLocale }> {
  assertCan(actor, 'notification.preferences', { ownerId: actor.id });
  if (!(NOTIFICATION_LOCALES as readonly string[]).includes(input.locale)) throw new DomainError('invalid_notification_locale');
  const rows = await door(tx, () => tx.$queryRaw<Array<{ locale: NotificationLocale }>>`SELECT public._set_notification_locale(${input.locale}) AS locale`);
  const locale = rows[0]?.locale;
  if (!locale) throw new DomainError('internal_error');
  return { locale };
}
