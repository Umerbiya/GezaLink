/**
 * `identity` — the lister on a listing (S6.4): the card the web shows beside a listing (`getListingLister`, S6.3), as a read for the app.
 *
 * Name, kind, badges and the year they joined: an agency's business name or an individual's first name and an initial, never a phone or
 * an email. The lister of a listing comes from `_listing_lister` (a discoverable listing, or the caller's own) and the page from
 * `public_agency_page` / `public_lister_page`, the same SECURITY DEFINER functions the web reads, so the two cards cannot differ.
 */

import type { Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';

export interface ListingListerCard {
  kind: 'agency' | 'individual';
  profile_id: string;
  name: string;
  agency_slug: string | null;
  member_since: number;
  trust_badges: string[];
  status_badges: string[];
}

/** `null` when the listing is not visible to the caller or its lister has no public page. */
export async function getListingLister(tx: Tx, actor: Actor, input: { listing_id: string }): Promise<ListingListerCard | null> {
  // permissions: n/a — the lister's public page, which the web shows to a guest; `_listing_lister` already returns nothing for a listing the caller cannot see.
  void actor;
  const owners = await tx.$queryRaw<{ owner_id: string | null }[]>`SELECT public._listing_lister(${input.listing_id}::uuid) AS owner_id`;
  const ownerId = owners[0]?.owner_id;
  if (!ownerId) return null;
  const pages = await tx.$queryRaw<
    { profile_id: string; display_name: string; member_since: number; trust_badges: string[]; status_badges: string[]; agency_slug: string | null }[]
  >`SELECT profile_id, display_name, member_since, trust_badges, status_badges, agency_slug FROM public.public_lister_page(${ownerId}::uuid)`;
  const person = pages[0];
  if (!person) return null;
  let name = person.display_name;
  let trust = person.trust_badges;
  let status = person.status_badges;
  if (person.agency_slug) {
    const agencies = await tx.$queryRaw<{ business_name: string; trust_badges: string[]; status_badges: string[] }[]>`
      SELECT business_name, trust_badges, status_badges FROM public.public_agency_page(${person.agency_slug})`;
    if (agencies[0]) {
      name = agencies[0].business_name;
      trust = agencies[0].trust_badges;
      status = agencies[0].status_badges;
    }
  }
  return {
    kind: person.agency_slug ? 'agency' : 'individual',
    profile_id: person.profile_id,
    name,
    agency_slug: person.agency_slug,
    member_since: person.member_since,
    trust_badges: trust,
    status_badges: status,
  };
}
