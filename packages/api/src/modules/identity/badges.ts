/**
 * `identity` — badges (decision D17, spec `roles-and-permissions.md` §5). The ONLY place a badge is read in TypeScript.
 *
 * Two families that are worded and drawn differently so one is never mistaken for the other:
 *
 *   trust    earned by a moderator's approval of a verification, never sold: phone_verified, verified_owner, verified_agency.
 *   status   from a plan, a boost or activity: pro_member, agency_member, responds_quickly, member_since (and, on a listing,
 *            premium / featured / under_offer / price_reduced).
 *
 * Nothing here decides a badge. A trust badge is a projection of an approved, unexpired `verifications` row, computed by the SQL
 * function `_profile_trust_badges` whenever it is read, so revoking a verification removes the badge in the same transaction and
 * there is no flag to fall out of step (a schema scan proves no `is_verified`-style column exists). This file asks the database
 * and gives the answers their types. `mobile_listings.trust_badges`, the `profile_badges` view and the auto-publish eligibility
 * rule all go through that one function.
 *
 * Status badges that depend on tables from later phases are not in the answers yet and say so in the view: `pro_member` /
 * `agency_member` arrive with subscriptions (S4.6), `premium` / `featured` with boosts (S4.5).
 */

import type { Tx } from '../../core/tx';

export const TRUST_BADGES = ['phone_verified', 'verified_owner', 'verified_agency'] as const;
export type TrustBadge = (typeof TRUST_BADGES)[number];

export const STATUS_BADGES = ['pro_member', 'agency_member', 'responds_quickly', 'member_since'] as const;
export type StatusBadge = (typeof STATUS_BADGES)[number];

export const LISTING_BADGES = ['premium', 'featured', 'under_offer', 'price_reduced'] as const;
export type ListingBadge = (typeof LISTING_BADGES)[number];

export interface ProfileBadges {
  trust: TrustBadge[];
  status: StatusBadge[];
  /** The year the account was created (the "Member since 2026" badge), or null for a profile nobody can see. */
  memberSince: number | null;
}

export interface ListingBadges {
  /** Never contains `phone_verified`: a badge every lister has carries no signal on a card (D17). */
  trust: Exclude<TrustBadge, 'phone_verified'>[];
  listing: ListingBadge[];
}

const isTrust = (v: unknown): v is TrustBadge => (TRUST_BADGES as readonly unknown[]).includes(v);
const isStatus = (v: unknown): v is StatusBadge => (STATUS_BADGES as readonly unknown[]).includes(v);
const isListing = (v: unknown): v is ListingBadge => (LISTING_BADGES as readonly unknown[]).includes(v);

/** Whether a set of trust badges contains one earned by a document check (Verified Owner or Verified Agency). */
export function hasDocumentBadge(trust: readonly string[]): boolean {
  return trust.includes('verified_owner') || trust.includes('verified_agency');
}

/** The trust badges `profileId` holds right now (approved, not expired, not revoked). */
export async function getTrustBadges(tx: Tx, profileId: string): Promise<TrustBadge[]> {
  // permissions: n/a — a badge is public by design; the derivation function returns badge names only.
  const rows = await tx.$queryRaw<{ badges: string[] | null }[]>`
    SELECT public._profile_trust_badges(${profileId}::uuid) AS badges`;
  return (rows[0]?.badges ?? []).filter(isTrust);
}

/** Does this profile hold a badge a moderator granted (the trust leg of auto-publish eligibility)? */
export async function hasTrustBadge(tx: Tx, profileId: string): Promise<boolean> {
  return hasDocumentBadge(await getTrustBadges(tx, profileId));
}

/**
 * Everything a profile page or an agency page shows, from the `profile_badges` view. That view only lists a profile somebody may
 * legitimately look at (it owns a live listing, has an agency page, or is the caller), so for any other profile this answers
 * "nothing, no year" and never confirms that the profile exists or what it has verified.
 */
export async function getProfileBadges(tx: Tx, profileId: string): Promise<ProfileBadges> {
  // permissions: n/a — public by design (D17): the badges of a profile that has a public page, or the caller's own.
  const rows = await tx.$queryRaw<{ trust_badges: string[] | null; status_badges: string[] | null; member_since: number | null }[]>`
    SELECT trust_badges, status_badges, member_since FROM public.profile_badges WHERE profile_id = ${profileId}::uuid`;
  const row = rows[0];
  return {
    trust: (row?.trust_badges ?? []).filter(isTrust),
    status: (row?.status_badges ?? []).filter(isStatus),
    memberSince: row?.member_since ?? null,
  };
}

/** What a listing card or the listing detail shows for one listing (a listing that is not discoverable has none). */
export async function getListingBadges(tx: Tx, listing: { id: string }): Promise<ListingBadges> {
  // permissions: n/a — public by design (D17): the same columns `mobile_listings` serves to guests.
  const rows = await tx.$queryRaw<{ trust_badges: string[] | null; listing_badges: string[] | null }[]>`
    SELECT trust_badges, listing_badges FROM public.mobile_listings WHERE id = ${listing.id}::uuid`;
  const row = rows[0];
  return {
    trust: (row?.trust_badges ?? []).filter(isTrust).filter((b): b is Exclude<TrustBadge, 'phone_verified'> => b !== 'phone_verified'),
    listing: (row?.listing_badges ?? []).filter(isListing),
  };
}
