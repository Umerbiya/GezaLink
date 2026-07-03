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

/** Formats an ETB price, e.g. "45,000 ETB / month" or "8,500,000 ETB". */
export function formatPrice(price: number, unit: PriceUnit = 'month'): string {
  const base = `${groupThousands(price)} ETB`;
  return unit === 'month' ? `${base} / month` : base;
}
