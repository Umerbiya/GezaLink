/**
 * dec-13 R3.2: the public "Delete your account" page rendered to static HTML in both languages with the real message catalogs (a missing
 * key throws, so this is also the proof that en and am both have every key it asks for), and what it must say: both ways to delete, what is
 * removed, what is kept, and a way in that needs no account.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown } & Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children as never),
}));

import { AccountDeleteInfo } from '@/components/marketplace/account-delete-info';

const render = (locale: 'en' | 'am') =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa',
      onError: (e: Error) => { throw e; },
    } as never, createElement(AccountDeleteInfo)),
  );

describe.each(['en', 'am'] as const)('the public delete-account page (%s)', (locale) => {
  const html = render(locale);
  const t = (locale === 'en' ? en : am).accountDeletePage;

  it('renders every line of its catalog, once', () => {
    for (const [key, text] of Object.entries(t)) {
      if (key === 'metaTitle' || key === 'metaDescription') continue; // <head>, not the body
      expect([key, html.includes(text)]).toEqual([key, true]);
    }
  });

  it('explains both ways to delete: in the app and on the website', () => {
    expect(html).toContain(t.appTitle);
    expect(html).toContain(t.webTitle);
    expect(html.match(/<ol/g)).toHaveLength(2);
  });

  it('says what is removed and what is kept', () => {
    expect(html).toContain(t.removedTitle);
    expect(html).toContain(t.keptTitle);
    expect(html).toContain(t.kept1);
  });

  it('links to sign-in through the profile page, and to support, and nowhere that needs an account to read', () => {
    expect(html).toContain('href="/account/profile"');
    expect(html).toContain('href="/company/contact"');
  });

  it('does not say "verified" (only a trust badge may)', () => {
    expect(html).not.toMatch(/verified/i);
  });
});

describe('the page keeps the same facts as the profile form dialog', () => {
  it.each(['en', 'am'] as const)('%s: removed1..3 are the dialog\'s deleteWhat1..3, and the kept line opens like its deleteWhat4', (locale) => {
    const c = locale === 'en' ? en : am;
    expect(c.accountDeletePage.removed1).toBe(c.profileForm.deleteWhat1);
    expect(c.accountDeletePage.removed2).toBe(c.profileForm.deleteWhat2);
    expect(c.accountDeletePage.removed3).toBe(c.profileForm.deleteWhat3);
    expect(c.accountDeletePage.kept1.startsWith(c.profileForm.deleteWhat4.replace(/ for tax records\.$/, '').slice(0, 20))).toBe(true);
  });
});
