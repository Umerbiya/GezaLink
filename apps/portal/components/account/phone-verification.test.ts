/** dec-23 2.1: the phone section of /account/profile. A missing message key throws, so this also pins the keys in both catalogs. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('@Gezalink/auth/client', () => ({ authClient: {} }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PhoneVerification, phoneErrorKey } from '@/components/account/phone-verification';

const render = (locale: 'en' | 'am', props: { phone: string; verified: boolean }) =>
  renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa', onError: (e: Error) => { throw e; } } as never,
      createElement(PhoneVerification, props),
    ),
  );

describe.each(['en', 'am'] as const)('the phone section in %s', (locale) => {
  const words = (locale === 'en' ? en : am).phoneVerify;

  it('shows a verified number as verified, with no form until the member asks to change it', () => {
    const html = render(locale, { phone: '+251911000000', verified: true });
    expect(html).toContain('+251911000000');
    expect(html).toContain(words.verified);
    expect(html).toContain(words.change);
    expect(html).not.toContain(words.send);
  });

  it('offers to send a code when nothing is verified', () => {
    const html = render(locale, { phone: '', verified: false });
    expect(html).toContain('id="phone"');
    expect(html).toContain(words.send);
    expect(html).not.toContain(words.verified);
  });
});

describe('phoneErrorKey', () => {
  it.each([
    [{ code: 'PHONE_NUMBER_EXIST' }, 'inUse'],
    [{ code: 'INVALID_OTP' }, 'wrongCode'],
    [{ code: 'OTP_EXPIRED' }, 'wrongCode'],
    [{ code: 'OTP_NOT_FOUND' }, 'wrongCode'],
    [{ code: 'TOO_MANY_ATTEMPTS' }, 'rateLimited'],
    [{ status: 429 }, 'rateLimited'],
    [{ code: 'rate_limited' }, 'rateLimited'],
    [{ code: 'invalid_password' }, 'wrongPassword'],
    [{ code: 'invalid_code' }, 'wrongProofCode'],
    [{ code: 'no_proof_channel' }, 'noChannel'],
    [{ message: 'For your security, sign in again before changing your phone number.' }, 'reauth'],
    [{}, 'failed'],
    [null, 'failed'],
  ] as const)('%o → %s, a key in both catalogs', (error, key) => {
    expect(phoneErrorKey(error)).toBe(key);
    expect(en.phoneVerify).toHaveProperty(key);
    expect(am.phoneVerify).toHaveProperty(key);
  });
});
