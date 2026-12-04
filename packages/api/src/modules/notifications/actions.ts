'use server';

/**
 * `notifications` — Server Action wrappers (S5.5: the portal's preference centre).
 *
 * The same services the Expo app reaches through the REST contracts (`notifications.*`), run as the signed-in person. A refusal carries the
 * bare code in `message` (`notification_locked`, `account_suspended`).
 */

import { runAsSessionActor } from '../../session-actor';
import {
  getMyNotificationPreferences,
  setMyNotificationLocale,
  setMyNotificationPreference,
  type SetPreferenceInput,
} from './service';

export async function getMyNotificationPreferencesAction() {
  return runAsSessionActor('getMyNotificationPreferences', (tx, actor) => getMyNotificationPreferences(tx, actor));
}

export async function setMyNotificationPreferenceAction(input: SetPreferenceInput) {
  return runAsSessionActor('setMyNotificationPreference', (tx, actor) => setMyNotificationPreference(tx, actor, input));
}

export async function setMyNotificationLocaleAction(input: { locale: 'en' | 'am' }) {
  return runAsSessionActor('setMyNotificationLocale', (tx, actor) => setMyNotificationLocale(tx, actor, input));
}
