/**
 * Where the checks get their inputs: the listing as it will read after review, and the answers to the questions a listing cannot
 * answer about itself.
 *
 * Everything runs inside `withUser` as `authenticated`, so what the lister may not read is answered by a SECURITY DEFINER
 * function that returns counts and aggregates only (`_photo_duplicate_counts`, `_price_band`, `moderation_text_policy`, `_cfg`;
 * migration `20261201180000_v2_listing_checks`). The owner's own rows come straight from the tables.
 */

import type { Tx } from '../../../core/tx';
import type { ListingRecord, RevisionRecord } from '../queries';
import { PHASH_MATCH_DISTANCE } from '../media-analysis';
import { DEFAULT_TEXT_POLICY } from './text-policy';
import type { CheckFacts, ListingSnapshot, PhotoFact, PriceBand, SiblingListing, TextPolicy } from './types';

const OVERLAY_KEYS = ['title', 'description', 'price', 'property_type', 'purpose', 'sub_city_id', 'neighborhood', 'agent_display_name'] as const;

/**
 * The listing as it would read once a pending revision were applied: the live row with the revision's waiting fields laid over
 * it. Without a revision, the live row.
 */
export function snapshotOf(rec: ListingRecord, revision?: RevisionRecord | null): ListingSnapshot {
  const waiting = ((revision?.changes as { listing?: Record<string, unknown> } | null | undefined)?.listing ?? {}) as Record<string, unknown>;
  const pick = <T>(key: (typeof OVERLAY_KEYS)[number], live: T): T => (key in waiting ? (waiting[key] as T) : live);
  return {
    id: rec.id,
    title: pick('title', rec.title),
    description: pick('description', rec.description),
    price: String(pick('price', rec.price.toString())),
    purpose: pick('purpose', rec.purpose),
    property_type: pick('property_type', rec.property_type),
    sub_city_id: pick('sub_city_id', rec.sub_city_id),
    neighborhood: pick('neighborhood', rec.neighborhood),
    agent_display_name: pick('agent_display_name', rec.agent_display_name),
  };
}

async function photoFacts(tx: Tx, listingId: string): Promise<PhotoFact[]> {
  const rows = await tx.listingMedia.findMany({
    where: { listing_id: listingId, media_type: 'image' },
    select: { id: true, width: true, height: true, is_blank: true, analyzed_at: true },
    orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }],
  });
  const counts = await tx.$queryRaw<{ media_id: string; matches: number }[]>`
    SELECT media_id, matches FROM public._photo_duplicate_counts(${listingId}::uuid, ${PHASH_MATCH_DISTANCE}::int)`;
  const matches = new Map(counts.map((c) => [c.media_id, c.matches]));
  return rows.map((r) => ({
    id: r.id,
    analyzed: r.analyzed_at !== null,
    width: r.width,
    height: r.height,
    is_blank: r.is_blank,
    matches: matches.get(r.id) ?? 0,
  }));
}

/** The owner's other listings in the same sub-city and type, with a price within 2 %, that are live or in review. */
async function siblingFacts(tx: Tx, ownerId: string, s: ListingSnapshot): Promise<SiblingListing[]> {
  return tx.$queryRaw<SiblingListing[]>`
    SELECT l.id, l.title, l.price::text AS price
      FROM public.listings l
     WHERE l.owner_id = ${ownerId}::uuid AND l.id <> ${s.id}::uuid AND l.deleted_at IS NULL
       AND l.sub_city_id = ${s.sub_city_id}::uuid AND l.property_type = ${s.property_type}::"PropertyType"
       AND l.status IN ('pending_payment', 'pending_review', 'active', 'paused', 'under_offer')
       AND abs(l.price - ${s.price}::numeric) <= 0.02 * ${s.price}::numeric`;
}

async function priceBand(tx: Tx, s: ListingSnapshot): Promise<PriceBand> {
  const rows = await tx.$queryRaw<PriceBand[]>`
    SELECT n, p5::float8 AS p5, p95::float8 AS p95
      FROM public._price_band(${s.sub_city_id}::uuid, ${s.purpose}::"ListingPurpose", ${s.property_type}::"PropertyType", ${s.id}::uuid)`;
  return rows[0] ?? { n: 0, p5: null, p95: null };
}

const strings = (v: unknown, fallback: string[]): string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : fallback;

/** The four lists from `system_configuration`, or the built-in defaults where there is no row. */
export async function loadTextPolicy(tx: Tx): Promise<TextPolicy> {
  const rows = await tx.$queryRaw<{ policy: Record<string, unknown> | null }[]>`SELECT public.moderation_text_policy() AS policy`;
  const p = rows[0]?.policy;
  if (!p) return DEFAULT_TEXT_POLICY;
  return {
    banned_words_en: strings(p.banned_words_en, DEFAULT_TEXT_POLICY.banned_words_en),
    banned_words_am: strings(p.banned_words_am, DEFAULT_TEXT_POLICY.banned_words_am),
    flagged_words_en: strings(p.flagged_words_en, DEFAULT_TEXT_POLICY.flagged_words_en),
    flagged_words_am: strings(p.flagged_words_am, DEFAULT_TEXT_POLICY.flagged_words_am),
  };
}

/** `system_configuration.spot_check_rate`, 0..1 (default 0.2). */
export async function loadSpotCheckRate(tx: Tx): Promise<number> {
  const rows = await tx.$queryRaw<{ rate: number }[]>`SELECT public._cfg('spot_check_rate')::float8 AS rate`;
  return rows[0]?.rate ?? 0.2;
}

export async function loadFacts(tx: Tx, ownerId: string, snapshot: ListingSnapshot): Promise<CheckFacts> {
  const [photos, siblings, band, textPolicy] = await Promise.all([
    photoFacts(tx, snapshot.id),
    siblingFacts(tx, ownerId, snapshot),
    priceBand(tx, snapshot),
    loadTextPolicy(tx),
  ]);
  return { photos, siblings, priceBand: band, textPolicy };
}
