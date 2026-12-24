/**
 * `listings` — the moderation console (S3.3, spec `listing-lifecycle.md` §1-2).
 *
 * Reads for the queue and the detail view, and the one write that is not a status door: closing a spot check. The decisions
 * themselves (approve, reject, remove) are the doors in `transitions.ts`, which also notify the lister.
 *
 * Everything runs inside `withUser` as `authenticated`. Row security already shows a moderator every listing, check run, spot
 * check, revision and verification, so those are read directly. What `authenticated` cannot read (another person's profile, the
 * audit log, the reports, other owners' photos) comes back through the staff-only SQL functions of migration
 * `20261201200000_v2_moderation_console`, each of which re-checks the caller's role. This file adds the matrix on top: the
 * reads ask `assertCouldAct(actor, 'listing.approve')`, because the matrix has no read key for the console and moderation is
 * exactly the audience of that key (admin and moderator; not finance, not a lister, and a suspended moderator is refused like
 * they are for every write). No new key was added, so the 52 keys of spec §3 stay 52.
 */

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { posterKeyForVideo } from '../../storage/keys';
import { getLatestChecks, type CheckReport } from './checks';
import { removeListing } from './transitions';
import { findListing, findPendingRevision } from './queries';
import { mediaPlanOf } from './revisions';
import { parseRejection } from './rules';
import { loadListingReferences } from '../../listing-reference';
import { toDetail, toMetadata, toRevision, type ListingDetail, type ListingMetadata, type PendingRevision } from './shape';

export const MODERATION_TABS = ['pending', 'spot_check', 'rejected', 'removed'] as const;
export type ModerationTab = (typeof MODERATION_TABS)[number];

export const MODERATION_PAGE_SIZE = 25;

export interface ModerationCounts {
  pending: number;
  spot_check: number;
  rejected: number;
  removed: number;
  open_reports: number;
}

export interface ModerationQueueRow {
  listing_id: string;
  reference_number: string;
  title: string;
  price: string;
  purpose: string;
  property_type: string;
  status: string;
  sub_city_name: string;
  city_name: string;
  /** The cover photo's storage key (resolve it with `resolveMediaUrl`), or null when the listing has no photo. */
  cover_key: string | null;
  photo_count: number;
  owner_id: string;
  owner_name: string;
  owner_account_type: string | null;
  /** Approved, unexpired verification kinds; the console derives the badge names. */
  trust_kinds: string[];
  checks: { pass: number; warn: number; fail: number };
  /** When it entered the queue (pending), was sampled (spot_check) or was decided (rejected, removed). */
  queued_at: string;
  decided_by_name: string | null;
  /** For rejected and removed: the stored reason (`code` or `code: note` for a rejection; free text for a removal). */
  decision_reason: string | null;
  spot_check_id: string | null;
  open_reports: number;
  has_pending_revision: boolean;
}

export interface ModerationQueue {
  tab: ModerationTab;
  rows: ModerationQueueRow[];
  total: number;
  page: number;
  page_size: number;
}

interface QueueSqlRow {
  listing_id: string;
  title: string;
  price: { toString(): string };
  purpose: string;
  property_type: string;
  status: string;
  sub_city_name: string;
  city_name: string;
  cover_key: string | null;
  photo_count: number;
  owner_id: string;
  owner_name: string;
  owner_account_type: string | null;
  trust_kinds: string[] | null;
  check_pass: number;
  check_warn: number;
  check_fail: number;
  queued_at: Date;
  decided_by_name: string | null;
  decision_reason: string | null;
  spot_check_id: string | null;
  open_reports: number;
  has_pending_revision: boolean;
  total: bigint | number;
}

function assertModerator(actor: Actor): void {
  assertCouldAct(actor, 'listing.approve');
}

export async function getModerationCounts(tx: Tx, actor: Actor): Promise<ModerationCounts> {
  assertModerator(actor);
  const rows = await tx.$queryRaw<ModerationCounts[]>`SELECT * FROM public.moderation_tab_counts()`;
  return rows[0] ?? { pending: 0, spot_check: 0, rejected: 0, removed: 0, open_reports: 0 };
}

export async function listModerationQueue(
  tx: Tx,
  actor: Actor,
  input: { tab: ModerationTab; page?: number; page_size?: number },
): Promise<ModerationQueue> {
  assertModerator(actor);
  if (!(MODERATION_TABS as readonly string[]).includes(input.tab)) throw new DomainError('invalid_input', { detail: 'tab' });
  const pageSize = Math.min(Math.max(Math.trunc(input.page_size ?? MODERATION_PAGE_SIZE), 1), 100);
  const page = Math.max(Math.trunc(input.page ?? 1), 1);
  const rows = await tx.$queryRaw<QueueSqlRow[]>`
    SELECT * FROM public.moderation_queue(${input.tab}::text, ${pageSize}::int, ${(page - 1) * pageSize}::int)`;
  const refs = await loadListingReferences(tx, rows.map((r) => r.listing_id));
  return {
    tab: input.tab,
    rows: rows.map((r) => ({
      listing_id: r.listing_id,
      reference_number: refs.get(r.listing_id) ?? '',
      title: r.title,
      price: r.price.toString(),
      purpose: r.purpose,
      property_type: r.property_type,
      status: r.status,
      sub_city_name: r.sub_city_name,
      city_name: r.city_name,
      cover_key: r.cover_key,
      photo_count: r.photo_count,
      owner_id: r.owner_id,
      owner_name: r.owner_name,
      owner_account_type: r.owner_account_type,
      trust_kinds: r.trust_kinds ?? [],
      checks: { pass: r.check_pass, warn: r.check_warn, fail: r.check_fail },
      queued_at: r.queued_at.toISOString(),
      decided_by_name: r.decided_by_name,
      decision_reason: r.decision_reason,
      spot_check_id: r.spot_check_id,
      open_reports: r.open_reports,
      has_pending_revision: r.has_pending_revision,
    })),
    total: Number(rows[0]?.total ?? 0),
    page,
    page_size: pageSize,
  };
}

// ---------------------------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------------------------

export interface ModerationMedia {
  id: string;
  storage_url: string;
  is_primary: boolean;
  sort_order: number;
  width: number | null;
  height: number | null;
  is_blank: boolean | null;
  /** The pHash job has reached this photo. */
  analyzed: boolean;
  /** R3.5: the photo waits on the listing's pending revision; seekers do not see it. */
  waiting: boolean;
  /** R3.5: the lister took this approved photo down; it stays public until the revision is applied. */
  taken_down: boolean;
}

/**
 * The listing's one video, as a moderator reads it (video audit, dec-20). A video added to a published listing waits on the
 * pending revision, so `waiting` is what tells the moderator that approving the revision puts it in front of seekers.
 */
export interface ModerationVideo {
  id: string;
  storage_url: string;
  /** `pending` is an upload that was never confirmed: there is no playable file yet. */
  status: 'pending' | 'ready';
  size_bytes: number | null;
  /** The video waits on the listing's pending revision; seekers do not see it. */
  waiting: boolean;
  /** The poster beside it, when the app uploaded one (a key; the lister can change it only while the video waits or is new). */
  poster_key: string;
}

type VideoRow = { id: string; storage_url: string; status: string; size_bytes: number | null; pending_revision_id: string | null };

const toModerationVideo = (v: VideoRow): ModerationVideo => ({
  id: v.id,
  storage_url: v.storage_url,
  status: v.status === 'ready' ? 'ready' : 'pending',
  size_bytes: v.size_bytes,
  waiting: v.pending_revision_id !== null,
  poster_key: posterKeyForVideo(v.storage_url),
});

/**
 * The photo side of a pending revision (R3.5): what seekers see now and what they will see once it is applied. `live` is every
 * photo that is public now (the taken-down ones included, flagged); `after` is the gallery after apply; `added` and `removed`
 * name the difference. `null` when the revision holds no photo change.
 */
export interface PhotoDiff {
  live: ModerationMedia[];
  after: ModerationMedia[];
  added: string[];
  removed: string[];
}

export function photoDiffOf(media: ModerationMedia[], cover: string | null): PhotoDiff | null {
  const added = media.filter((m) => m.waiting).map((m) => m.id);
  const removed = media.filter((m) => m.taken_down).map((m) => m.id);
  if (added.length === 0 && removed.length === 0) return null;
  const live = media.filter((m) => !m.waiting);
  const after = media.filter((m) => !m.taken_down).map((m) => (cover ? { ...m, is_primary: m.id === cover } : m));
  return { live, after, added, removed };
}

export interface PhotoMatch {
  media_id: string;
  media_key: string;
  other_media_id: string;
  other_key: string;
  /** Bits that differ out of 64 (0 is the same picture). */
  distance: number;
  other_listing_id: string;
  other_title: string;
  other_status: string;
  other_owner_id: string;
  other_owner_name: string;
}

export interface ListerSummary {
  profile_id: string;
  full_name: string;
  account_type: string | null;
  status: string;
  member_since: string;
  agency_name: string | null;
  trust_kinds: string[];
  listings_total: number;
  listings_live: number;
  rejections: number;
  removals: number;
  last_removed_at: string | null;
  open_reports: number;
}

export interface ModerationDecision {
  id: string;
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  note: string | null;
  created_at: string;
}

export interface ModerationReport {
  id: string;
  reasons: string[];
  note: string | null;
  status: string;
  reporter_name: string | null;
  review_note: string | null;
  created_at: string;
}

export interface ModerationDetail {
  listing: ListingDetail;
  sub_city_name: string;
  city_name: string;
  review_queued_at: string | null;
  /** The stored rejection or removal reason, split into its code and note (a removal has no code). */
  decision: { code: string; note: string | null } | null;
  media: ModerationMedia[];
  /** The video to watch: the one waiting for review, else the live one; null when the listing has none. */
  video: ModerationVideo | null;
  /** The live video that approving the waiting one would delete and replace (seekers see it now); null when nothing is replaced. */
  video_replaced: ModerationVideo | null;
  /** R3.5: old and new photos of the pending revision, or null when it changes none. */
  photo_diff: PhotoDiff | null;
  checks: CheckReport;
  photo_matches: PhotoMatch[];
  lister: ListerSummary | null;
  decisions: ModerationDecision[];
  reports: ModerationReport[];
  pending_revision: PendingRevision | null;
  /** The open spot check on this listing, when it was sampled and not yet reviewed. */
  spot_check: { id: string; sampled_at: string } | null;
  price_history: { old_price: string; new_price: string; changed_at: string }[];
  /** The metadata block of the live listing (the same as `listing.metadata`, kept for the detail card). */
  metadata: ListingMetadata | null;
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export async function getModerationDetail(tx: Tx, actor: Actor, input: { id: string }): Promise<ModerationDetail> {
  assertModerator(actor);
  const rec = await findListing(tx, input.id);
  if (!rec || rec.deleted_at) throw new DomainError('not_found');

  const [media, videoRows, spot, history, revision, place, checks, matches, lister, decisions, reports] = await Promise.all([
    tx.listingMedia.findMany({
      where: { listing_id: rec.id, media_type: 'image' },
      orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }],
    }),
    tx.listingMedia.findMany({ where: { listing_id: rec.id, media_type: 'video', status: { not: 'failed' } }, orderBy: { created_at: 'desc' } }),
    tx.listingSpotCheck.findFirst({ where: { listing_id: rec.id, reviewed_at: null }, orderBy: { sampled_at: 'desc' } }),
    tx.listingPriceHistory.findMany({ where: { listing_id: rec.id }, orderBy: { changed_at: 'desc' }, take: 10 }),
    findPendingRevision(tx, rec.id),
    tx.$queryRaw<{ sub_city_name: string; city_name: string }[]>`SELECT * FROM public.moderation_listing_place(${rec.id}::uuid)`,
    getLatestChecks(tx, actor, { id: rec.id }),
    tx.$queryRaw<PhotoMatch[]>`SELECT * FROM public.moderation_photo_matches(${rec.id}::uuid, 6)`,
    tx.$queryRaw<(Omit<ListerSummary, 'member_since' | 'last_removed_at'> & { member_since: Date; last_removed_at: Date | null })[]>`
      SELECT * FROM public.moderation_lister_summary(${rec.owner_id}::uuid)`,
    tx.$queryRaw<(Omit<ModerationDecision, 'created_at'> & { created_at: Date })[]>`
      SELECT id, action, actor_id, actor_name, note, created_at FROM public.moderation_decisions(${rec.id}::uuid)`,
    tx.$queryRaw<(Omit<ModerationReport, 'created_at'> & { created_at: Date })[]>`
      SELECT * FROM public.moderation_listing_reports(${rec.id}::uuid)`,
  ]);

  const l = lister[0];
  const waitingVideo = videoRows.find((v) => v.pending_revision_id !== null) ?? null;
  const liveVideo = videoRows.find((v) => v.pending_revision_id === null) ?? null;
  const pendingRevision = toRevision(revision);
  const plan = mediaPlanOf(revision);
  const takenDown = new Set(plan.remove ?? []);
  const photos: ModerationMedia[] = media.map((m) => ({
    id: m.id,
    storage_url: m.storage_url,
    is_primary: m.is_primary,
    sort_order: m.sort_order,
    width: m.width,
    height: m.height,
    is_blank: m.is_blank,
    analyzed: m.analyzed_at !== null,
    waiting: m.pending_revision_id !== null,
    taken_down: takenDown.has(m.id),
  }));
  return {
    listing: toDetail(rec, revision),
    sub_city_name: place[0]?.sub_city_name ?? '',
    city_name: place[0]?.city_name ?? '',
    review_queued_at: iso(rec.review_queued_at),
    decision: rec.status === 'rejected' || rec.status === 'removed' ? decisionOf(rec.status, rec.rejection_reason) : null,
    media: photos,
    video: waitingVideo ? toModerationVideo(waitingVideo) : liveVideo ? toModerationVideo(liveVideo) : null,
    video_replaced: waitingVideo && liveVideo ? toModerationVideo(liveVideo) : null,
    photo_diff: photoDiffOf(photos, plan.primary ?? null),
    checks,
    photo_matches: matches,
    lister: l
      ? { ...l, member_since: l.member_since.toISOString(), last_removed_at: iso(l.last_removed_at), trust_kinds: l.trust_kinds ?? [] }
      : null,
    decisions: decisions.map((d) => ({ ...d, created_at: d.created_at.toISOString() })),
    reports: reports.map((r) => ({ ...r, created_at: r.created_at.toISOString() })),
    pending_revision: pendingRevision,
    spot_check: spot ? { id: spot.id, sampled_at: spot.sampled_at.toISOString() } : null,
    price_history: history.map((h) => ({
      old_price: h.old_price.toFixed(2),
      new_price: h.new_price.toFixed(2),
      changed_at: h.changed_at.toISOString(),
    })),
    metadata: toMetadata(rec.property_metadata),
  };
}

/** A rejection is stored `code` or `code: note`; a removal is free text with no code. */
function decisionOf(status: string, stored: string | null): { code: string; note: string | null } | null {
  if (!stored) return null;
  if (status === 'removed') return { code: 'removed', note: stored };
  return parseRejection(stored);
}

// ---------------------------------------------------------------------------------------------
// Spot checks
// ---------------------------------------------------------------------------------------------

/**
 * A moderator's verdict on a sampled auto-published listing (spec §2: "sampled into a spot-check queue"). `confirmed` closes the
 * sample, the listing stays live. `removed` takes the listing down through the removal door (the reason is required and goes to
 * the lister, who is notified like for any removal) and then closes the sample, in one transaction.
 */
export async function reviewSpotCheck(
  tx: Tx,
  actor: Actor,
  input: { id: string; outcome: 'confirmed' | 'removed'; reason?: string | null; note?: string | null },
): Promise<{ id: string; outcome: 'confirmed' | 'removed'; listing_id: string }> {
  const sample = await tx.listingSpotCheck.findFirst({ where: { id: input.id } });
  if (!sample) throw new DomainError('not_found');
  const rec = await findListing(tx, sample.listing_id);
  if (!rec) throw new DomainError('not_found');
  // Closing a sample is the moderator's approval of what was auto-published; the takedown asks `listing.remove` itself.
  assertCan(actor, 'listing.approve', { listingOwnerId: rec.owner_id });
  if (input.outcome !== 'confirmed' && input.outcome !== 'removed') throw new DomainError('invalid_input', { detail: 'outcome' });
  if (sample.reviewed_at) throw new DomainError('invalid_status');

  if (input.outcome === 'removed') await removeListing(tx, actor, { id: rec.id, reason: input.reason ?? '' });
  const rows = await tx.$queryRaw<{ done: boolean }[]>`
    SELECT public._review_spot_check(${sample.id}::uuid, ${input.outcome}::text, ${input.note ?? null}::text) AS done`;
  if (rows[0]?.done !== true) throw new DomainError('invalid_status');
  return { id: sample.id, outcome: input.outcome, listing_id: rec.id };
}
