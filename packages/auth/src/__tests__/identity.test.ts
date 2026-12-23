import { describe, expect, it } from 'vitest';

import {
  containsPhoneNumber, isPhoneNumberName, isPlaceholderName, isSyntheticPhoneEmail, phoneTempEmail, profileDefaultsFor,
} from '../identity';

/**
 * These two functions are the places where a mismatch is silent and expensive, so
 * they get a test each for reasons worth stating.
 *
 * `phoneTempEmail` must agree between the ONE-TIME IMPORT and the LIVE SIGNUP
 * PATH. `ba_user.email` is NOT NULL + UNIQUE while Supabase allowed NULL, and two
 * of the 23 live users are phone-only. If the import synthesises one address and
 * `phoneNumber.signUpOnVerification` synthesises another, that user's next phone
 * login hits the unique index on `phoneNumber`, fails, and they can never sign in
 * again.
 *
 * `profileDefaultsFor` is `handle_new_user()` transcribed into TypeScript. That
 * trigger is DROPPED (it cannot exist on a view) but the function is kept in the
 * database for parity, so the live SQL is the specification and the coalesce
 * chains have to match it exactly:
 *
 *   full_name    ← meta.full_name → meta.name → local-part of email → 'Gezalink User'
 *   phone_number ← user.phone → meta.phone → NULL
 *   role         ← 'user'
 *   status       ← 'active'
 */

describe('phoneTempEmail', () => {
  it('normalises every Ethiopian spelling to ONE address', () => {
    const expected = '251911223344@phone.gezalink.invalid';
    for (const input of ['+251911223344', '251911223344', '0911223344', '+251 911 22 33 44', '251-911-223-344']) {
      expect(phoneTempEmail(input), input).toBe(expected);
    }
  });

  it('uses a TLD that can never route real mail', () => {
    // RFC 2606 reserves `.invalid`. A synthetic address must not be able to
    // receive a password-reset email by accident.
    expect(phoneTempEmail('+251911223344').endsWith('.invalid')).toBe(true);
  });

  it('round-trips through isSyntheticPhoneEmail', () => {
    expect(isSyntheticPhoneEmail(phoneTempEmail('0911223344'))).toBe(true);
    expect(isSyntheticPhoneEmail('PHONE@PHONE.GEZALINK.INVALID'.toLowerCase())).toBe(true);
    expect(isSyntheticPhoneEmail('real.person@gmail.com')).toBe(false);
    expect(isSyntheticPhoneEmail(null)).toBe(false);
    expect(isSyntheticPhoneEmail(undefined)).toBe(false);
  });
});

describe('profileDefaultsFor — handle_new_user() parity', () => {
  const id = '11111111-2222-4333-8444-555555555555';

  it('prefers metadata full_name, then name, then the email local part', () => {
    expect(
      profileDefaultsFor({ id, email: 'a@b.com', metadata: { full_name: 'Full Name', name: 'Other' } }).full_name,
    ).toBe('Full Name');
    expect(profileDefaultsFor({ id, email: 'a@b.com', metadata: { name: 'Just Name' } }).full_name).toBe('Just Name');
    expect(profileDefaultsFor({ id, email: 'abebe.kebede@example.com' }).full_name).toBe('abebe.kebede');
  });

  it("falls back to 'Gezalink User', exactly as the SQL does", () => {
    expect(profileDefaultsFor({ id, email: null }).full_name).toBe('Gezalink User');
    // Empty-string metadata is `nullif(...,'')` in the SQL, i.e. treated as absent.
    expect(profileDefaultsFor({ id, email: null, metadata: { full_name: '  ' } }).full_name).toBe('Gezalink User');
  });

  it('never derives a name from a synthetic phone address', () => {
    // Otherwise a phone-only user would be called "251911223344".
    const email = phoneTempEmail('+251911223344');
    expect(profileDefaultsFor({ id, email }).full_name).toBe('Gezalink User');
  });

  it('stores no phone for an email-only sign-up', () => {
    expect(profileDefaultsFor({ id, email: 'a@b.com' }).phone_number).toBeNull();
  });

  it("reads metadata 'phone' — the key become_owner() uses, not 'phone_number'", () => {
    expect(profileDefaultsFor({ id, email: null, metadata: { phone: '+251911223344' } }).phone_number).toBe(
      '+251911223344',
    );
    // 'phone_number' is emitted by the auth.users view for compatibility but is
    // NOT the key the SQL reads, so it must not win here either.
    expect(profileDefaultsFor({ id, email: null, metadata: { phone_number: '+251900000000' } }).phone_number).toBeNull();
  });

  it('prefers a real phone column over metadata', () => {
    expect(
      profileDefaultsFor({ id, email: null, phoneNumber: '+251911111111', metadata: { phone: '+251922222222' } })
        .phone_number,
    ).toBe('+251911111111');
  });

  it('keeps a synthetic address out of profiles.email', () => {
    expect(profileDefaultsFor({ id, email: phoneTempEmail('0911223344') }).email).toBeNull();
    expect(profileDefaultsFor({ id, email: 'Real.Person@Example.COM' }).email).toBe('real.person@example.com');
  });

  it('always creates a tenant with unverified identity', () => {
    const defaults = profileDefaultsFor({ id, email: 'a@b.com' });
    expect(defaults.role).toBe('user');
    expect(defaults.status).toBe('active');
    expect(defaults.id).toBe(id);
  });
});

describe('display names are public: never a phone number', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const phones = ['+251911223344', '251911223344', '0911223344', '+251 911 22 33 44', '(091) 122-3344'];

  it('recognises every spelling, and leaves real names alone', () => {
    for (const p of phones) expect(isPhoneNumberName(p), p).toBe(true);
    for (const n of ['Abebe Kebede', 'ሀና በቀለ', 'Unit 4', '2024', 'Abebe 2', 'abebe1990']) expect(isPhoneNumberName(n), n).toBe(false);
    expect(containsPhoneNumber('Call Abebe 0911 22 33 44')).toBe(true);
    expect(containsPhoneNumber('Studio 54')).toBe(false);
  });

  it('never takes a phone number as the profile name, whichever field carries it', () => {
    for (const p of phones) {
      for (const user of [{ name: p }, { metadata: { full_name: p } }, { email: `${p.replace(/\D/g, '')}@example.com` }]) {
        expect(profileDefaultsFor({ id, phoneNumber: '+251911223344', ...user }).full_name, p).toBe('Gezalink User');
      }
    }
  });

  it('lets a typed name replace only a made-up one', () => {
    for (const made of ['Gezalink User', 'GezaLink user', '+251911223344', 'abebe.k']) {
      expect(isPlaceholderName(made, 'abebe.k@example.com'), made).toBe(true);
    }
    expect(isPlaceholderName('Abebe Kebede', 'abebe.k@example.com')).toBe(false);
  });
});
