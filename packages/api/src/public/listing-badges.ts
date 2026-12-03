import { prisma } from '@Gezalink/database';

// Not a 'use server' module: a plain helper the search, map and listing-detail reads share.
//
// The badges a listing card or the listing page shows (decision D17, S3.4). They are read from `mobile_listings`, the view the
// mobile app reads, so the web card and the phone card cannot disagree: `trust_badges` comes from `_profile_trust_badges` (an
// approved, unexpired ID or licence; never the phone badge, which belongs to the profile only) and `listing_badges` from the
// listing's own state (under offer, price reduced). Nothing is stored, and the portal no longer derives "verified" from the
// owner's rows by itself, which is what ignored a lapsed document and a business licence.

export interface CardBadges {
  /** `verified_owner`, `verified_agency`: a moderator approved the lister's document. */
  trust: string[];
  /** `featured`, `premium` (boosts running now, S4.5), `under_offer`, `price_reduced`. */
  listing: string[];
}

export const NO_BADGES: CardBadges = { trust: [], listing: [] };

/** One round trip for a page of cards. A listing that is not discoverable is not in the view and gets none. */
export async function loadCardBadges(ids: readonly string[], db: Pick<typeof prisma, '$queryRaw'> = prisma): Promise<Map<string, CardBadges>> {
  const out = new Map<string, CardBadges>();
  if (ids.length === 0) return out;
  const rows = await db.$queryRaw<{ id: string; trust_badges: string[] | null; listing_badges: string[] | null }[]>`
    SELECT id, trust_badges, listing_badges FROM public.mobile_listings WHERE id = ANY(${ids as string[]}::uuid[])`;
  for (const r of rows) out.set(r.id, { trust: r.trust_badges ?? [], listing: r.listing_badges ?? [] });
  return out;
}
