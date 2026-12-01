/**
 * Owner-set, time-limited price drop (G9) — the web mirror of mobile
 * `services/listings.ts:60-67`. A deal is a pure function of
 * (deal_price, deal_expires_at) vs now; no cron flips it, so read-time evaluation
 * is the source of truth on both clients. Amounts stay decimal strings.
 *
 * v2 S1.3: only the price display (listing card, detail page, contact panel) still reads this.
 * The `/discounts` page and its sectioning and sorting helpers are deleted, and R4 replaces the
 * deal itself with a price history in Stage 3.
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
