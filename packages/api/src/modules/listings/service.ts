/**
 * `listings` — domain service: create, edit, read.
 *
 * Every function is `(tx, actor, input)` and runs inside `withUser` as `authenticated`. Authorization is `assertCan` against the
 * matrix, with the listing's lister (`listingOwnerId`) loaded first; row security and column grants (migration
 * `20261201160000_v2_listing_lifecycle`) are the second wall, not the first: the lifecycle columns are not writable from here
 * at all, they move only through `transitions.ts`.
 *
 * The status doors are in `transitions.ts`, the edit-review loop in `revisions.ts`, the photo and video rows in `media.ts`.
 */

import type { Prisma } from '@Gezalink/database';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import {
  findListing,
  findPendingRevision,
  listOwned,
  type ListingRecord,
} from './queries';
import { changedWording, checkLiveWording, requestLiveEditSpotCheck, runChecks } from './checks';
import { loadTextPolicy } from './checks/facts';
import { withdrawRevisionRow, proposeRevision, revisionHoldsPhotos, revisionHoldsVideo } from './revisions';
import { assessMaterialChange, EDITABLE_STATUSES, MAX_TITLE_CHARS, MIN_TITLE_CHARS, type ListingContent, type ListingStatus } from './rules';
import { toDetail, toMyListing, type ListingDetail, type MyListing } from './shape';

/** The amenity and size columns of `property_metadata`. They are minor edits: they apply at once, live or not. */
export interface MetadataInput {
  bedrooms?: number;
  bathrooms?: number;
  kitchens?: number | null;
  area_sqm?: number | null;
  floor_count?: number;
  is_furnished?: boolean;
  woreda?: string | null;
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  nearby_schools?: string[] | null;
  nearby_hospitals?: string[] | null;
  nearby_markets?: string[] | null;
}

export type CreateListingInput = {
  title: string;
  price: number;
  property_type: string;
  purpose: string;
  sub_city_id: string;
} & Omit<ListingContent, 'title' | 'price' | 'property_type' | 'purpose' | 'sub_city_id'> &
  MetadataInput;

export type UpdateListingInput = { id: string } & ListingContent & MetadataInput;

const METADATA_KEYS = [
  'bedrooms', 'bathrooms', 'kitchens', 'area_sqm', 'floor_count', 'is_furnished', 'woreda', 'has_parking', 'has_generator',
  'has_water_tank', 'has_elevator', 'has_security_guard', 'has_balcony_terrace', 'nearby_schools', 'nearby_hospitals',
  'nearby_markets',
] as const satisfies ReadonlyArray<keyof MetadataInput>;

const CONTENT_KEYS = [
  'title', 'description', 'price', 'property_type', 'purpose', 'sub_city_id', 'neighborhood', 'lat', 'lng', 'is_negotiable',
  'construction_status', 'agent_display_name', 'available_from',
] as const satisfies ReadonlyArray<keyof ListingContent>;

function pick<K extends string>(source: object, keys: readonly K[]): Partial<Record<K, unknown>> {
  const out: Partial<Record<K, unknown>> = {};
  for (const k of keys) {
    const v = (source as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** The stable codes the SQL RPCs always raised (`invalid_title`, `invalid_price`, ...), so both apps' copy maps keep working. */
async function validateContent(tx: Tx, c: ListingContent, opts: { draft?: boolean } = {}): Promise<void> {
  // A draft is saved as it is typed (S3.5 autosave): only the limits apply; the submit gate (`missingForSubmit`) wants the rest.
  if (c.title !== undefined) {
    const n = c.title.trim().length;
    if (opts.draft ? n > MAX_TITLE_CHARS : n < MIN_TITLE_CHARS || n > MAX_TITLE_CHARS) throw new DomainError('invalid_title');
  }
  if (c.price !== undefined) {
    const p = Number(c.price);
    if (opts.draft ? !(Number.isFinite(p) && p >= 0 && p < 1e13) : !(p > 0)) throw new DomainError('invalid_price');
  }
  if (c.lat !== undefined && c.lat !== null && (Number(c.lat) < -90 || Number(c.lat) > 90)) throw new DomainError('invalid_coordinates');
  if (c.lng !== undefined && c.lng !== null && (Number(c.lng) < -180 || Number(c.lng) > 180)) throw new DomainError('invalid_coordinates');
  if (c.available_from !== undefined && c.available_from !== null) {
    const d = new Date(`${c.available_from}T00:00:00Z`);
    const horizon = Date.now() + 2 * 366 * 86_400_000;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.available_from) || Number.isNaN(d.getTime()) || d.getTime() > horizon) throw new DomainError('invalid_date');
  }
  if (c.sub_city_id !== undefined) {
    const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT public.sub_city_exists(${c.sub_city_id}::uuid) AS ok`;
    if (rows[0]?.ok !== true) throw new DomainError('invalid_sub_city');
  }
}

const blankToNull = (v: unknown): unknown => (typeof v === 'string' && v.trim() === '' ? null : v);

/** Listing columns as Prisma wants them: text trimmed, empty text a NULL, money and coordinates as exact decimal strings. */
function listingData(c: Partial<Record<(typeof CONTENT_KEYS)[number], unknown>>): Prisma.ListingUncheckedUpdateInput {
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) {
    if (v === undefined) continue;
    if (k === 'title') data[k] = String(v).trim();
    else if (k === 'price' || k === 'lat' || k === 'lng') data[k] = v === null ? null : String(v);
    else if (k === 'available_from') data[k] = v === null ? null : new Date(`${v as string}T00:00:00Z`);
    else if (k === 'description' || k === 'neighborhood' || k === 'agent_display_name') data[k] = blankToNull(typeof v === 'string' ? v.trim() : v);
    else data[k] = v;
  }
  return data as Prisma.ListingUncheckedUpdateInput;
}

function metadataData(m: Partial<Record<(typeof METADATA_KEYS)[number], unknown>>): Prisma.PropertyMetadataUncheckedUpdateInput {
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(m)) {
    if (v === undefined) continue;
    data[k] = k === 'woreda' ? blankToNull(typeof v === 'string' ? v.trim() : v) : k === 'area_sqm' && v !== null ? String(v) : v;
  }
  return data as Prisma.PropertyMetadataUncheckedUpdateInput;
}

async function detailOf(tx: Tx, id: string): Promise<ListingDetail> {
  const rec = await findListing(tx, id);
  if (!rec) throw new DomainError('not_found');
  return toDetail(rec, await findPendingRevision(tx, id));
}

// ---------------------------------------------------------------------------------------------
// Create and edit
// ---------------------------------------------------------------------------------------------

/**
 * Creates a draft. Any active `user` may (the matrix refuses staff and a suspended or deleted account). The account type of a
 * first-time lister becomes `individual` (agencies are made by "Become an agency", S3.5).
 */
export async function createListing(tx: Tx, actor: Actor, input: CreateListingInput): Promise<ListingDetail> {
  assertCan(actor, 'listing.create');
  const content = pick(input, CONTENT_KEYS) as ListingContent;
  await validateContent(tx, content);

  await tx.$executeRaw`SELECT public.ensure_lister_account()`;
  const created = await tx.listing.create({
    data: {
      ...(listingData(pick(input, CONTENT_KEYS)) as Prisma.ListingUncheckedCreateInput),
      owner_id: actor.id,
      property_metadata: { create: metadataData(pick(input, METADATA_KEYS)) as Prisma.PropertyMetadataUncheckedCreateWithoutListingInput },
    },
    select: { id: true },
  });
  return detailOf(tx, created.id);
}

export type SaveDraftInput = { id?: string } & ListingContent & MetadataInput;

/**
 * The wizard's autosave (S3.5): creates a draft, or updates a draft or rejected listing, as the lister types. Nobody is looking at
 * these statuses, so every field applies at once and the validation is only the limits (a short title or a zero price is a draft
 * in progress; `submitListing` is what insists on the rest). A first save needs the three fields the row cannot exist
 * without: purpose, type and sub-city. A listing in any other status is edited through `updateListing`, which is the one that
 * knows about review.
 */
export async function saveDraft(tx: Tx, actor: Actor, input: SaveDraftInput): Promise<ListingDetail> {
  const content = pick(input, CONTENT_KEYS) as ListingContent;
  const metadata = pick(input, METADATA_KEYS);
  if (!input.id) {
    assertCan(actor, 'listing.create');
    if (!content.purpose || !content.property_type || !content.sub_city_id) throw new DomainError('invalid_input');
    await validateContent(tx, content, { draft: true });
    await tx.$executeRaw`SELECT public.ensure_lister_account()`;
    const created = await tx.listing.create({
      data: {
        ...(listingData({ ...pick(input, CONTENT_KEYS), title: content.title ?? '', price: content.price ?? 0 }) as Prisma.ListingUncheckedCreateInput),
        owner_id: actor.id,
        property_metadata: { create: metadataData(metadata) as Prisma.PropertyMetadataUncheckedCreateWithoutListingInput },
      },
      select: { id: true },
    });
    return detailOf(tx, created.id);
  }

  const rec = await findListing(tx, input.id);
  if (!rec || rec.deleted_at) throw new DomainError('not_found');
  assertCan(actor, 'listing.update', { listingOwnerId: rec.owner_id });
  if (rec.status !== 'draft' && rec.status !== 'rejected') throw new DomainError('invalid_status');
  await validateContent(tx, content, { draft: true });
  if (Object.keys(content).length > 0) await tx.listing.update({ where: { id: rec.id }, data: listingData(content) });
  if (Object.keys(metadata).length > 0) {
    await tx.propertyMetadata.upsert({
      where: { id: rec.id },
      update: metadataData(metadata),
      create: { ...(metadataData(metadata) as Prisma.PropertyMetadataUncheckedCreateInput), id: rec.id },
    });
  }
  return detailOf(tx, rec.id);
}

/**
 * Edits a listing. Which fields apply at once and which wait for a moderator depends on the status:
 *
 *  - draft, review, paused, expired, rejected: everything applies at once (nobody is looking at it);
 *  - active, under_offer: the minor fields (wording, amenities, availability, a price change within 30 %) apply at once, and
 *    the material ones (a price change over 30 %, purpose, type, location) become a pending `listing_revisions` row while the
 *    old version stays visible (`assessMaterialChange`).
 *
 * The wording of a live listing is held to the text policy that a submission is (dec-13 R3.4, DEC-2): wording the edit changes
 * that holds a banned term is refused whole (`text_policy_violation`, with the fields and the contact-free text; nothing is
 * written), and wording with a phone number, a link or a flagged word is written and queues one spot check for a moderator.
 * Wording the edit leaves as it was is not judged again.
 *
 * A price change that applies writes its `listing_price_history` row by trigger, whoever wrote it.
 */
export async function updateListing(tx: Tx, actor: Actor, input: UpdateListingInput): Promise<ListingDetail> {
  const rec = await findListing(tx, input.id);
  if (!rec || rec.deleted_at) throw new DomainError('not_found');
  assertCan(actor, 'listing.update', { listingOwnerId: rec.owner_id });
  if (!EDITABLE_STATUSES.includes(rec.status as ListingStatus)) throw new DomainError('invalid_status');

  const content = pick(input, CONTENT_KEYS) as ListingContent;
  const metadata = pick(input, METADATA_KEYS);
  if (Object.keys(content).length === 0 && Object.keys(metadata).length === 0) throw new DomainError('invalid_input');
  await validateContent(tx, content);

  let immediate: ListingContent = content;
  let revised = false;
  let spotCheck = false;
  if (rec.status === 'active' || rec.status === 'under_offer') {
    const changed = changedWording(rec, content);
    if (Object.keys(changed).length > 0) {
      const verdict = checkLiveWording(changed, await loadTextPolicy(tx));
      if (verdict.outcome.status === 'fail') {
        throw new DomainError('text_policy_violation', { data: { fields: verdict.bannedFields, stripped: verdict.stripped } });
      }
      spotCheck = verdict.outcome.status === 'warn';
    }
    const split = await splitMaterial(tx, rec, content);
    immediate = split.immediate;
    revised = split.revised;
  }

  if (Object.keys(immediate).length > 0) {
    await tx.listing.update({ where: { id: rec.id }, data: listingData(immediate) });
  }
  if (Object.keys(metadata).length > 0) {
    await tx.propertyMetadata.upsert({
      where: { id: rec.id },
      update: metadataData(metadata),
      create: { ...(metadataData(metadata) as Prisma.PropertyMetadataUncheckedCreateInput), id: rec.id },
    });
  }
  if (revised) await checkPendingRevision(tx, rec.id);
  if (spotCheck) {
    const fresh = await findListing(tx, rec.id);
    if (fresh) await requestLiveEditSpotCheck(tx, fresh);
  }
  return detailOf(tx, rec.id);
}

/**
 * A material edit waits for a moderator, so it is checked like a submission (spec §2: "on submit, resubmit and material edit"):
 * the six checks run on the listing as it will read once the edit is applied, and the run is recorded against the revision.
 * Run after the minor fields of the same edit have been written, so the checks read the whole of what the edit says. The
 * revision is never auto-applied: the spec's auto-publish rule is about listings entering review, not about edits.
 */
async function checkPendingRevision(tx: Tx, listingId: string): Promise<void> {
  const [fresh, revision] = await Promise.all([findListing(tx, listingId), findPendingRevision(tx, listingId)]);
  if (!fresh || !revision) return;
  await runChecks(tx, fresh, { trigger: 'material_edit', revision, record: true });
}

/**
 * Splits an edit of a live listing into the part that applies now and the part that waits. The waiting part is merged into the
 * listing's open revision (a second edit supersedes the first for the fields it touches), or becomes a new one.
 */
async function splitMaterial(
  tx: Tx,
  rec: ListingRecord,
  edit: ListingContent,
): Promise<{ immediate: ListingContent; revised: boolean }> {
  const live: ListingContent & Required<Pick<ListingContent, 'price' | 'property_type' | 'purpose' | 'sub_city_id'>> = {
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
  const { fields } = assessMaterialChange(live, edit);

  const pending = await findPendingRevision(tx, rec.id);
  const proposed: Record<string, unknown> = { ...((pending?.changes as { listing?: Record<string, unknown> } | null)?.listing ?? {}) };

  const immediate: ListingContent = {};
  for (const [key, value] of Object.entries(edit) as Array<[keyof ListingContent, unknown]>) {
    if (fields.includes(key)) proposed[key] = value; // waits
    else {
      (immediate as Record<string, unknown>)[key] = value;
      delete proposed[key]; // a later edit of a field that is no longer material replaces the waiting value
    }
  }
  // A pin edit is one change: lat and lng travel together.
  if ('lat' in proposed || 'lng' in proposed) {
    proposed.lat = proposed.lat ?? edit.lat ?? live.lat;
    proposed.lng = proposed.lng ?? edit.lng ?? live.lng;
    delete (immediate as Record<string, unknown>).lat;
    delete (immediate as Record<string, unknown>).lng;
  }

  const reasons: string[] = assessMaterialChange(live, proposed as ListingContent).reasons;
  // photos that wait on the revision (R3.5) keep it open, and keep it named for them, whatever happens to the wording
  const holdsPhotos = await revisionHoldsPhotos(tx, pending);
  if (holdsPhotos) reasons.push('photos');
  // a video that waits keeps it open too, named for it (a video is reviewed like photos, whatever happens to the wording)
  const holdsVideo = await revisionHoldsVideo(tx, pending);
  if (holdsVideo) reasons.push('video');
  let revised = false;
  if ((Object.keys(proposed).length === 0 && !holdsPhotos && !holdsVideo) || reasons.length === 0) {
    if (pending) await withdrawRevisionRow(tx, pending.id, 'superseded');
  } else {
    await proposeRevision(tx, rec, { listing: proposed }, reasons, pending);
    revised = true;
  }
  return { immediate, revised };
}

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

/** One of the caller's own listings, with its pending revision. Staff read any through row security (the moderator detail view). */
export async function getListing(tx: Tx, actor: Actor, input: { id: string }): Promise<ListingDetail> {
  // permissions: n/a — owner-scoped read: row security returns only the caller's own listing (or any, for admin and moderator).
  const detail = await detailOf(tx, input.id);
  // a listing its lister deleted is gone for them (staff still read it, for the audit trail)
  if (actor.role === 'user' && detail.status === 'archived') throw new DomainError('not_found');
  return detail;
}

/** The caller's own listings, newest first. */
export async function listMyListings(
  tx: Tx,
  actor: Actor,
  input: { status?: string; q?: string; limit: number; offset: number },
): Promise<{ items: MyListing[]; has_more: boolean }> {
  // permissions: n/a — owner-scoped read: the query is bound to `owner_id = actor.id`, and a suspended user keeps reads (spec §1).
  const rows = await listOwned(tx, actor.id, { status: input.status, q: input.q, limit: input.limit + 1, offset: input.offset });
  return { items: rows.slice(0, input.limit).map(toMyListing), has_more: rows.length > input.limit };
}
