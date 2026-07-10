/**
 * Ethiopian phone helpers. Accepts local `09xxxxxxxx` / `07xxxxxxxx` or the
 * international `+2519xxxxxxxx` / `2519xxxxxxxx` forms.
 */
export function isValidEthiopianPhone(raw: string): boolean {
  const digits = (raw ?? '').replace(/[\s-]/g, '');
  return /^(\+?251|0)(9|7)\d{8}$/.test(digits);
}

/** Normalise to E.164 (`+2519xxxxxxxx`) for Supabase phone auth. */
export function toE164(raw: string): string {
  const digits = (raw ?? '').replace(/[\s-]/g, '').replace(/^\+/, '');
  if (digits.startsWith('251')) return `+${digits}`;
  if (digits.startsWith('0')) return `+251${digits.slice(1)}`;
  if (digits.startsWith('9') || digits.startsWith('7')) return `+251${digits}`;
  return `+${digits}`;
}

/** Local display form `09xx xxx xxx`. */
export function formatPhoneLocal(raw: string | null | undefined): string {
  if (!raw) return '—';
  const digits = raw.replace(/[\s-]/g, '').replace(/^\+?251/, '0');
  if (digits.length !== 10) return raw;
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
}

/** wa.me link (international, no +). */
export function whatsappUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const intl = toE164(raw).replace('+', '');
  return intl ? `https://wa.me/${intl}` : undefined;
}
