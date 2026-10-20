/**
 * Shared by both Expo apps (docs/oct_19/implementation_plan.md P1.6); was partner-app/src/lib/money.ts.
 *
 * ETB money without floats (audit B1).
 *
 * Two representations, and only two:
 *   • on the wire — a decimal STRING. PostgREST coerces it to `numeric`, and
 *     `(p_payload->>'k')::numeric` reads it identically to a JSON number. This is
 *     what the offer path has always done (`services/offers.ts` — "no-float rule");
 *     the deal and listing paths went through `Number()` and did not.
 *   • in arithmetic — an integer number of CENTS.
 *
 * Nothing here calls `parseFloat` or multiplies a decimal by a power of ten. The
 * conversion is done on the digits, so a `Decimal(15,2)` value round-trips exactly.
 * `number` is exact for integers up to 2^53 — about 90 trillion ETB once expressed
 * in cents — so cents arithmetic is lossless for any figure this app can hold.
 * `parseMoneyCents` returns `null` rather than a wrong answer if that were ever
 * exceeded.
 */

/** Fraction digits of the server-side `Decimal(15,2)` money columns. */
const CENT_DIGITS = 2;

/** Unsigned decimal with at most CENT_DIGITS fraction digits. */
const MONEY_RE = /^\d+(\.\d{0,2})?$/;

/**
 * `onChangeText` normalizer for a money field: keep digits and at most one
 * decimal point, and never more than two fraction digits. Replaces the ad-hoc
 * `v.replace(/[^0-9.]/g, '')` that let "1.2.3" and "10.999" reach the server.
 */
export function sanitizeMoneyInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const dot = cleaned.indexOf('.');
  if (dot === -1) return cleaned;
  const whole = cleaned.slice(0, dot);
  const frac = cleaned.slice(dot + 1).replace(/\./g, '').slice(0, CENT_DIGITS);
  return `${whole}.${frac}`;
}

/**
 * Decimal string (or a number already parsed out of JSON) → integer cents.
 * `null` for blank, malformed, or anything beyond exact integer range.
 */
export function parseMoneyCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const raw =
    typeof value === 'number'
      ? Number.isFinite(value)
        ? value.toFixed(CENT_DIGITS)
        : ''
      : value.trim();
  if (!raw) return null;

  const negative = raw.startsWith('-');
  const body = negative ? raw.slice(1) : raw;
  if (!MONEY_RE.test(body)) return null;

  const [whole, frac = ''] = body.split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(CENT_DIGITS, '0'));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

/**
 * Integer cents → grouped display string, e.g. 125000050 → "1,250,000.50".
 * Whole-birr amounts render without a fraction, so every existing screen looks
 * unchanged — the difference is that cents are no longer rounded away.
 */
export function formatCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = String(Math.trunc(abs / 100));
  const frac = abs % 100;

  let grouped = '';
  for (let i = 0; i < whole.length; i++) {
    if (i > 0 && (whole.length - i) % 3 === 0) grouped += ',';
    grouped += whole[i];
  }
  if (frac > 0) grouped += `.${String(frac).padStart(CENT_DIGITS, '0')}`;
  return negative ? `-${grouped}` : grouped;
}

/** Integer cents → canonical decimal string, e.g. 125000050 → "1250000.50". */
export function centsToDecimal(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const decimal = `${Math.trunc(abs / 100)}.${String(abs % 100).padStart(CENT_DIGITS, '0')}`;
  return negative ? `-${decimal}` : decimal;
}

/**
 * The wire form: a canonical decimal string PostgREST coerces to `numeric`, or
 * `null` when the field is blank or malformed (the server then answers with its
 * normal `invalid_input` rather than a raw cast error).
 */
export function toMoneyPayload(value: string | null | undefined): string | null {
  const cents = parseMoneyCents(value ?? '');
  return cents === null ? null : centsToDecimal(cents);
}

/** Form-validity gate, replacing `Number(x) > 0`. */
export function isPositiveMoney(value: string | null | undefined): boolean {
  const cents = parseMoneyCents(value ?? '');
  return cents !== null && cents > 0;
}
