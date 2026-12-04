/**
 * S5.5: the pure side of the preference centre. The error codes the screen explains are held to the contracts' lists and to both message
 * files (a missing line would be a raw code on screen), and the matrix is drawn from the shared category and channel lists.
 */
import { describe, expect, it } from 'vitest';

import { contracts } from '@Gezalink/core-sdk/contracts';
import { NOTIFICATION_CATEGORIES, resolvePreferences } from '@Gezalink/core-sdk/notifications';

import am from '../messages/am.json';
import en from '../messages/en.json';
import { CHANNEL_COLUMNS, PREFERENCE_ERROR_CODES, preferenceErrorKey, toRows } from './notification-prefs';

describe('toRows', () => {
  const rows = toRows(resolvePreferences({}));

  it('has a row per category, in display order, and a cell only where the pair exists', () => {
    expect(rows.map((r) => r.category)).toEqual([...NOTIFICATION_CATEGORIES]);
    expect(Object.keys(rows.find((r) => r.category === 'offers')!.cells)).toEqual(['push']);
    expect(Object.keys(rows.find((r) => r.category === 'billing')!.cells)).toEqual([...CHANNEL_COLUMNS]);
    expect(Object.keys(rows.find((r) => r.category === 'marketing')!.cells)).toEqual(['email']);
  });

  it('marks billing and security as locked, and marketing as off by default', () => {
    expect(rows.filter((r) => r.locked).map((r) => r.category)).toEqual(['billing', 'security']);
    expect(rows.filter((r) => r.offByDefault).map((r) => r.category)).toEqual(['marketing']);
    expect(rows.find((r) => r.category === 'marketing')!.cells.email?.enabled).toBe(false);
  });

  it('leaves out a category with no cells', () => {
    expect(toRows([])).toEqual([]);
  });
});

describe('preferenceErrorKey', () => {
  it('names a line for every code a preference call can answer, in both languages', () => {
    const answered = new Set<string>(
      ['notifications.getPreferences', 'notifications.setPreference', 'notifications.setLocale'].flatMap((n) => [
        ...contracts[n as keyof typeof contracts].errors,
      ]),
    );
    for (const code of answered) expect(PREFERENCE_ERROR_CODES, code).toContain(code);
    for (const catalog of [en, am]) {
      for (const code of PREFERENCE_ERROR_CODES) {
        expect((catalog.notificationPrefs.errors as Record<string, string>)[code], code).toBeTruthy();
      }
      expect(catalog.notificationPrefs.errors.generic).toBeTruthy();
    }
  });

  it('reads the bare code of a service refusal, the portal\'s UNAUTHENTICATED, and falls back to the generic line', () => {
    expect(preferenceErrorKey({ message: 'notification_locked' })).toBe('errors.notification_locked');
    expect(preferenceErrorKey({ code: 'UNAUTHENTICATED' })).toBe('errors.unauthenticated');
    expect(preferenceErrorKey({ message: ' account_suspended ' })).toBe('errors.account_suspended');
    expect(preferenceErrorKey({ message: 'something odd' })).toBe('errors.generic');
    expect(preferenceErrorKey(null)).toBe('errors.generic');
  });
});

describe('the message files', () => {
  it('have the same keys in English and Amharic, a title and a hint for every category, and a name for every channel', () => {
    const keys = (o: unknown, prefix = ''): string[] =>
      Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
    expect(keys(am.notificationPrefs).sort()).toEqual(keys(en.notificationPrefs).sort());
    for (const catalog of [en, am]) {
      for (const c of NOTIFICATION_CATEGORIES) {
        const entry = (catalog.notificationPrefs.categories as Record<string, { title: string; hint: string }>)[c];
        expect(entry?.title, c).toBeTruthy();
        expect(entry?.hint, c).toBeTruthy();
      }
      for (const ch of CHANNEL_COLUMNS) expect((catalog.notificationPrefs.channels as Record<string, string>)[ch], ch).toBeTruthy();
    }
  });

  it('write no exclamation mark and no emoji', () => {
    const all = JSON.stringify([en.notificationPrefs, am.notificationPrefs]);
    expect(all).not.toMatch(/[!！]/);
    expect(all).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
