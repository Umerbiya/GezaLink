/**
 * Listings contracts — the lister's side of the lifecycle (S3.1, spec `listing-lifecycle.md` §1).
 *
 * Owned by the `listings` module (master plan §4, M2). Every endpoint needs a signed-in caller; who may do what is decided by
 * `PERMISSION_MATRIX` in the service, not here (`docs/architecture/permission-matrix.md`). Moderator doors (approve, reject,
 * remove, apply a revision) have no REST endpoint: the admin console calls the service from the portal (S3.3).
 *
 * The `owner_*` RPCs these supersede (`/v1/owner/listings/*`, `/v1/owner/media/*`) stay registered for shipped mobile builds
 * until the compatibility window ends (master plan §8); both paths reach the same tables.
 *
 * Money is a decimal string (`"25000.00"`), times are ISO 8601, ids are UUIDs.
 */

import { orderStatus } from './billing';
import { defineEndpoint, z } from './define';

// ---------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------

export const listingStatus = z.enum([
  'draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer',
  'rented', 'sold', 'expired', 'rejected', 'removed', 'archived',
]);
const propertyType = z.enum(['house', 'apartment', 'condo', 'commercial', 'land']);
const purpose = z.enum(['sale', 'rent']);
const constructionStatus = z.enum(['off_plan', 'under_construction', 'ready_to_move']);

/** `z.guid()`, not `z.uuid()`: see `locations.ts`. */
const id = z.guid();

/** Which fields a create or edit may carry, besides the ones a create requires. Every optional field can be left out. */
const content = {
  description: z.string().max(5000).nullable().optional(),
  neighborhood: z.string().max(120).nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  is_negotiable: z.boolean().optional(),
  construction_status: constructionStatus.optional(),
  agent_display_name: z.string().max(120).nullable().optional(),
  /** `YYYY-MM-DD`, up to two years ahead (the service answers `invalid_date` past that). `null` clears it. */
  available_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
};

const metadata = {
  bedrooms: z.number().int().min(0).max(50).optional(),
  bathrooms: z.number().int().min(0).max(50).optional(),
  kitchens: z.number().int().min(0).max(50).nullable().optional(),
  area_sqm: z.number().min(0).max(1_000_000).nullable().optional(),
  floor_count: z.number().int().min(-3).max(200).optional(),
  is_furnished: z.boolean().optional(),
  woreda: z.string().max(120).nullable().optional(),
  has_parking: z.boolean().optional(),
  has_generator: z.boolean().optional(),
  has_water_tank: z.boolean().optional(),
  has_elevator: z.boolean().optional(),
  has_security_guard: z.boolean().optional(),
  has_balcony_terrace: z.boolean().optional(),
  nearby_schools: z.array(z.string().max(120)).max(20).nullable().optional(),
  nearby_hospitals: z.array(z.string().max(120)).max(20).nullable().optional(),
  nearby_markets: z.array(z.string().max(120)).max(20).nullable().optional(),
};

// ---------------------------------------------------------------------------------------------
// Output shapes
// ---------------------------------------------------------------------------------------------

const metadataRow = z.object({
  bedrooms: z.number(),
  bathrooms: z.number(),
  kitchens: z.number().nullable(),
  area_sqm: z.string().nullable(),
  floor_count: z.number(),
  is_furnished: z.boolean(),
  woreda: z.string().nullable(),
  has_parking: z.boolean(),
  has_generator: z.boolean(),
  has_water_tank: z.boolean(),
  has_elevator: z.boolean(),
  has_security_guard: z.boolean(),
  has_balcony_terrace: z.boolean(),
  nearby_schools: z.array(z.string()),
  nearby_hospitals: z.array(z.string()),
  nearby_markets: z.array(z.string()),
});

const pendingRevision = z.object({
  id,
  reasons: z.array(z.string()),
  /** The waiting fields, by column name: `{ listing: { price: 90000, purpose: 'sale' } }`. */
  changes: z.object({ listing: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional() }),
  created_at: z.string(),
});

/** One listing, as its lister sees it. `pending_revision` is a material edit still waiting for a moderator. */
export const listingDetail = z.object({
  id,
  reference_number: z.string(),
  owner_id: id,
  status: listingStatus,
  title: z.string(),
  description: z.string().nullable(),
  price: z.string(),
  property_type: propertyType,
  purpose,
  sub_city_id: id,
  neighborhood: z.string().nullable(),
  lat: z.string().nullable(),
  lng: z.string().nullable(),
  is_negotiable: z.boolean(),
  construction_status: constructionStatus,
  agent_display_name: z.string().nullable(),
  /** `YYYY-MM-DD`, or null when the lister did not say. */
  available_from: z.string().nullable(),
  rejection_reason: z.string().nullable(),
  published_at: z.string().nullable(),
  ranked_at: z.string().nullable(),
  expires_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  metadata: metadataRow.nullable(),
  pending_revision: pendingRevision.nullable(),
});

export const myListingRow = z.object({
  id,
  reference_number: z.string(),
  title: z.string(),
  price: z.string(),
  purpose,
  property_type: propertyType,
  status: listingStatus,
  sub_city_id: id,
  subcity_name: z.string().nullable(),
  city_name: z.string().nullable(),
  rejection_reason: z.string().nullable(),
  published_at: z.string().nullable(),
  expires_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  cover_url: z.string().nullable(),
  photo_count: z.number(),
  pending_revision_id: id.nullable(),
});

/** How many of the six automated checks passed, warned and failed (spec §2). */
export const checkSummary = z.object({ pass: z.number(), warn: z.number(), fail: z.number() });

/**
 * Where a listing is after a door: the new status and the dates the door set. The doors that put a listing into review
 * (submit, resubmit, renew) also say how the automated checks came out and whether the listing went straight to `active`.
 */
export const doorResult = z.object({
  id,
  status: listingStatus,
  published_at: z.string().nullable(),
  expires_at: z.string().nullable(),
  auto_published: z.boolean().optional(),
  checks: checkSummary.optional(),
  /** Set when the door opened a posting-fee order (S4.4): the listing is `pending_payment` and this is what to pay. */
  order: z.object({ id, reference: z.string(), status: orderStatus, total: z.string(), currency: z.string(), expires_at: z.string() }).optional(),
});

/** The price of one duration of the posting fee (S4.4), VAT-inclusive ETB. */
export const postingFeeOption = z.object({
  product_id: id,
  price_id: id,
  duration_days: z.number().int(),
  name_en: z.string(),
  name_am: z.string(),
  currency: z.literal('ETB'),
  total: z.string(),
  vat_amount: z.string(),
  subtotal: z.string(),
});

/**
 * What step 7, "Review & publish", shows (S4.4): the stock that covers the listing, the free window, a price per duration, or the
 * order already waiting. `kind` is which door the button takes (submit, resubmit after a rejection, renew after expiry).
 */
export const submitPlan = z.object({
  listing_id: id,
  status: listingStatus,
  kind: z.enum(['submit', 'resubmit', 'renew']),
  mode: z.enum(['slot', 'free_window', 'payment', 'awaiting_payment']),
  source: z.enum(['order', 'subscription', 'grant', 'migration', 'credit']).nullable(),
  duration_days: z.number().int().nullable(),
  options: z.array(postingFeeOption),
  order: z.object({ id, reference: z.string(), status: orderStatus, total: z.string(), currency: z.string(), expires_at: z.string() }).nullable(),
});

export const checkName = z.enum([
  'required_fields', 'text_policy', 'duplicate_photos', 'duplicate_listing', 'price_sanity', 'image_quality',
]);

/**
 * One run of the six checks. `details` is what the lister may see (which fields are missing, the text to strip, how many
 * photos are duplicates); it never names another owner's listing. `run_id` is null for a dry run.
 */
export const checkReport = z.object({
  run_id: id.nullable(),
  trigger: z.string().nullable(),
  created_at: z.string().nullable(),
  results: z.array(z.object({ check: checkName, status: z.enum(['pass', 'warn', 'fail']), details: z.record(z.string(), z.unknown()) })),
  summary: checkSummary,
});

export const mediaItem = z.object({
  id,
  storage_url: z.string(),
  is_primary: z.boolean(),
  sort_order: z.number(),
  media_type: z.enum(['image', 'video']),
  status: z.enum(['pending', 'ready', 'failed']),
  /** The row waits for a moderator (the video of a published listing, or photos past the replacement threshold): seekers do not see it. */
  awaiting_review: z.boolean(),
  created_at: z.string(),
});

// Codes the create and edit endpoints raise. They are the codes the SQL RPCs already raised, so both apps' copy maps know them.
const WRITE_ERRORS = [
  'forbidden', 'account_suspended', 'invalid_title', 'invalid_price', 'invalid_sub_city', 'invalid_coordinates', 'invalid_date',
] as const;

// ---------------------------------------------------------------------------------------------
// Create, edit, read
// ---------------------------------------------------------------------------------------------

export const create = defineEndpoint({
  method: 'POST',
  path: '/listings',
  auth: 'required',
  input: z.object({
    title: z.string().max(200),
    price: z.number(),
    property_type: propertyType,
    purpose,
    sub_city_id: id,
    ...content,
    ...metadata,
  }),
  output: listingDetail,
  errors: WRITE_ERRORS,
  summary: 'Create a draft listing.',
});

export const update = defineEndpoint({
  method: 'PATCH',
  path: '/listings/:id',
  auth: 'required',
  input: z.object({
    id,
    title: z.string().max(200).optional(),
    price: z.number().optional(),
    property_type: propertyType.optional(),
    purpose: purpose.optional(),
    sub_city_id: id.optional(),
    ...content,
    ...metadata,
  }),
  output: listingDetail,
  errors: [...WRITE_ERRORS, 'not_found', 'invalid_status', 'text_policy_violation'],
  summary: 'Edit a listing. On a live listing a material change waits for a moderator and the old version stays visible.',
});

/**
 * The wizard's autosave (S3.5 on the web, S3.6 in the app): creates a draft, or fills in a draft or rejected listing, as the
 * lister goes. Every field is optional because a draft in progress is half empty; the first save (no `id`) needs the three
 * fields the row cannot exist without. `submit` is what insists on the rest.
 */
export const saveDraft = defineEndpoint({
  method: 'POST',
  path: '/listings/draft',
  auth: 'required',
  input: z.object({
    id: id.optional(),
    title: z.string().max(200).optional(),
    price: z.number().optional(),
    property_type: propertyType.optional(),
    purpose: purpose.optional(),
    sub_city_id: id.optional(),
    ...content,
    ...metadata,
  }),
  output: listingDetail,
  errors: [...WRITE_ERRORS, 'not_found', 'invalid_status'],
  summary: 'Save a draft as the lister fills the wizard in: creates it on the first call, then updates it (draft or rejected only).',
});

export const listMine = defineEndpoint({
  method: 'GET',
  path: '/me/listings',
  auth: 'required',
  input: z.object({
    status: listingStatus.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({ items: z.array(myListingRow), has_more: z.boolean() }),
  errors: [],
  summary: "The caller's own listings, newest first.",
});

export const getMine = defineEndpoint({
  method: 'GET',
  path: '/me/listings/:id',
  auth: 'required',
  input: z.object({ id }),
  output: listingDetail,
  errors: ['not_found'],
  summary: "One of the caller's listings, with its pending revision.",
});

export const getChecks = defineEndpoint({
  method: 'GET',
  path: '/me/listings/:id/checks',
  auth: 'required',
  input: z.object({ id }),
  output: checkReport,
  errors: ['not_found'],
  summary: "The newest recorded run of the automated checks on the caller's listing (empty when it has none).",
});

export const previewChecks = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/checks',
  auth: 'required',
  input: z.object({ id }),
  output: checkReport,
  errors: ['not_found'],
  summary: 'Run the automated checks on the listing as it stands, without recording them (the wizard review step).',
});

// ---------------------------------------------------------------------------------------------
// Status doors
// ---------------------------------------------------------------------------------------------

const DOOR_ERRORS = ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] as const;
const idOnly = z.object({ id });

/** What the posting-fee flow adds to a submit or a renewal (S4.4): the duration picked, and what can go wrong opening the order. */
const POSTING_ERRORS = [
  'duration_required', 'invalid_duration', 'posting_fee_unavailable', 'product_not_found', 'product_not_available', 'price_not_set',
  'reference_exhausted',
] as const;
const durationInput = z.object({ id, duration_days: z.number().int().min(1).max(365).nullable().optional() });

export const submit = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/submit',
  auth: 'required',
  input: durationInput,
  output: doorResult,
  errors: [...DOOR_ERRORS, 'phone_not_verified', 'incomplete_listing', ...POSTING_ERRORS],
  summary:
    'Submit a draft or rejected listing for review (resubmit is the same call). With billing on and no slot in stock it opens a posting-fee order for duration_days and the listing waits in pending_payment.',
});

export const getSubmitPlan = defineEndpoint({
  method: 'GET',
  path: '/listings/:id/submit-plan',
  auth: 'required',
  input: idOnly,
  output: submitPlan,
  errors: DOOR_ERRORS,
  summary: 'What submitting or renewing this listing would use or cost: a slot, the free window, a price per duration, or the order already waiting. Spends nothing.',
});

export const cancelSubmission = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/cancel-submission',
  auth: 'required',
  input: idOnly,
  output: doorResult,
  errors: [...DOOR_ERRORS, 'payment_under_review'],
  summary: 'Take a listing awaiting payment back to draft, cancelling its open order. Refused once a receipt is with Finance.',
});

export const pause = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/pause',
  auth: 'required',
  input: idOnly,
  output: doorResult,
  errors: DOOR_ERRORS,
  summary: 'Hide an active listing from search. The slot clock keeps running.',
});

export const resume = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/resume',
  auth: 'required',
  input: idOnly,
  output: doorResult,
  errors: DOOR_ERRORS,
  summary: 'Put a paused listing back in search.',
});

export const close = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/close',
  auth: 'required',
  input: z.object({ id, outcome: z.enum(['rented', 'sold']) }),
  output: doorResult,
  errors: [...DOOR_ERRORS, 'invalid_outcome'],
  summary: 'Close a listing as rented (rent) or sold (sale).',
});

export const reopen = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/reopen',
  auth: 'required',
  input: idOnly,
  output: doorResult,
  errors: DOOR_ERRORS,
  summary: 'Put a listing that is under offer back to active.',
});

export const renew = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/renew',
  auth: 'required',
  input: durationInput,
  output: doorResult,
  errors: [...DOOR_ERRORS, 'phone_not_verified', ...POSTING_ERRORS],
  summary:
    'Renew an expired listing with a new slot. Unchanged content goes straight back to active. With billing on and no slot in stock it opens a posting-fee order for duration_days.',
});

export const archive = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/archive',
  auth: 'required',
  input: idOnly,
  output: doorResult,
  errors: DOOR_ERRORS,
  summary: 'Delete a listing. It cannot come back.',
});

// ---------------------------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------------------------

const MEDIA_ERRORS = ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found'] as const;

export const listMedia = defineEndpoint({
  method: 'GET',
  path: '/listings/:id/media',
  auth: 'required',
  input: idOnly,
  output: z.array(mediaItem),
  errors: ['not_found'],
  summary: "A listing's photos and video, cover first.",
});

export const addMedia = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/media',
  auth: 'required',
  input: z.object({
    id,
    storage_url: z.string().min(1).max(512),
    is_primary: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(1000).optional(),
  }),
  output: mediaItem,
  errors: [...MEDIA_ERRORS, 'invalid_media_key', 'too_many_photos'],
  summary: 'Attach an uploaded photo (an object key under listings/<id>/).',
});

export const setMediaOrder = defineEndpoint({
  method: 'PUT',
  path: '/listings/:id/media/order',
  auth: 'required',
  input: z.object({ id, ids: z.array(id).min(1).max(40) }),
  output: z.array(mediaItem),
  errors: MEDIA_ERRORS,
  summary: 'Set the display order of the photos.',
});

export const setPrimaryMedia = defineEndpoint({
  method: 'PUT',
  path: '/listings/:id/media/:media_id/primary',
  auth: 'required',
  input: z.object({ id, media_id: id }),
  output: z.array(mediaItem),
  errors: MEDIA_ERRORS,
  summary: 'Make one photo the cover.',
});

export const deleteMedia = defineEndpoint({
  method: 'DELETE',
  path: '/listings/:id/media/:media_id',
  auth: 'required',
  input: z.object({ id, media_id: id }),
  output: z.object({ id }),
  errors: MEDIA_ERRORS,
  summary: 'Delete a photo or the video.',
});

export const requestVideo = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/video',
  auth: 'required',
  input: z.object({ id, content_type: z.string().max(60), size_bytes: z.number().int() }),
  output: z.object({ media_id: id, object_key: z.string(), content_type: z.string() }),
  errors: [...MEDIA_ERRORS, 'unsupported_format', 'file_too_large', 'video_already_exists'],
  summary: "Reserve a video slot; upload through /v1/media/video/presign, then /v1/media/video/confirm. On a published listing the video waits for review beside the live one, which stays until a moderator approves the replacement.",
});
