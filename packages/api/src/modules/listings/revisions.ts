/**
 * `listings` — revisions: the review of a material edit to a live listing (spec `listing-lifecycle.md` §1).
 *
 * A lister who changes the price by more than 30 %, the purpose, the type or the location of an `active` or `under_offer`
 * listing does not hide it: the change is stored as one pending `listing_revisions` row, the listing keeps displaying the
 * approved content, and a moderator applies or rejects the change. There is at most one pending row per listing (partial
 * unique index), so a later edit is merged into it (`splitMaterial` in `service.ts`).
 *
 * The revision's own status moves only through `_move_revision` (guard entity `listing_revision`, mode `enforce`).
 */

import type { Prisma } from '@Gezalink/database';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { findListing, findRevision, type ListingRecord, type RevisionRecord } from './queries';
import { REJECTION_REASONS, type ListingContent, type ListingStatus } from './rules';

type RevisionStatus = 'applied' | 'rejected' | 'withdrawn';

/**
 * What a revision carries about photos (R3.5). The new photos themselves are `listing_media` rows that name the revision
 * (`pending_revision_id`, hidden from every public read); this is the rest: the approved photos the lister took down while it
 * waits (they stay public until it is applied) and the cover they chose among the waiting ones.
 */
export interface RevisionMediaPlan {
  remove?: string[];
  primary?: string | null;
}

export function mediaPlanOf(rev: Pick<RevisionRecord, 'changes'> | null): RevisionMediaPlan {
  const media = (rev?.changes as { media?: RevisionMediaPlan } | null | undefined)?.media;
  return { remove: media?.remove ?? [], primary: media?.primary ?? null };
}

const planIsEmpty = (plan: RevisionMediaPlan): boolean => (plan.remove?.length ?? 0) === 0 && !plan.primary;

async function moveRevision(
  tx: Tx,
  id: string,
  to: RevisionStatus,
  reasonCode: string | null,
  note: string | null,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ moved: boolean }[]>`
    SELECT public._move_revision(${id}::uuid, ${to}::"ListingRevisionStatus", 'pending'::"ListingRevisionStatus",
                                 ${reasonCode}::text, ${note}::text) AS moved`;
  return rows[0]?.moved === true;
}

/** Withdraws a pending revision (the lister changed their mind, or a later edit replaced it). */
export async function withdrawRevisionRow(tx: Tx, id: string, reasonCode: string): Promise<void> {
  await moveRevision(tx, id, 'withdrawn', reasonCode, null);
}

/**
 * Stores `changes` as the listing's one pending revision, replacing `existing` (withdrawn) when there is one. Raw SQL so the
 * INSERT names exactly the columns `authenticated` may write (`id`, `listing_id`, `requested_by`, `changes`, `reasons`).
 */
export async function proposeRevision(
  tx: Tx,
  listing: ListingRecord,
  changes: { listing: Record<string, unknown>; media?: RevisionMediaPlan },
  reasons: string[],
  existing: RevisionRecord | null,
): Promise<string> {
  // The photo plan travels with the revision: a merge that only touches the wording keeps the plan, and the waiting photos move.
  const plan = changes.media ?? mediaPlanOf(existing);
  const stored = planIsEmpty(plan) ? { listing: changes.listing } : { listing: changes.listing, media: plan };
  if (existing) await withdrawRevisionRow(tx, existing.id, 'superseded');
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO public.listing_revisions (listing_id, requested_by, changes, reasons)
    VALUES (${listing.id}::uuid, ${listing.owner_id}::uuid, ${JSON.stringify(stored)}::jsonb, ${reasons}::text[])
    RETURNING id`;
  const id = rows[0]!.id;
  if (existing) await tx.$queryRaw`SELECT public._revision_media_carry(${existing.id}::uuid, ${id}::uuid)`;
  return id;
}

/** True when photos wait on the revision (new ones, or a removal or cover it recorded). A waiting video is not a photo. */
export async function revisionHoldsPhotos(tx: Tx, rev: RevisionRecord | null): Promise<boolean> {
  if (!rev) return false;
  if (!planIsEmpty(mediaPlanOf(rev))) return true;
  return (await tx.listingMedia.count({ where: { pending_revision_id: rev.id, media_type: 'image' } })) > 0;
}

/** True when the listing's video waits on the revision (it is hidden from every public read until a moderator applies it). */
export async function revisionHoldsVideo(tx: Tx, rev: RevisionRecord | null): Promise<boolean> {
  if (!rev) return false;
  return (await tx.listingMedia.count({ where: { pending_revision_id: rev.id, media_type: 'video' } })) > 0;
}

/** True when any media waits on the revision: photos, a removal or cover it recorded, or the video. */
export async function revisionHoldsMedia(tx: Tx, rev: RevisionRecord | null): Promise<boolean> {
  return (await revisionHoldsPhotos(tx, rev)) || (await revisionHoldsVideo(tx, rev));
}

/** The content columns `assessMaterialChange` compares an edit against: the listing as it reads now. */
export function liveContentOf(rec: ListingRecord): Required<Pick<ListingContent, 'price' | 'property_type' | 'purpose' | 'sub_city_id'>> & ListingContent {
  return {
    title: rec.title,
    description: rec.description,
    price: rec.price.toString(),
    property_type: rec.property_type,
    purpose: rec.purpose,
    sub_city_id: rec.sub_city_id,
    neighborhood: rec.neighborhood,
    lat: rec.lat === null ? null : rec.lat.toString(),
    lng: rec.lng === null ? null : rec.lng.toString(),
  };
}

/** The lister takes their pending edit back. */
export async function withdrawRevision(tx: Tx, actor: Actor, input: { id: string }): Promise<{ id: string }> {
  const rev = await findRevision(tx, input.id);
  if (!rev) throw new DomainError('revision_not_found');
  const listing = await findListing(tx, rev.listing_id);
  if (!listing) throw new DomainError('revision_not_found');
  assertCan(actor, 'listing.update', { listingOwnerId: listing.owner_id });
  if (!(await moveRevision(tx, rev.id, 'withdrawn', 'withdrawn_by_lister', null))) throw new DomainError('revision_not_pending');
  return { id: rev.id };
}

/**
 * A moderator applies the pending edit: the waiting fields are written to the listing, the new content becomes the reviewed
 * content (a later renewal skips re-review when nothing else changes), and the revision is `applied`. A price change in it is
 * recorded in `listing_price_history` by the trigger. Its waiting photos go live in the same statement (`trg_listing_revision_media`:
 * the new ones are released, the ones the lister took down are deleted, and what is now live is the approved photo set).
 *
 * SEAM (S3.3): the lister is notified.
 */
export async function approveRevision(tx: Tx, actor: Actor, input: { id: string }): Promise<{ id: string }> {
  const { rev, listing } = await loadForReview(tx, input.id);
  assertCan(actor, 'listing.approve', { listingOwnerId: listing.owner_id });
  requireReviewable(rev, listing);

  const changes = (rev.changes as { listing?: Record<string, unknown> }).listing ?? {};
  const data: Record<string, unknown> = { ...changes };
  for (const key of ['price', 'lat', 'lng']) if (data[key] !== undefined && data[key] !== null) data[key] = String(data[key]);
  // a revision that only carries photos has no listing fields to write
  if (Object.keys(data).length > 0) await tx.listing.update({ where: { id: listing.id }, data: data as Prisma.ListingUncheckedUpdateInput });
  await tx.$executeRaw`SELECT public._stamp_listing_review(${listing.id}::uuid)`;
  if (!(await moveRevision(tx, rev.id, 'applied', null, null))) throw new DomainError('revision_not_pending');
  return { id: rev.id };
}

/**
 * A moderator refuses the pending edit. The listing keeps its approved content and photos; the hidden photos of the revision are
 * deleted by the same trigger. SEAM (S3.3): the lister is notified.
 */
export async function rejectRevision(
  tx: Tx,
  actor: Actor,
  input: { id: string; reason_code: string; note?: string | null },
): Promise<{ id: string }> {
  const { rev, listing } = await loadForReview(tx, input.id);
  assertCan(actor, 'listing.reject', { listingOwnerId: listing.owner_id });
  requireReviewable(rev, listing);
  if (!(REJECTION_REASONS as readonly string[]).includes(input.reason_code)) throw new DomainError('invalid_reason');
  if (input.reason_code === 'other' && !input.note?.trim()) throw new DomainError('reason_required');
  if (!(await moveRevision(tx, rev.id, 'rejected', input.reason_code, input.note?.trim() || null))) {
    throw new DomainError('revision_not_pending');
  }
  return { id: rev.id };
}

async function loadForReview(tx: Tx, id: string): Promise<{ rev: RevisionRecord; listing: ListingRecord }> {
  const rev = await findRevision(tx, id);
  if (!rev) throw new DomainError('revision_not_found');
  const listing = await findListing(tx, rev.listing_id);
  if (!listing) throw new DomainError('revision_not_found');
  return { rev, listing };
}

function requireReviewable(rev: RevisionRecord, listing: ListingRecord): void {
  if (rev.status !== 'pending') throw new DomainError('revision_not_pending');
  // A revision exists only for a live listing; once it is paused it can still be reviewed, but a closed one cannot.
  if (!(['active', 'under_offer', 'paused'] as ListingStatus[]).includes(listing.status as ListingStatus)) {
    throw new DomainError('invalid_status');
  }
}
