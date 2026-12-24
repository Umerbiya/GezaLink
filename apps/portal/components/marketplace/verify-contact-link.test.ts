/** dec-23 2.2: whoever is told to verify a phone or email is sent to the profile page, not to the app. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children }: { href: string; children: unknown }) => createElement('a', { href }, children as never),
}));

import { VerifyContactLink } from '@/components/marketplace/verify-contact-link';

describe.each(['en', 'am'] as const)('the verify link in %s', (locale) => {
  it('goes to the phone section of the profile page', () => {
    const html = renderToStaticMarkup(
      createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa', onError: (e: Error) => { throw e; } } as never, createElement(VerifyContactLink)),
    );
    expect(html).toContain('href="/account/profile#phone"');
  });
});

it.each([
  'components/marketplace/message-lister.tsx',
  'components/marketplace/listing-contact.tsx',
  'components/listing-wizard/wizard.tsx',
])('%s no longer sends the member to the app', (file) => {
  const source = readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
  expect(source).toContain('<VerifyContactLink />');
  expect(source).not.toContain('OwnerAppCta');
});
