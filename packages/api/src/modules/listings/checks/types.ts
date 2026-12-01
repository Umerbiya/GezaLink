/**
 * The shapes the automated checks share (spec `listing-lifecycle.md` §2).
 *
 * A check is a pure function `(snapshot, facts) => { status, details }`: the snapshot is the listing as it would read once the
 * review is done (a pending revision laid over the live row), and the facts are the answers to the questions a listing cannot
 * answer about itself (what the market charges, which photos exist elsewhere). `facts.ts` fetches both; the check files only
 * decide, so each has a table of fixtures as its test.
 */

export const CHECK_NAMES = [
  'required_fields',
  'text_policy',
  'duplicate_photos',
  'duplicate_listing',
  'price_sanity',
  'image_quality',
] as const;
export type CheckName = (typeof CHECK_NAMES)[number];

export type CheckStatus = 'pass' | 'warn' | 'fail';

/** What one check returns, and what a `listing_moderation_checks` row stores (with its name). `details` is lister-visible. */
export interface CheckOutcome {
  status: CheckStatus;
  details: Record<string, unknown>;
}

export interface CheckResult extends CheckOutcome {
  check: CheckName;
}

/** One photo of the listing, as the media job left it (`analyzed` false = the job has not run yet). */
export interface PhotoFact {
  id: string;
  analyzed: boolean;
  width: number | null;
  height: number | null;
  is_blank: boolean | null;
  /** Photos of other owners' non-terminal listings within the match distance (`_photo_duplicate_counts`). */
  matches: number;
}

/** The text the lister wrote, and the content the checks read. */
export interface ListingSnapshot {
  id: string;
  title: string;
  description: string | null;
  price: string;
  purpose: string;
  property_type: string;
  sub_city_id: string;
  neighborhood: string | null;
  agent_display_name: string | null;
}

/** One of the owner's other listings that is close to this one in sub-city, type and price (`facts.ts` narrows by those). */
export interface SiblingListing {
  id: string;
  title: string;
  price: string;
}

/** The price distribution of the market this listing competes in (`_price_band`). */
export interface PriceBand {
  n: number;
  p5: number | null;
  p95: number | null;
}

/** The lists the text-policy check reads (`system_configuration`). */
export interface TextPolicy {
  banned_words_en: string[];
  banned_words_am: string[];
  flagged_words_en: string[];
  flagged_words_am: string[];
}

export interface CheckFacts {
  photos: PhotoFact[];
  siblings: SiblingListing[];
  priceBand: PriceBand;
  textPolicy: TextPolicy;
}
