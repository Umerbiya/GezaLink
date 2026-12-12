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
 *   phone_number ← user.phone → meta.phone → 'pending:' || id
 *   role         ← 'user'
 *   status       ← 'active'  (the column default; a phone or identity verification is a `verifications` row, not a profile column)
 *
 * The `'pending:<uuid>'` placeholder is reproduced rather than improved. No code
 * reads it back (grepped: nothing matches `pending:%`), and `phone_number` is
 * nullable with a UNIQUE index that treats NULLs as distinct, so NULL would also
 * work. But every live profile row that lacks a phone was created *with* the
 * placeholder, and `phone_number IS NULL` is therefore currently a statement
 * about how a profile was created, not just about whether a phone is known.
 * Changing the new-signup default would quietly split that meaning in two.
 *
 * One addition over the trigger: `email`. The trigger never populated
 * `profiles.email` (it only had the auth row), while `createTenantProfile()` and
 * `completeRegistration()` in `packages/api/src/public/auth.ts` both do — and
 * the plan's §2.3 reconciliation query reads `p.email`. Writing it here makes
 * every creation path agree. Synthetic phone addresses are excluded, so
 * `profiles.email` never holds one.
 */
export function profileDefaultsFor(user: {
  id: string;
  email?: string | null;
  name?: string | null;
  phoneNumber?: string | null;
  metadata?: Record<string, unknown> | null;
}): {
  id: string;
  full_name: string;
  phone_number: string;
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
      metaStr('full_name') ??
      metaStr('name') ??
      (user.name?.trim() || null) ??
      emailLocalPart ??
      'Gezalink User',
    phone_number: (user.phoneNumber?.trim() || null) ?? metaStr('phone') ?? `pending:${user.id}`,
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
