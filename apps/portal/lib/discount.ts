/**
 * Owner-set, time-limited price drop (G9) — the web mirror of mobile
 * `services/listings.ts:60-67`. A deal is a pure function of
 * (deal_price, deal_expires_at) vs now; no cron flips it, so read-time evaluation
 * is the source of truth on both clients. Amounts stay decimal strings.
 */
export interface DealLike {
  price: string;
  dealPrice: string | null;
  dealExpiresAt: string | null;
}

export function isDiscountActive(deal: DealLike, now: number = Date.now()): boolean {
  return (
    deal.dealPrice != null &&
    deal.dealExpiresAt != null &&
    new Date(deal.dealExpiresAt).getTime() > now
  );
}

/** Whole-percent off the asking price for an active deal; `null` if there is none. */
export function discountPercent(deal: DealLike, now: number = Date.now()): number | null {
  const price = Number(deal.price);
  if (!isDiscountActive(deal, now) || deal.dealPrice == null || price <= 0) return null;
  return Math.round((1 - Number(deal.dealPrice) / price) * 100);
}

const ENDING_SOON_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Snake-cased card/search projection a discount section can be built from. */
export interface DiscountItem {
  price: string;
  deal_price?: string | null;
  deal_expires_at?: string | null;
}

function toDeal(i: DiscountItem): DealLike {
  return { price: i.price, dealPrice: i.deal_price ?? null, dealExpiresAt: i.deal_expires_at ?? null };
}

/**
 * Split active discounts into the two mobile `/discounts` sections — "Ending soon"
 * (expiring within 24h, soonest first) and "Price drops" (>24h left, biggest cut
 * first). Web mirror of mobile `services/listings.ts:70-104`. Expired/absent deals
 * are dropped; the caller has already excluded demoted listings server-side.
 */
export function splitDiscountSections<T extends DiscountItem>(
  items: T[],
  now: number = Date.now(),
): { endingSoon: T[]; priceDrops: T[] } {
  const active = items.filter((i) => isDiscountActive(toDeal(i), now));
  const expiry = (i: DiscountItem) => new Date(i.deal_expires_at as string).getTime();

  const endingSoon = active
    .filter((i) => expiry(i) - now <= ENDING_SOON_WINDOW_MS)
    .sort((a, b) => expiry(a) - expiry(b));

  const priceDrops = active
    .filter((i) => expiry(i) - now > ENDING_SOON_WINDOW_MS)
    .sort((a, b) => (discountPercent(toDeal(b), now) ?? 0) - (discountPercent(toDeal(a), now) ?? 0));

  return { endingSoon, priceDrops };
}

export type DealSort = 'ending' | 'discount' | 'price';

/**
 * Re-order one `/discounts` section on the visitor's say-so: soonest expiry, biggest cut, or
 * lowest deal price. Pure and non-mutating; items without an active deal sort last.
 */
export function sortDeals<T extends DiscountItem>(items: T[], sort: DealSort, now: number = Date.now()): T[] {
  const expiry = (i: DiscountItem) => (i.deal_expires_at ? new Date(i.deal_expires_at).getTime() : Infinity);
  const pct = (i: DiscountItem) => discountPercent(toDeal(i), now) ?? -1;
  const dealPrice = (i: DiscountItem) => (i.deal_price != null ? Number(i.deal_price) : Infinity);
  const by = { ending: (a: T, b: T) => expiry(a) - expiry(b), discount: (a: T, b: T) => pct(b) - pct(a), price: (a: T, b: T) => dealPrice(a) - dealPrice(b) }[sort];
  return [...items].sort(by);
}
