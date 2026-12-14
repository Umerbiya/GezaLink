/**
 * `listings` — the pure rules of the lifecycle (spec `listing-lifecycle.md` §1). No database, no `Tx`: everything here is a
 * function of its arguments, so the truth tables are unit tests.
 */

export type ListingStatus =
  | 'draft' | 'pending_payment' | 'pending_review' | 'active' | 'paused' | 'under_offer'
  | 'rented' | 'sold' | 'expired' | 'rejected' | 'removed' | 'archived';

export const LISTING_STATUSES: readonly ListingStatus[] = [
  'draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer',
  'rented', 'sold', 'expired', 'rejected', 'removed', 'archived',
];

/** No way out (the guard has no edge from these). */
export const TERMINAL_STATUSES: readonly ListingStatus[] = ['rented', 'sold', 'removed', 'archived'];

/** Visible to seekers, so an edit must not hide it while it waits for review (`listing_is_discoverable`). */
export const LIVE_STATUSES: readonly ListingStatus[] = ['active', 'under_offer'];

/**
 * A lister may change the content of a listing in these states. `pending_payment` is not one: an open order was priced for
 * the listing as submitted, so the lister cancels the submission first.
 */
export const EDITABLE_STATUSES: readonly ListingStatus[] = [
  'draft', 'pending_review', 'active', 'paused', 'under_offer', 'expired', 'rejected',
];

export const isTerminal = (s: ListingStatus): boolean => TERMINAL_STATUSES.includes(s);
export const isLive = (s: ListingStatus): boolean => LIVE_STATUSES.includes(s);

// ---------------------------------------------------------------------------------------------
// Material edits (spec §1, "Edits to a live listing")
// ---------------------------------------------------------------------------------------------

/** A price change of more than this fraction of the current price is material. */
export const MATERIAL_PRICE_CHANGE = 0.3;
/** More than this fraction of the photos replaced is material. */
export const MATERIAL_PHOTO_REPLACEMENT = 0.5;
/** A map pin that moves further than this many degrees (about 550 m) is a different location. */
export const MATERIAL_PIN_MOVE_DEGREES = 0.005;

/**
 * Share of the approved photo set that the photos added since approval make up (R3.5, DEC-2): `added` is the number of photos
 * that are not in the approved set, `approved` the size of that set. Photos taken out do not count (taking one down never shows
 * a seeker anything unreviewed), and a reorder or a new cover is no replacement. A listing with no approved photo has nothing
 * to replace, so 0.
 */
export function photosReplacedRatio(approved: number, added: number): number {
  return approved > 0 && added > 0 ? added / approved : 0;
}

export type MaterialReason = 'price_change' | 'purpose' | 'property_type' | 'location' | 'photos';

/** The listing columns an edit can carry. */
export interface ListingContent {
  title?: string;
  description?: string | null;
  price?: number | string;
  property_type?: string;
  purpose?: string;
  sub_city_id?: string;
  neighborhood?: string | null;
  lat?: number | string | null;
  lng?: number | string | null;
  is_negotiable?: boolean;
  construction_status?: string;
  agent_display_name?: string | null;
  /** `YYYY-MM-DD`: when the property can be moved into. */
  available_from?: string | null;
}

const num = (v: number | string | null | undefined): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

/**
 * Which of the edited fields are material, and why. Each reason names the fields that go into the revision (everything else in
 * the edit applies immediately). A field the edit leaves out or leaves unchanged is never material.
 *
 *   price_change   price moved by more than 30 % of the current price
 *   purpose        rent <-> sale
 *   property_type  a different type
 *   location       a different sub-city, a different neighbourhood, or a pin moved by more than ~550 m
 *   photos         more than half of the photos replaced (`photosReplacedRatio`, 0..1, computed by the media service)
 */
export function assessMaterialChange(
  current: Required<Pick<ListingContent, 'price' | 'property_type' | 'purpose' | 'sub_city_id'>> & ListingContent,
  edit: ListingContent,
  opts: { photosReplacedRatio?: number } = {},
): { reasons: MaterialReason[]; fields: Array<keyof ListingContent> } {
  const reasons: MaterialReason[] = [];
  const fields: Array<keyof ListingContent> = [];
  const mark = (reason: MaterialReason, ...names: Array<keyof ListingContent>) => {
    if (!reasons.includes(reason)) reasons.push(reason);
    for (const n of names) if (!fields.includes(n)) fields.push(n);
  };

  if (edit.price !== undefined) {
    const before = Number(current.price);
    const after = Number(edit.price);
    if (before > 0 && Math.abs(after - before) / before > MATERIAL_PRICE_CHANGE) mark('price_change', 'price');
  }
  if (edit.purpose !== undefined && edit.purpose !== current.purpose) mark('purpose', 'purpose');
  if (edit.property_type !== undefined && edit.property_type !== current.property_type) mark('property_type', 'property_type');

  if (edit.sub_city_id !== undefined && edit.sub_city_id !== current.sub_city_id) mark('location', 'sub_city_id');
  if (edit.neighborhood !== undefined && (edit.neighborhood ?? null) !== (current.neighborhood ?? null) && current.neighborhood) {
    // a first neighbourhood on a listing that had none only adds detail
    mark('location', 'neighborhood');
  }
  const pinMoved = (edited: number | string | null | undefined, now: number | string | null | undefined): boolean => {
    if (edited === undefined) return false;
    const a = num(edited);
    const b = num(now);
    if (a === null || b === null) return a !== b && b !== null; // clearing a pin is a change; setting a first one is not
    return Math.abs(a - b) > MATERIAL_PIN_MOVE_DEGREES;
  };
  if (pinMoved(edit.lat, current.lat)) mark('location', 'lat', 'lng');
  if (pinMoved(edit.lng, current.lng)) mark('location', 'lat', 'lng');

  if ((opts.photosReplacedRatio ?? 0) > MATERIAL_PHOTO_REPLACEMENT) mark('photos');
  return { reasons, fields };
}

// ---------------------------------------------------------------------------------------------
// Submit gate (the `required-fields` check of spec §2, which S3.2 moves into `checks/`)
// ---------------------------------------------------------------------------------------------

export const MIN_DESCRIPTION_CHARS = 80;
export const MIN_TITLE_CHARS = 10;
export const MAX_TITLE_CHARS = 200;
export const MIN_PHOTOS = 3;
export const MAX_PHOTOS = 20;

export type MissingField = 'title' | 'price' | 'description' | 'photos';

/** Fields that stop a submission, in the order the wizard shows them. Empty means the listing may be submitted. */
export function missingForSubmit(listing: {
  title: string;
  price: number | string;
  description: string | null | undefined;
  photoCount: number;
}): MissingField[] {
  const missing: MissingField[] = [];
  if (listing.title.trim().length < MIN_TITLE_CHARS) missing.push('title');
  if (!(Number(listing.price) > 0)) missing.push('price');
  if ((listing.description ?? '').trim().length < MIN_DESCRIPTION_CHARS) missing.push('description');
  if (listing.photoCount < MIN_PHOTOS) missing.push('photos');
  return missing;
}

// ---------------------------------------------------------------------------------------------
// Closing and rejecting
// ---------------------------------------------------------------------------------------------

/** The outcome a lister closes with: a rent listing is rented, a sale listing is sold. */
export type CloseOutcome = 'rented' | 'sold';
export const outcomeFor = (purpose: string): CloseOutcome => (purpose === 'rent' ? 'rented' : 'sold');

/** Spec §2 rejection reasons. `other` needs a note. */
export const REJECTION_REASONS = [
  'incomplete_info', 'poor_photos', 'duplicate', 'misleading_price',
  'prohibited_content', 'wrong_category', 'suspected_fraud', 'other',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

/** What `listings.rejection_reason` holds: the code, then `: note` when there is one. The lister UI maps the code to copy. */
export function formatRejection(code: string, note?: string | null): string {
  const n = note?.trim();
  return n ? `${code}: ${n}` : code;
}

export function parseRejection(stored: string | null | undefined): { code: string; note: string | null } | null {
  if (!stored) return null;
  const i = stored.indexOf(': ');
  return i === -1 ? { code: stored, note: null } : { code: stored.slice(0, i), note: stored.slice(i + 2) };
}

/** `expires_at` for a slot attached to a listing that goes live at `from`. */
export function expiryFrom(from: Date, durationDays: number): Date {
  return new Date(from.getTime() + durationDays * 24 * 60 * 60 * 1000);
}

/**
 * `expires_at` for the slot a listing holds. A slot that belongs to a subscription ends with the paid period (`endsAt`), so the
 * listing follows the plan (S4.6, spec monetization §5); every other slot is `durationDays` from `from`.
 */
export function slotExpiry(slot: { durationDays: number; endsAt?: Date | null }, from: Date): Date {
  return slot.endsAt ?? expiryFrom(from, slot.durationDays);
}

// ---------------------------------------------------------------------------------------------
// Bulk actions on the lister dashboard (S3.5)
// ---------------------------------------------------------------------------------------------

export const BULK_ACTIONS = ['pause', 'resume', 'renew', 'archive'] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];
export const BULK_LIMIT = 50;

/** The statuses a bulk action can apply to; the dashboard offers an action only when a selected row is in one of them. */
export const BULK_FROM: Record<BulkAction, readonly ListingStatus[]> = {
  pause: ['active'],
  resume: ['paused'],
  renew: ['expired'],
  archive: ['draft', 'pending_review', 'active', 'paused', 'under_offer', 'expired', 'rejected'],
};

export interface BulkResult {
  id: string;
  ok: boolean;
  /** The bare error code (`invalid_status`, `forbidden`, ...) when it did not apply. */
  code: string | null;
}
