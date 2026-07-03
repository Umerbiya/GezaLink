/** Ethiopian mobile number helpers. */

/** Accepts 09XXXXXXXX, 9XXXXXXXX, 2519XXXXXXXX, or +2519XXXXXXXX. */
export function isValidEthiopianPhone(input: string): boolean {
  const digits = input.replace(/[\s-]/g, '');
  return /^(?:\+?251|0)?9\d{8}$/.test(digits);
}

/** Normalizes any accepted local form to E.164 (+2519XXXXXXXX) for Supabase Auth. */
export function toE164Ethiopia(input: string): string {
  const digits = input.replace(/[\s-]/g, '');
  if (digits.startsWith('+251')) return digits;
  if (digits.startsWith('251')) return `+${digits}`;
  if (digits.startsWith('0')) return `+251${digits.slice(1)}`;
  if (digits.startsWith('9') && digits.length === 9) return `+251${digits}`;
  return digits;
}
