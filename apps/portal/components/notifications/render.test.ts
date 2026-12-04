/**
 * S5.5: the preference centre rendered to static HTML in both languages with the real message catalogs, for the person who has everything at its
 * default and for one who has switched things off. A missing message key throws (`onError`), so this is also the test that every key the screen
 * asks for exists in en and am.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { resolvePreferences } from '@Gezalink/core-sdk/notifications';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('@Gezalink/api/modules/notifications/actions', () => ({
  getMyNotificationPreferencesAction: async () => ({ data: null, error: null }),
  setMyNotificationPreferenceAction: async () => ({ data: null, error: null }),
  setMyNotificationLocaleAction: async () => ({ data: null, error: null }),
}));

import { NotificationPreferences } from '@/components/notifications/notification-preferences';

const render = (locale: 'en' | 'am', el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa', onError: (e: Error) => { throw e; } } as never, el),
  );

describe.each(['en', 'am'] as const)('the preference centre in %s', (locale) => {
  const initial = { locale, cells: resolvePreferences({}) };

  it('draws a row per category, a switch per cell that exists and a dash where it does not', () => {
    const html = render(locale, createElement(NotificationPreferences, { initial }));
    expect(html.match(/<th scope="row"/g)).toHaveLength(8);
    expect(html.match(/role="switch"/g)).toHaveLength(17);
    expect(html.match(/>–</g)).toHaveLength(8 * 3 - 17);
    expect(html).toContain('<caption class="sr-only">');
    expect(html.match(/<th scope="col"/g)).toHaveLength(4);
  });

  it('locks billing and security (six disabled switches that are on) and leaves marketing off', () => {
    const html = render(locale, createElement(NotificationPreferences, { initial }));
    const disabled = html.match(/<button[^>]*role="switch"[^>]*disabled=""[^>]*>/g) ?? [];
    expect(disabled).toHaveLength(6);
    for (const b of disabled) expect(b).toContain('aria-checked="true"');
    const off = html.match(/<button[^>]*role="switch"[^>]*aria-checked="false"[^>]*>/g) ?? [];
    expect(off).toHaveLength(1); // marketing email, off until chosen
  });

  it('names every switch by its category and channel, so the matrix is not read by position alone', () => {
    const html = render(locale, createElement(NotificationPreferences, { initial }));
    const labels = [...html.matchAll(/role="switch"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(labels).size).toBe(17);
  });

  it('marks the language the person chose as pressed', () => {
    const html = render(locale, createElement(NotificationPreferences, { initial: { locale: 'am', cells: initial.cells } }));
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true"[^>]*>አማርኛ</);
  });

  it('shows what the person switched off', () => {
    const cells = resolvePreferences({ 'offers:push': false, 'messages:email': false, 'marketing:email': true });
    const html = render(locale, createElement(NotificationPreferences, { initial: { locale, cells } }));
    const off = html.match(/<button[^>]*role="switch"[^>]*aria-checked="false"[^>]*>/g) ?? [];
    expect(off).toHaveLength(2);
  });

  it('with no initial data it says it is loading, and never draws a matrix', () => {
    const html = render(locale, createElement(NotificationPreferences));
    expect(html).not.toContain('<table');
    expect(html).toContain('role="status"');
  });
});
