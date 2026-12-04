/**
 * Offer rules shared by the server, the portal's composer and (copied, held equal by a fixture) the Expo app (spec `engagement.md` §2,
 * decisions D12, Q6, Q7).
 *
 * Pure and dependency free. `packages/api-client/src/shared/offers.ts` carries the same functions for React Native, and
 * `__fixtures__/offers.json` holds both suites to the same answers. The SQL door `_submit_offer` / `_counter_offer` is the authority (the
 * band is `_offer_amount_ok`); this is what lets a composer say "too low" before the round trip, so every rule here is also a rule there.
 *
 * Money is compared in integer cents: the band's ends are rounded half up exactly as `round(price * 0.5, 2)` is in SQL, which a floating
 * point multiplication would get wrong on a price such as 1234.55.
 */

/** Spec §2: an offer must sit within -50% .. +20% of the listing's price, ends included. */
export const OFFER_BAND_MIN_PERCENT = 50;
export const OFFER_BAND_MAX_PERCENT = 120;

export const OFFER_LIMITS = {
  /** Characters of the covering note, and of a rent offer's reason to decline, a withdrawal note. */
  messageMax: 500,
  financingNoteMax: 300,
  declineReasonMax: 300,
  leaseMonthsMin: 1,
  leaseMonthsMax: 120,
  /** A move-in date is today or later, and at most this many days ahead. */
  moveInMaxDays: 366,
} as const;

/** The default of `system_configuration.offer_counter_cap` (each side) and `offer_response_hours`. The live values are read from the database. */
export const OFFER_DEFAULT_COUNTER_CAP = 3;
export const OFFER_DEFAULT_RESPONSE_HOURS = 72;

export type OfferPurpose = 'rent' | 'sale';
export type OfferStatus = 'pending' | 'countered' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'rescinded';
export type OfferEventKind = 'submitted' | 'countered' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'rescinded';

export const OFFER_OPEN_STATUSES = ['pending', 'countered'] as const satisfies readonly OfferStatus[];
export const OFFER_TERMINAL_STATUSES = ['declined', 'withdrawn', 'expired', 'rescinded'] as const satisfies readonly OfferStatus[];

export const isOfferOpen = (status: OfferStatus): boolean => status === 'pending' || status === 'countered';

const toCents = (value: number): number => Math.round(value * 100);

/** The lowest and highest amount an offer on a listing at `price` may carry, in ETB (two decimals). */
export function offerAmountBand(price: number): { min: number; max: number } {
  const cents = toCents(price);
  // half up on the exact integer: 50 % is cents * 5 / 10, 120 % is cents * 12 / 10
  const minCents = Math.floor((cents * OFFER_BAND_MIN_PERCENT + 50) / 100);
  const maxCents = Math.floor((cents * OFFER_BAND_MAX_PERCENT + 50) / 100);
  return { min: minCents / 100, max: maxCents / 100 };
}

export function isOfferAmountInBand(price: number, amount: number): boolean {
  if (!Number.isFinite(price) || !Number.isFinite(amount) || price <= 0 || amount <= 0) return false;
  const band = offerAmountBand(price);
  const a = toCents(amount);
  return a >= toCents(band.min) && a <= toCents(band.max);
}

export type OfferDraftError = 'invalid_offer' | 'offer_amount_out_of_range';

export interface OfferDraft {
  purpose: OfferPurpose;
  /** The listing's price (monthly rent for a rent listing). */
  price: number;
  amount: number;
  /** `YYYY-MM-DD`. Rent only. */
  moveInDate?: string | null;
  /** Rent only. */
  leaseTermMonths?: number | null;
  /** Sale only. */
  financingNote?: string | null;
  message?: string | null;
  /** `YYYY-MM-DD`, today in Addis Ababa. Passed in so the rule stays pure. */
  today: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function dayNumber(iso: string): number | null {
  if (!ISO_DATE.test(iso)) return null;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(t) ? null : Math.floor(t / 86_400_000);
}

/** The first thing wrong with an offer, as the error code the door would raise, or `null`. */
export function validateOfferDraft(d: OfferDraft): OfferDraftError | null {
  if (!Number.isFinite(d.amount) || d.amount <= 0) return 'invalid_offer';
  if (!isOfferAmountInBand(d.price, d.amount)) return 'offer_amount_out_of_range';
  if ((d.message?.trim().length ?? 0) > OFFER_LIMITS.messageMax) return 'invalid_offer';
  if (d.purpose === 'rent') {
    const today = dayNumber(d.today);
    const moveIn = d.moveInDate ? dayNumber(d.moveInDate) : null;
    if (today === null || moveIn === null || moveIn < today || moveIn > today + OFFER_LIMITS.moveInMaxDays) return 'invalid_offer';
    const months = d.leaseTermMonths;
    if (!Number.isInteger(months) || (months as number) < OFFER_LIMITS.leaseMonthsMin || (months as number) > OFFER_LIMITS.leaseMonthsMax) return 'invalid_offer';
  } else if ((d.financingNote?.trim().length ?? 0) > OFFER_LIMITS.financingNoteMax) {
    return 'invalid_offer';
  }
  return null;
}

/** Who may move next. `last_actor_id` is who made the last move; the other side's turn is when accept, decline and counter are theirs. */
export function isMyTurn(offer: { status: OfferStatus; lastActorId: string }, meId: string): boolean {
  return isOfferOpen(offer.status) && offer.lastActorId !== meId;
}
