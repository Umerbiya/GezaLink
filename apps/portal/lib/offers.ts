/**
 * Offer helpers for the portal's screens (S5.2): the key of the copy that explains a failed call, and the small pure rules the cards share.
 * A service or action carries the bare snake_case code in `error.message`; a code with no copy of its own falls back to the generic line.
 * Pure, so `offers.test.ts` can walk every code the offer contracts can answer against both message files. The strings are `offers.errors.*`.
 */

import { OFFER_LIMITS, offerAmountBand, type OfferStatus } from '@Gezalink/core-sdk/offers';

export function offerErrorKey(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code === 'UNAUTHENTICATED' ? 'unauthenticated' : (error?.message ?? '').trim();
  return `offers.errors.${OFFER_ERROR_CODES.includes(code) ? code : 'generic'}`;
}

/** Every code with its own line. Held to the contracts' error lists by `offers.test.ts`. */
export const OFFER_ERROR_CODES: readonly string[] = [
  'forbidden', 'account_suspended', 'offer_not_found', 'offer_not_open', 'offer_not_your_turn', 'offer_already_open',
  'offer_counter_cap_reached', 'offer_amount_out_of_range', 'invalid_offer', 'invalid_status', 'listing_not_found', 'listing_unavailable',
  'listing_under_offer', 'cannot_offer_own_listing', 'phone_not_verified', 'conversation_blocked', 'conversation_limit_reached', 'rate_limited',
  'network_error', 'unauthenticated',
];

/** The contracts the copy above covers: every `engagement.*` endpoint about offers. */
export const OFFER_CONTRACT_NAME = /^engagement\.\w*Offers?$/;

export type OfferTone = 'info' | 'success' | 'neutral' | 'danger';

/** The colour family of a status chip. */
export const OFFER_STATUS_TONE: Record<OfferStatus, OfferTone> = {
  pending: 'info',
  countered: 'info',
  accepted: 'success',
  declined: 'danger',
  withdrawn: 'neutral',
  expired: 'neutral',
  rescinded: 'neutral',
};

export { OFFER_LIMITS, offerAmountBand };

/** `'12000.00'` -> `12,000`, `'1150.50'` -> `1,150.50`. */
export function etb(amount: string): string {
  const [whole = '0', frac = '00'] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === '00' ? grouped : `${grouped}.${frac}`;
}

/** Today in Addis Ababa as `YYYY-MM-DD`: the date input's lower bound and the draft rule's `today`. */
export function todayInAddis(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** The latest move-in date a rent offer may name: a year from today (the same 366 days as the door). */
export function lastMoveInDate(today: string): string {
  const t = Date.parse(`${today}T00:00:00Z`) + OFFER_LIMITS.moveInMaxDays * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}
