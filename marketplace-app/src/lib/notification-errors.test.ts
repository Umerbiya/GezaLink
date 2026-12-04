import { CONTRACTS } from '@Gezalink/api-client';
import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import { NOTIFICATION_ERROR_MESSAGES, notificationErrorMessage } from '@/lib/notification-errors';

const USED = Object.keys(CONTRACTS).filter((n) => n.startsWith('notifications.')) as (keyof typeof CONTRACTS)[];
const GENERIC = new Set(['invalid_input', 'internal_error']);

describe('notification error copy', () => {
  const codes: string[] = [...new Set(USED.flatMap((name): string[] => [...CONTRACTS[name].errors]))].filter((c) => !GENERIC.has(c)).sort();

  it('covers the three preference contracts', () => {
    expect(USED.map(String).sort()).toEqual(['notifications.getPreferences', 'notifications.setLocale', 'notifications.setPreference']);
  });

  it('names every code the preference contracts can answer, and nothing else', () => {
    expect(codes.filter((c) => !(c in NOTIFICATION_ERROR_MESSAGES))).toEqual([]);
    expect(Object.keys(NOTIFICATION_ERROR_MESSAGES).filter((c) => !codes.includes(c))).toEqual([]);
  });

  it.each(codes)('%s has the same English in the map and the catalog, and an Amharic line', (code) => {
    const key = `notifPrefsError.${code}` as MessageKey;
    expect(messages.en[key]).toBe(NOTIFICATION_ERROR_MESSAGES[code]);
    expect(String(messages.am[key]).length).toBeGreaterThan(0);
  });

  it('follows the copy guidelines in both languages: no exclamation mark, no emoji', () => {
    for (const lang of ['en', 'am'] as const) {
      const offending = Object.entries(messages[lang])
        .filter(([key]) => key.startsWith('notifPrefs') || key.startsWith('account.notificationSettings'))
        .filter(([, text]) => /[!！]/.test(String(text)) || /\p{Extended_Pictographic}/u.test(String(text)))
        .map(([key]) => key);
      expect(offending).toEqual([]);
    }
  });

  it('has an Amharic line for every English preference string, and a title and hint for every category', () => {
    const missing = Object.keys(messages.en).filter((k) => k.startsWith('notifPrefs') && !String(messages.am[k as MessageKey] ?? '').length);
    expect(missing).toEqual([]);
    for (const c of ['messages', 'offers', 'viewings', 'listing_status', 'billing', 'security', 'saved_search_alerts', 'marketing']) {
      expect(messages.en[`notifPrefs.category.${c}.title` as MessageKey]).toBeTruthy();
      expect(messages.en[`notifPrefs.category.${c}.hint` as MessageKey]).toBeTruthy();
    }
  });
});

describe('notificationErrorMessage', () => {
  const t = (key: MessageKey) => messages.en[key] as string;

  it('uses the line of a known code, says so for a transport failure, and falls back to one generic line', () => {
    expect(notificationErrorMessage({ message: 'notification_locked' }, t)).toBe('Billing and security notices cannot be switched off.');
    expect(notificationErrorMessage({ message: 'network_error' }, t)).toMatch(/No connection/);
    expect(notificationErrorMessage({ message: 'something odd' }, t)).toMatch(/could not save/);
    expect(notificationErrorMessage(null, t)).toMatch(/could not save/);
  });
});
