/**
 * Identity contracts — the lister's side of verification, and the public badges (S3.4, spec `listing-lifecycle.md` §3 and
 * `roles-and-permissions.md` §5, decisions D15, D17, Q5).
 *
 * Owned by the `identity` module (master plan §4, M1). The moderator's side (approve, reject, revoke, the queue) has no REST
 * endpoint: the portal's admin console calls the service from Server Actions, as for the listing moderation doors (S3.3).
 *
 * A lister uploads straight to the PRIVATE bucket: `requestEvidenceUpload` mints the object key and a presigned PUT, the client
 * uploads the bytes, then `submitVerification` sends the keys. A trust badge is derived from an approved row and nothing is
 * stored on a profile, so `getProfileBadges` reads what is true now.
 *
 * Times are ISO 8601, dates are `YYYY-MM-DD`, ids are UUIDs.
 */

import { defineEndpoint, z } from './define';

const id = z.guid();

export const verificationKind = z.enum(['phone', 'identity', 'business_license']);
export const submittableKind = z.enum(['identity', 'business_license']);
export const verificationStatus = z.enum(['submitted', 'approved', 'rejected', 'revoked']);

/** The trust badges (D17): earned by a moderator's approval, never sold. */
export const trustBadge = z.enum(['phone_verified', 'verified_owner', 'verified_agency']);
/** The status badges (D17): from a plan, a boost or activity. They never use the word "verified". */
export const statusBadge = z.enum(['pro_member', 'agency_member', 'responds_quickly', 'member_since']);

export const profileBadges = z.object({
  trust: z.array(trustBadge),
  status: z.array(statusBadge),
  /** The year the account was created, or null for a profile with no public page. */
  memberSince: z.number().int().nullable(),
});

export const verificationItem = z.object({
  id,
  kind: verificationKind,
  status: verificationStatus,
  document_type: z.string().nullable(),
  document_no: z.string().nullable(),
  name_on_document: z.string().nullable(),
  expires_on: z.string().nullable(),
  evidence_count: z.number().int(),
  submitted_at: z.string(),
  decided_at: z.string().nullable(),
  reason_code: z.string().nullable(),
  note: z.string().nullable(),
});

const SUBMIT_ERRORS = [
  'forbidden',
  'account_suspended',
  'phone_not_verified',
  'wrong_account_type',
  'invalid_document_type',
  'invalid_document_no',
  'invalid_name',
  'invalid_tin',
  'invalid_expiry',
  'expiry_required',
  'invalid_evidence_count',
  'invalid_evidence_key',
  'evidence_not_uploaded',
  'verification_pending',
  'already_verified',
] as const;

export const listMyVerifications = defineEndpoint({
  method: 'GET',
  path: '/me/verifications',
  auth: 'required',
  input: z.object({}),
  output: z.object({
    account_type: z.string().nullable(),
    phone_verified: z.boolean(),
    items: z.array(verificationItem),
    badges: profileBadges,
  }),
  errors: ['forbidden'],
  summary: "The caller's verifications (newest first) and the badges they earn now.",
});

export const requestEvidenceUpload = defineEndpoint({
  method: 'POST',
  path: '/me/verifications/uploads',
  auth: 'required',
  input: z.object({ content_type: z.string().max(60), size_bytes: z.number().int() }),
  output: z.object({ key: z.string(), upload_url: z.string(), content_type: z.string(), expires_in: z.number().int() }),
  errors: ['forbidden', 'account_suspended', 'unsupported_format', 'file_too_large'],
  summary: 'A presigned PUT into the private bucket for one evidence file (a photo or a PDF, up to 8 MB).',
});

export const submitVerification = defineEndpoint({
  method: 'POST',
  path: '/me/verifications',
  auth: 'required',
  input: z.object({
    kind: submittableKind,
    document_type: z.string().max(30),
    document_no: z.string().max(60),
    name_on_document: z.string().max(160),
    tin: z.string().max(40).nullable().optional(),
    expires_on: z.string().max(10).nullable().optional(),
    evidence_keys: z.array(z.string().max(300)).min(1).max(3),
  }),
  output: verificationItem,
  errors: [...SUBMIT_ERRORS],
  summary: 'Submit an ID (individual) or a trade licence (agency) for review. One per kind is waiting at a time.',
});

export const getProfileBadges = defineEndpoint({
  method: 'GET',
  path: '/profiles/:id/badges',
  auth: 'public',
  input: z.object({ id }),
  output: profileBadges,
  errors: [],
  summary: 'The trust and status badges of a profile that has a public page (guests may read them).',
});

// ---------------------------------------------------------------------------------------------------------------------
// The agency account for the app (S6.4). The service and the SQL doors are S3.5's (`become_agency`, `update_agency_profile`).
// ---------------------------------------------------------------------------------------------------------------------

const AGENCY_ERRORS = [
  'forbidden',
  'account_suspended',
  'invalid_business_name',
  'invalid_slug',
  'slug_taken',
  'already_agency',
  'not_agency',
  'invalid_sub_city',
  'invalid_phone',
  'invalid_website',
  'invalid_languages',
  'invalid_about',
  'invalid_media_key',
  'file_too_large',
] as const;

const agencyFields = {
  business_name: z.string().min(1).max(160),
  about_en: z.string().max(2000).nullable().optional(),
  about_am: z.string().max(2000).nullable().optional(),
  office_address: z.string().max(300).nullable().optional(),
  sub_city_id: id.nullable().optional(),
  office_phone: z.string().max(40).nullable().optional(),
  website: z.string().max(300).nullable().optional(),
  languages: z.array(z.string().max(8)).max(8).optional(),
  logo_key: z.string().max(300).nullable().optional(),
  cover_key: z.string().max(300).nullable().optional(),
};

export const myAgency = z.object({
  slug: z.string(),
  business_name: z.string(),
  about_en: z.string().nullable(),
  about_am: z.string().nullable(),
  office_address: z.string().nullable(),
  sub_city_id: id.nullable(),
  office_phone: z.string().nullable(),
  website: z.string().nullable(),
  languages: z.array(z.string()),
  logo_key: z.string().nullable(),
  cover_key: z.string().nullable(),
  license_number: z.string().nullable(),
});

export const getMyAgency = defineEndpoint({
  method: 'GET',
  path: '/me/agency',
  auth: 'required',
  input: z.object({}),
  output: z.object({ agency: myAgency.nullable() }),
  errors: [],
  summary: "The caller's own agency page, or null when they have none.",
});

export const isAgencySlugAvailable = defineEndpoint({
  method: 'GET',
  path: '/agency-slugs/:slug',
  auth: 'required',
  input: z.object({ slug: z.string().min(1).max(60) }),
  output: z.object({ available: z.boolean() }),
  errors: [],
  summary: 'Is this agency URL name free? The format is checked when the agency is created; this is the form\'s live hint.',
});

export const becomeAgency = defineEndpoint({
  method: 'POST',
  path: '/me/agency',
  auth: 'required',
  input: z.object({ ...agencyFields, slug: z.string().min(1).max(60) }),
  output: z.object({ slug: z.string() }),
  errors: [...AGENCY_ERRORS],
  summary: 'Turn the caller\'s account into an agency and create its public page, in one transaction. The licence check is the verification flow.',
});

export const updateAgency = defineEndpoint({
  method: 'PUT',
  path: '/me/agency',
  auth: 'required',
  input: z.object({ ...agencyFields }),
  output: myAgency,
  errors: [...AGENCY_ERRORS],
  summary: "Replace the caller's agency page fields.",
});

export const requestAgencyImageUpload = defineEndpoint({
  method: 'POST',
  path: '/me/agency/uploads',
  auth: 'required',
  input: z.object({ kind: z.enum(['logo', 'cover']), content_type: z.string().max(60), size_bytes: z.number().int() }),
  output: z.object({ key: z.string(), upload_url: z.string(), content_type: z.string(), expires_in: z.number().int() }),
  errors: ['forbidden', 'account_suspended', 'unsupported_format', 'file_too_large'],
  summary: 'A presigned PUT for the agency logo or cover (JPEG, PNG or WebP, up to 5 MB). Send the key back as logo_key or cover_key.',
});

export const getListingLister = defineEndpoint({
  method: 'GET',
  path: '/listings/:id/lister',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({
    lister: z
      .object({
        kind: z.enum(['agency', 'individual']),
        profile_id: id,
        name: z.string(),
        agency_slug: z.string().nullable(),
        member_since: z.number().int(),
        trust_badges: z.array(trustBadge),
        status_badges: z.array(statusBadge),
      })
      .nullable(),
  }),
  errors: [],
  summary: "The lister's public card for a listing the caller can see: an agency's business name or an individual's first name and initial, their badges and the year they joined. Never a phone or an email.",
});

/**
 * R3.1 (dec-13, AUD-004): the caller deletes their own account. Immediate (DEC-1): their listings are archived, their plan ends with no
 * refund, orders awaiting payment are cancelled (one whose receipt Finance has not decided on is left to Finance), their personal details are
 * removed and the login stops working. Invoices stay on record. **Not reversible.**
 *
 * `reauth_required` unless the caller signed in a moment ago (the app's re-authentication step IS a sign-in, which mints a fresh session).
 * A suspended member may delete their own account.
 */
export const deleteMyAccount = defineEndpoint({
  method: 'DELETE',
  path: '/me',
  auth: 'required',
  input: z.object({ reason: z.string().trim().max(500).optional() }),
  output: z.object({
    deleted: z.literal(true),
    listings_archived: z.number().int(),
    orders_cancelled: z.number().int(),
    /** Orders whose receipt Finance has not decided on: left alone. */
    orders_left_for_finance: z.number().int(),
    subscriptions_ended: z.number().int(),
  }),
  errors: ['forbidden', 'account_deleted', 'reauth_required'],
  summary: "Delete the caller's own account now: listings archived, plan ended, orders awaiting payment cancelled, personal details removed, login removed. Needs a sign-in from the last few minutes. Invoices are kept.",
});
