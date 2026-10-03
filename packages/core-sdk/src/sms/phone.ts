/**
 * Normalize any accepted Ethiopian phone form to a bare international MSISDN
 * ("2519XXXXXXXX") — digits only, with no leading '+', spaces, or dashes. This is
 * the exact shape SMS Ethiopia's `msisdn` field requires.
 *
 *   +251 911-639-555  ->  251911639555
 *   251911639555      ->  251911639555
 *   0911639555        ->  251911639555
 *   911639555         ->  251911639555
 *
 * Ported from `supabase/functions/send-sms-hook/phone.ts` (migration plan §6.1)
 * — `packages/api/src/sms.ts`'s `toMsisdn` duplicated this inline; this is now
 * the one implementation both share.
 */
export function normalizeMsisdn(raw: string): string {
  const digits = raw.replace(/\D/g, ''); // strips '+', spaces, dashes, any non-digit
  if (digits.startsWith('251')) return digits; // already international
  if (digits.startsWith('0')) return `251${digits.slice(1)}`; // local 09XX… -> 2519XX…
  return `251${digits}`; // bare 9XXXXXXXX (or other) -> prefix country code
}

/**
 * Normalize an Ethiopian phone number to the STORED form `+251XXXXXXXXX`, or
 * `null` when the input is not one. This — not {@link normalizeMsisdn}, which is
 * the SMS gateway's wire form — is the shape of `customer_contacts.value`
 * (`ck_phone_normalized`) and `profiles.phone_number`.
 *
 * It is the reference implementation of SQL `public._normalize_phone(text)`
 * (workflow rewrite, Phase 1.7): the two must agree byte for byte, which
 * `__fixtures__/msisdn.json` asserts from both sides (this package's vitest and
 * `packages/api`'s `sql-core.db.test.ts`). Change one, change both, and add the
 * case to the fixture.
 *
 * Same accepted shapes as `packages/api/src/public/auth-core.ts#normalizePhone`,
 * restricted to Ethiopia: wherever this returns a value, `normalizePhone` returns
 * the same value. It strips only ASCII whitespace and `( ) . -` — not `\s`, whose
 * Unicode set differs between JavaScript and Postgres regexes.
 */
export function normalizeEthiopianPhone(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let v = raw.replace(/[ \t\n\r\f\v().-]/g, '');
  if (v === '') return null;

  let out: string;
  if (v.startsWith('+')) {
    out = v;
  } else {
    if (v.startsWith('00')) v = v.slice(2); // international 00 prefix
    if (v.startsWith('251')) out = `+${v}`;
    else if (v.startsWith('0')) out = `+251${v.slice(1)}`; // 09… / 07… / 011… local
    else if (/^[79][0-9]{8}$/.test(v)) out = `+251${v}`; // bare 9/7 + 8 digits
    else return null;
  }
  return /^\+251[0-9]{9}$/.test(out) ? out : null;
}
