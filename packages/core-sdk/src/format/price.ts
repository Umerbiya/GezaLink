/**
 * Public-marketplace ETB price formatting — the shared spec for the tenant-facing
 * surfaces (web `(public)/*`, mobile `marketplace-app`). Mirrors mobile
 * `marketplace-app/src/lib/format.ts` so both clients render prices identically.
 *
 * This is DISTINCT from `formatETB` (./money) which is the admin/finance format
 * (`ETB 1,250,000`, symbol-first, keeps two decimals). The public marketplace
 * uses the mobile ordering instead: the amount comes first, "ETB" trails, and rentals
 * carry a "/ month" suffix — e.g. `45,000 ETB / month` or `8,500,000 ETB`.
 *
 * `formatEtb` is no-float (safe for Prisma Decimal strings); `formatEtbCompact`
 * abbreviates for tight surfaces (cards, map pins) and is display-only.
 */

export type PriceUnit = 'month' | 'sale';

/** Resolve a listing `purpose` to its price unit (rent → monthly, else sale). */
export function priceUnitForPurpose(purpose: string | null | undefined): PriceUnit {
  return purpose === 'rent' ? 'month' : 'sale';
}

/**
 * Group the integer part of a money value with thousands separators WITHOUT ever
 * parsing it into a JS `number` (honours the no-float money rule — large ETB
 * amounts must not be coerced through IEEE-754). Accepts a decimal string
 * (`Decimal.toString()`) or a number. ETB amounts are whole, so any fractional
 * part is dropped. e.g. "45000.00" → "45,000", 8500000 → "8,500,000", "" → "0".
 */
export function groupThousands(value: string | number): string {
  let raw = (value === null || value === undefined ? '' : String(value)).trim();
  if (raw === '' || raw.toLowerCase() === 'nan') return '0';

  let negative = false;
  if (raw.startsWith('-')) {
    negative = true;
    raw = raw.slice(1);
  } else if (raw.startsWith('+')) {
    raw = raw.slice(1);
  }

  const intDigits = (raw.split('.')[0].replace(/\D/g, '') || '0').replace(/^0+(?=\d)/, '');
  const grouped = intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return negative && grouped !== '0' ? `-${grouped}` : grouped;
}

/**
 * ETB price for prominent display (detail, contact rail, owner listings), e.g.
 * `55,000 ETB / month` for a rental or `8,500,000 ETB` for a sale. No float.
 */
export function formatEtb(value: string | number, unit: PriceUnit = 'sale'): string {
  const base = `${groupThousands(value)} ETB`;
  return unit === 'month' ? `${base} / month` : base;
}

/**
 * Abbreviate a figure to a compact, scannable form with at most one decimal and
 * no trailing zeros. e.g. 30_000_000 → "30M", 129_500 → "129.5K", 45_000 → "45K".
 * Values below 1,000 fall back to grouped thousands ("850").
 */
export function abbreviateNumber(value: number): string {
  const trim = (n: number) => Number(n.toFixed(1)).toString();
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${trim(value / 1_000_000)}M`;
  if (abs >= 1_000) return `${trim(value / 1_000)}K`;
  return groupThousands(value);
}

/**
 * Compact ETB for cards, map pins, and headers where space is tight, e.g.
 * `30M ETB` (sale) or `129.5K ETB/mo` (monthly rent). This one DOES float
 * (abbreviation is inherently lossy) — use it for display only, never for a
 * value destined for a write (keep those as decimal strings).
 */
export function formatEtbCompact(value: string | number, unit: PriceUnit = 'sale'): string {
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  const base = `${abbreviateNumber(Number.isFinite(n) ? n : 0)} ETB`;
  return unit === 'month' ? `${base}/mo` : base;
}
