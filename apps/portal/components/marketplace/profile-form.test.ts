/**
 * R2.5 (AUD-006): the member profile form no longer edits the email. The saved address is shown read-only, a separate "new email" control
 * asks Better Auth to send a link to the NEW address, and the failure codes of that call map to copy that exists in en and am. A missing
 * message key throws (`onError`), so this is also the test that the form's keys exist in both catalogs.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('@Gezalink/auth/client', () => ({ authClient: { changeEmail: vi.fn(), signOut: vi.fn() } }));
vi.mock('@Gezalink/api/public/member-account', () => ({ updateMemberProfile: vi.fn() }));
vi.mock('@Gezalink/api/modules/identity/actions', () => ({ deleteMyAccountAction: vi.fn() }));
vi.mock('@/components/security/PasswordReentryDialog', () => ({ PasswordReentryDialog: () => null }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/stores/auth', () => ({ useAuthStore: { getState: () => ({ setUser: vi.fn() }) } }));

import { ProfileForm, emailChangeErrorKey } from '@/components/marketplace/profile-form';

const render = (locale: 'en' | 'am', props: { email?: string }) =>
  renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa', onError: (e: Error) => { throw e; } } as never,
      createElement(ProfileForm, { id: 'me', fullName: 'Abebe', phone: '+251911000000', ...props }),
    ),
  );

const inputs = (html: string) => [...html.matchAll(/<input[^>]*>/g)].map((m) => m[0]);

describe.each(['en', 'am'] as const)('the profile form in %s', (locale) => {
  it('shows the saved email read-only, so the Save button cannot carry an email', () => {
    const shown = inputs(render(locale, { email: 'abebe@example.com' })).find((i) => i.includes('value="abebe@example.com"'));
    expect(shown).toBeDefined();
    expect(shown).toContain('disabled=""');
    expect(shown).toContain('readOnly=""');
  });

  it('keeps the new-email control apart, empty and editable, with its own button', () => {
    const html = render(locale, { email: 'abebe@example.com' });
    const fresh = inputs(html).find((i) => i.includes('id="new-email"'));
    expect(fresh).toBeDefined();
    expect(fresh).not.toMatch(/\sdisabled=""/); // not the Tailwind `disabled:` classes
    expect(fresh).toContain('value=""');
    expect(html).toContain((locale === 'en' ? en : am).profileForm.emailChangeButton);
  });

  it('copes with a phone-only account that has no email yet (placeholder, not a synthetic address)', () => {
    const shown = inputs(render(locale, { email: '' })).find((i) => i.includes('disabled=""') && i.includes('type="email"'));
    expect(shown).toContain(`placeholder="${(locale === 'en' ? en : am).profileForm.emailNone}"`);
  });
});

describe('emailChangeErrorKey', () => {
  it.each([
    ['email_in_use', 'emailInUse'],
    ['invalid_email', 'emailInvalid'],
    ['Email is the same', 'emailSame'],
    ['anything else', 'emailChangeError'],
    [undefined, 'emailChangeError'],
  ] as const)('%s → %s, a key that exists in both catalogs', (message, key) => {
    expect(emailChangeErrorKey(message)).toBe(key);
    expect(en.profileForm).toHaveProperty(key);
    expect(am.profileForm).toHaveProperty(key);
  });
});
