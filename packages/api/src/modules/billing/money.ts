/**
 * `billing` — exact money arithmetic (S4.1, spec monetization §1 "VAT-inclusive display").
 *
 * Pure: no database, no Next. Amounts are ETB with two decimals and travel as decimal STRINGS (`'1250.50'`, the way
 * Postgres `numeric(15,2)` is read with `::text`), never as a JavaScript number, so nothing is rounded by the float that
 * carries it. Inside this file an amount is a `bigint` count of cents ("minor units"), and every operation is integer
 * arithmetic.
 *
 * **VAT.** Every catalog price is VAT-INCLUSIVE (what the buyer pays), so VAT is extracted from the gross, not added to it:
 *
 *     vat      = round_half_up(gross × rate / (1 + rate))
 *     subtotal = gross − vat
 *
 * with `rate` a fraction (`0.15`). It is computed ONCE on the order total, never per line, so the lines of an order always
 * sum to its total and splitting an order into more lines cannot change what is charged or the VAT shown (an invoice must
 * add up). `vat + subtotal = total` holds exactly, by construction.
 */

import { DomainError } from '../../core/errors';

/** Cents. */
export type Minor = bigint;

// No bigint literals (`0n`): the portal type-checks this file at `target: ES2017`, which rejects them, while `BigInt()` is fine.
const ZERO = BigInt(0);
const TWO = BigInt(2);
const HUNDRED = BigInt(100);

/** The largest price an editor may set: 99,999,999.99 ETB. The column holds far more; this is the typo guard. */
export const MAX_PRICE_MINOR: Minor = BigInt('9999999999');

const AMOUNT_RE = /^(\d{1,13})(?:\.(\d{1,2}))?$/;

/** `'1250.5'` → `125050n`. Throws `invalid_amount` for anything that is not a plain non-negative decimal with at most two places. */
export function toMinor(amount: string): Minor {
  if (typeof amount !== 'string') throw new DomainError('invalid_amount');
  const m = AMOUNT_RE.exec(amount.trim());
  if (!m) throw new DomainError('invalid_amount');
  return BigInt(m[1]!) * HUNDRED + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}

/** `125050n` → `'1250.50'`. Always two decimals, the way the database prints `numeric(15,2)`. */
export function fromMinor(minor: Minor): string {
  const negative = minor < ZERO;
  const abs = negative ? -minor : minor;
  const whole = abs / HUNDRED;
  const cents = (abs % HUNDRED).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${cents}`;
}

/** Scale of a rate: `0.15` is `1500` (the column is `numeric(5,4)`). */
export const RATE_SCALE = BigInt(10000);

/**
 * A VAT rate as a fraction (`'0.1500'`, `0.15`) → scaled integer (`1500n`). Throws `invalid_vat_rate` outside 0..1.
 * A number is accepted because `getSystemSettings()` hands one over; it is rounded to the column's four places.
 */
export function toRateScaled(rate: string | number): bigint {
  const n = typeof rate === 'number' ? rate : Number(rate);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw new DomainError('invalid_vat_rate');
  return BigInt(Math.round(n * Number(RATE_SCALE)));
}

/** `1500n` → `'0.1500'`. */
export function fromRateScaled(scaled: bigint): string {
  return `${scaled / RATE_SCALE}.${(scaled % RATE_SCALE).toString().padStart(4, '0')}`;
}

/** The VAT contained in `gross` at `rateScaled`: `gross × r / (1 + r)`, rounded half up to the cent. */
export function vatIncluded(gross: Minor, rateScaled: bigint): Minor {
  if (gross < ZERO || rateScaled < ZERO) throw new DomainError('invalid_amount');
  const divisor = RATE_SCALE + rateScaled;
  // round half up of gross × rate / divisor, in integers: floor((2 · gross · rate + d) / 2d)
  return (TWO * gross * rateScaled + divisor) / (TWO * divisor);
}

export interface PricedLine {
  /** Gross unit price, cents. */
  unit: Minor;
  quantity: number;
}

export interface Totals {
  subtotal: Minor;
  vat: Minor;
  total: Minor;
}

/** The order-level totals of priced lines. `quantity` must be a positive whole number. */
export function totalsOf(lines: readonly PricedLine[], rateScaled: bigint): Totals {
  let total = ZERO;
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) throw new DomainError('invalid_quantity');
    total += line.unit * BigInt(line.quantity);
  }
  const vat = vatIncluded(total, rateScaled);
  return { subtotal: total - vat, vat, total };
}
