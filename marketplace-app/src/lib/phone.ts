/** Ethiopian mobile number helpers. */

// Ethiopian mobile lines start with 9 (Ethio Telecom) or 7 (Safaricom Ethiopia),
// followed by 8 more digits, optionally prefixed by a 0 or the +251 country code.
const ETHIOPIAN_MOBILE = /^(?:\+?251|0)?[79]\d{8}$/;

/** Accepts 09XXXXXXXX / 07XXXXXXXX, 9XXXXXXXX, 2519XXXXXXXX, or +2519XXXXXXXX. */
export function isValidEthiopianPhone(input: string): boolean {
  const digits = input.replace(/[\s-]/g, '');
  return ETHIOPIAN_MOBILE.test(digits);
}

/** Normalizes any accepted local form to E.164 (+2519XXXXXXXX) for Better Auth's `phoneNumber` plugin. */
export function toE164Ethiopia(input: string): string {
  const digits = input.replace(/[\s-]/g, '');
  if (digits.startsWith('+251')) return digits;
  if (digits.startsWith('251')) return `+${digits}`;
  if (digits.startsWith('0')) return `+251${digits.slice(1)}`;
  if (/^[79]\d{8}$/.test(digits)) return `+251${digits}`;
  return digits;
}

/** Human-readable form for confirmation UI, e.g. `+251 91 234 5678`. */
export function formatEthiopianPhone(input: string): string {
  const e164 = toE164Ethiopia(input);
  const m = /^\+251(\d)(\d{2})(\d{3})(\d{3})$/.exec(e164);
  return m ? `+251 ${m[1]}${m[2]} ${m[3]} ${m[4]}` : e164;
}
