/**
 * The two pieces of identity logic that must agree between the one-time import
 * script and the live signup path. Kept in one module because a mismatch here is
 * silent and only shows up as a duplicate account or a locked-out user.
 */

/**
 * Synthetic email for a phone-only account.
 *
 * Supabase allowed `auth.users.email` to be NULL — two of the 23 live users are
 * phone-only (`infra/postgres/extracted/auth-inventory.txt`: `email_set|21`,
 * `phone_set|2`). Better Auth's `ba_user.email` is NOT NULL and UNIQUE, so both
 * the import and `phoneNumber.signUpOnVerification` need an address, and they
 * need **the same** one: if the import invents `+251911…@x` and a later signup
 * invents `251911…@y`, the signup hits the unique index on `phoneNumber`,
 * fails, and that user can never log in again.
 *
 * `.invalid` is the RFC 2606 reserved TLD — it can never be routed, so a
 * synthetic address cannot accidentally receive real mail, and
 * `isSyntheticPhoneEmail()` can recognise one to keep it out of the UI.
 */
export function phoneTempEmail(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const msisdn = digits.startsWith('251')
    ? digits
    : digits.startsWith('0')
      ? `251${digits.slice(1)}`
      : `251${digits}`;
  return `${msisdn}@phone.gezalink.invalid`;
}

export const SYNTHETIC_EMAIL_DOMAIN = '@phone.gezalink.invalid';

/**
 * True for an address `phoneTempEmail()` produced. Anything user-facing that
 * renders an email — the admin user detail page, the account form — must hide
 * these rather than show a phone number dressed up as an email address.
 */
export const isSyntheticPhoneEmail = (email: string | null | undefined): boolean =>
  Boolean(email?.toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN));

/**
 * `handle_new_user()`, in TypeScript.
 *
 * Phase 1 dropped the `on_auth_user_created` trigger (it cannot exist on a
 * view), and the plan's §2.4 moves profile creation into the signup transaction.
 * The function itself is *kept* in the database, orphaned, so the 114-function
 * parity count holds — which means the live SQL is the specification for this
 * code, and the coalesce chains below are transcribed from it rather than
 * re-derived:
 *
 *   full_name    ← meta.full_name → meta.name → local-part of email → 'Gezalink User'
 *   phone_number ← user.phone → meta.phone → NULL
 *   role         ← 'user'
 *   status       ← 'active'  (the column default; a phone or identity verification is a `verifications` row, not a profile column)
 *
 * No phone is stored as NULL, not as the trigger's `'pending:<uuid>'`: registration by email alone is complete, and the placeholder was
 * shown to those members as their phone number. `phone_number` is nullable and its UNIQUE index treats NULLs as distinct.
 *
 * One addition over the trigger: `email`. The trigger never populated
 * `profiles.email` (it only had the auth row), while `createTenantProfile()` and
 * `completeRegistration()` in `packages/api/src/public/auth.ts` both do — and
 * the plan's §2.3 reconciliation query reads `p.email`. Writing it here makes
 * every creation path agree. Synthetic phone addresses are excluded, so
 * `profiles.email` never holds one.
 */
/** The display name of someone who has given none. Never derived from a phone number. */
export const NEUTRAL_DISPLAY_NAME = 'Gezalink User';

/** The whole value is a phone number (digits and phone punctuation only). Migration `20261231120000_v2_phone_names` mirrors this. */
export function isPhoneNumberName(value: string): boolean {
  const v = value.trim();
  return /^\+?[0-9 ().-]+$/.test(v) && v.replace(/[^0-9]/g, '').length >= 7;
}

/** A name a person may not type: a phone number, or text with one inside it (names are public). */
export function containsPhoneNumber(value: string): boolean {
  return isPhoneNumberName(value) || /[0-9](?:[ ().-]{0,2}[0-9]){8,}/.test(value);
}

/** `raw` as a display name, or `null` when it is empty, a phone number or the neutral placeholder. */
export function usableDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (!v || isPhoneNumberName(v) || v.toLowerCase() === NEUTRAL_DISPLAY_NAME.toLowerCase()) return null;
  return v;
}

/** A profile name the system made up, which a name the person typed may replace. Anything else is theirs and is kept. */
export function isPlaceholderName(fullName: string, email?: string | null): boolean {
  return usableDisplayName(fullName) === null || (!!email && fullName.trim().toLowerCase() === email.split('@')[0]?.toLowerCase());
}

export function profileDefaultsFor(user: {
  id: string;
  email?: string | null;
  name?: string | null;
  phoneNumber?: string | null;
  metadata?: Record<string, unknown> | null;
}): {
  id: string;
  full_name: string;
  phone_number: string | null;
  email: string | null;
  role: 'user';
  status: 'active';
} {
  const meta = user.metadata ?? {};
  const metaStr = (key: string): string | null => {
    const value = meta[key];
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  };

  const email = user.email?.trim().toLowerCase() || null;
  const emailLocalPart = email && !isSyntheticPhoneEmail(email) ? email.split('@')[0] || null : null;

  return {
    id: user.id,
    full_name:
      usableDisplayName(metaStr('full_name')) ??
      usableDisplayName(metaStr('name')) ??
      usableDisplayName(user.name) ??
      usableDisplayName(emailLocalPart) ??
      NEUTRAL_DISPLAY_NAME,
    phone_number: (user.phoneNumber?.trim() || null) ?? metaStr('phone'),
    email: email && !isSyntheticPhoneEmail(email) ? email : null,
    role: 'user',
    status: 'active',
  };
}

/** Addresses an admin just invited: the invite email is their welcome, so no second one is sent. In-process, short-lived. */
const invited = new Map<string, number>();
export function suppressWelcomeFor(email: string): void {
  invited.set(email.toLowerCase(), Date.now() + 60_000);
}
export function consumeWelcomeSuppression(email: string): boolean {
  const k = email.toLowerCase();
  const until = invited.get(k);
  invited.delete(k);
  return !!until && until > Date.now();
}
