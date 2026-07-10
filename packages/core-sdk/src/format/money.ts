/**
 * Decimal-safe ETB currency formatting (pr.web-portal §6.6).
 *
 * ETB amounts live in Postgres as `Decimal(15,2)` and must NEVER be coerced to a
 * JavaScript number for display (IEEE-754 rounds large values). Pass the Decimal's
 * string form — Prisma's `.toString()`, a decimal string, or any object with a
 * `toString()` (e.g. decimal.js). This formatter works purely on the string, so
 * no precision is ever lost.
 *
 * Formatting rules (§6.6):
 *   - thousands-separated integer part
 *   - integer amounts render with NO decimals            → "ETB 1,250,000"
 *   - non-integer amounts render with EXACTLY two         → "ETB 1,250,000.50"
 *
 * Inputs are expected to carry at most two decimal places (the DB column's
 * scale). Extra fractional digits are truncated, not rounded — round upstream if
 * you ever format an unrounded intermediate.
 */
export interface FormatEtbOptions {
  /** Prefix with the "ETB " symbol. Default true. */
  symbol?: boolean;
}

export function formatETB(
  value: string | number | { toString(): string } | null | undefined,
  options: FormatEtbOptions = {},
): string {
  const symbol = options.symbol ?? true;
  const withSymbol = (body: string) => (symbol ? `ETB ${body}` : body);

  let raw = (value === null || value === undefined ? '' : String(value)).trim();
  if (raw === '' || raw.toLowerCase() === 'nan') return withSymbol('0');

  let negative = false;
  if (raw.startsWith('-')) {
    negative = true;
    raw = raw.slice(1);
  } else if (raw.startsWith('+')) {
    raw = raw.slice(1);
  }

  const [intRaw, fracRaw = ''] = raw.split('.');
  // Strip any stray non-digits, then drop leading zeros (keeping a single 0).
  const intDigits = (intRaw.replace(/\D/g, '') || '0').replace(/^0+(?=\d)/, '');
  const grouped = intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  const frac = fracRaw.replace(/\D/g, '').slice(0, 2);
  const hasFraction = frac.replace(/0+$/, '').length > 0;

  const body = hasFraction ? `${grouped}.${frac.padEnd(2, '0')}` : grouped;

  // Suppress a "-0" result when the magnitude rounds/truncates to zero.
  const isZero = grouped === '0' && !hasFraction;
  return withSymbol(negative && !isZero ? `-${body}` : body);
}
