/**
 * Ethiopian phone numbers, shared by marketplace-app and the (now deleted) partner-app
 * (docs/oct_19/implementation_plan.md P1.6). The two apps had drifted copies that
 * disagreed on whether a bare `9XXXXXXXX` was valid.
 *
 * `normalizeEthiopianPhone` is a copy of the reference implementation,
 * `packages/core-sdk/src/sms/phone.ts`, which itself matches SQL
 * `public._normalize_phone` byte for byte. All three are held together by
 * `packages/core-sdk/src/__fixtures__/msisdn.json`, which `./shared.test.ts` runs
 * against this copy. (It is a copy, not an import, because this package must stay
 * zero-dependency for the Expo apps.) Change one, change all three.
 */

/** The stored form `+251XXXXXXXXX`, or `null` when the input is not an Ethiopian number. */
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

/** A mobile number (9 or 7 after the country code), in any accepted form. */
export function isValidEthiopianMobile(raw: string | null | undefined): boolean {
  const e164 = normalizeEthiopianPhone(raw);
  return e164 !== null && /^\+251[79]/.test(e164);
}

/** Confirmation-screen form, e.g. `+251 91 234 5678`. Unrecognized input is returned as is. */
export function formatPhoneInternational(raw: string): string {
  const e164 = normalizeEthiopianPhone(raw);
  const m = e164 ? /^\+251(\d{2})(\d{3})(\d{4})$/.exec(e164) : null;
  return m ? `+251 ${m[1]} ${m[2]} ${m[3]}` : raw;
}

/** Local display form `09xx xxx xxx`; `—` for nothing, the raw value when unrecognized. */
export function formatPhoneLocal(raw: string | null | undefined): string {
  if (!raw) return '—';
  const e164 = normalizeEthiopianPhone(raw);
  if (!e164) return raw;
  const local = `0${e164.slice(4)}`;
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

/** wa.me link (international digits, no `+`), or undefined for an unrecognized number. */
export function whatsappUrl(raw: string | null | undefined): string | undefined {
  const e164 = normalizeEthiopianPhone(raw);
  return e164 ? `https://wa.me/${e164.slice(1)}` : undefined;
}
