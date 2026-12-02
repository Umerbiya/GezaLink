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
