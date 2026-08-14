export type PriceUnit = 'month' | 'sale';

/**
 * Groups an integer with thousands separators without relying on Intl
 * (safe on all Hermes builds). e.g. 45000 -> "45,000".
 */
export function groupThousands(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Groups a decimal money **string** (a Postgres `numeric` serialized as text,
 * e.g. "45000.00", or raw user-typed digits) with thousands separators WITHOUT
 * ever parsing it into a JS `number` — honoring the platform no-float money rule.
 * ETB amounts are whole, so the fractional part is dropped. e.g. "45000.00" ->
 * "45,000", "8500000" -> "8,500,000", "" -> "0".
 */
export function formatAmount(value: string): string {
  const digits = value
    .trim()
    .split('.')[0]
    .replace(/\D/g, '')
    .replace(/^0+(?=\d)/, '');
  if (!digits) return '0';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Formats an ETB price, e.g. "45,000 ETB / month" or "8,500,000 ETB". */
export function formatPrice(price: number, unit: PriceUnit = 'month'): string {
  const base = `${groupThousands(price)} ETB`;
  return unit === 'month' ? `${base} / month` : base;
}

/**
 * Abbreviates a figure to a compact, scannable form with at most one decimal and
 * no trailing zeros. e.g. 30_000_000 -> "30M", 129_500 -> "129.5K", 45_000 -> "45K".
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
 * Compact price for cards, map pins, and headers where space is tight.
 * e.g. "30M ETB" (sale) or "129.5K ETB/mo" (monthly rent).
 */
export function formatPriceCompact(price: number, unit: PriceUnit = 'month'): string {
  const base = `${abbreviateNumber(price)} ETB`;
  return unit === 'month' ? `${base}/mo` : base;
}

/**
 * Formats a floor level for display: negatives are basements, 0 is ground.
 * e.g. -2 → "B2", -1 → "B1", 0 → "G", 3 → "3".
 */
export function formatFloor(level: number): string {
  if (level < 0) return `B${Math.abs(level)}`;
  if (level === 0) return 'G';
  return String(level);
}
