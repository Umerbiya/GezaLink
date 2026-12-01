/**
 * Check `price_sanity` (spec §2): the price lies outside [p5 / 3, p95 x 3] of the live listings with the same city, purpose and
 * type. `warn` only. A market with fewer than `MIN_SAMPLE` comparable listings says nothing, so it passes with the reason in
 * the details (a new city must not warn every first listing).
 */

import type { CheckOutcome, ListingSnapshot, PriceBand } from './types';

export const MIN_SAMPLE = 10;
export const PRICE_BAND_FACTOR = 3;

export function checkPriceSanity(listing: ListingSnapshot, band: PriceBand): CheckOutcome {
  if (band.n < MIN_SAMPLE || band.p5 === null || band.p95 === null) {
    return { status: 'pass', details: { insufficient_data: true, sample: band.n } };
  }
  const price = Number(listing.price);
  const low = band.p5 / PRICE_BAND_FACTOR;
  const high = band.p95 * PRICE_BAND_FACTOR;
  if (price < low || price > high) {
    return { status: 'warn', details: { price, below_market: price < low, band: { low, high }, sample: band.n } };
  }
  return { status: 'pass', details: {} };
}
