/**
 * `identity` — verification: submit, read, and the evidence a moderator opens (spec `listing-lifecycle.md` §3, decisions D15, D17, Q5).
 *
 * Three kinds of `verifications` row:
 *
 *   phone             recorded by the OTP hook (`@Gezalink/auth`, `callbackOnVerification` -> `_record_phone_verification`); nobody
 *                     submits or reviews one, so nothing for it is in this file but the read.
 *   identity          an individual's ID, reviewed by a moderator -> Verified Owner.
 *   business_license  an agency's trade licence, reviewed by a moderator -> Verified Agency.
 *
 * What is here: the lister's side (`requestEvidenceUpload`, `submitVerification`, `listMyVerifications`) and the moderator's reads
 * (`listVerificationQueue`, `getVerificationCounts`, `getVerificationDetail`, `getEvidenceLinks`). What is in `transitions.ts`:
 * the three status doors, approve, reject and revoke (a status changes only there). Expiry is the `verification-expiry` cron
 * (`_expire_verifications`, `_remind_verification_expiry`), which has no actor and so no service function.
 *
 * Evidence is uploaded straight to the PRIVATE bucket with a presigned PUT whose key this file mints
 * (`verifications/<profile>/<uuid>.<ext>`: never taken from the client, because a presigned PUT authorises exactly the key it was
 * signed for). `storageObjectSize` (a HEAD, fail-closed, R2.3) is asked twice: when a lister submits (so a row never points at a file that
 * is not there) and again before a moderator can approve (the object could have been removed since).
 *
 * Storage is injected (`VerificationDeps`) so the service is tested without R2; the default is the real thing.
 */

import { randomUUID } from 'node:crypto';

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { deleteStorageObjects, presignStorageGet, presignStoragePut, storageObjectExists, storageObjectSize } from '../../storage';
import { checkUploadedObjects } from '../../storage/upload-size';
import { getProfileBadges, type ProfileBadges } from './badges';
import {
  findLiveApproval,
  findOpenSubmission,
  findVerification,
  hasVerifiedContact,
  myAccountFacts,
  verificationsOf,
  type VerificationRecord,
} from './queries';
import {
  ACCOUNT_TYPES_FOR_KIND,
  bestNameMatch,
  DOCUMENT_TYPES,
  EVIDENCE_CONTENT_TYPES,
  EVIDENCE_LIMITS,
  EVIDENCE_PRESIGN_TTL_SECONDS,
  EVIDENCE_VIEW_TTL_SECONDS,
  evidencePrefix,
  extensionFor,
  isEvidenceKeyOf,
  isSubmittableKind,
  MAX_EVIDENCE_BYTES,
  parseDay,
  today,
  type NameMatch,
  type SubmittableKind,
  type VerificationKind,
  type VerificationStatus,
} from './rules';

// ---------------------------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------------------------

export interface VerificationDeps {
  /** Fail-closed: any error is `false`. */
  objectExists(key: string): Promise<boolean>;
  /** Fail-closed size of a stored object (one HEAD): `null` is absent or unreadable, which a caller treats as "not uploaded" (R2.3). */
  objectSize(key: string): Promise<number | null>;
  /** Best-effort removal of an object refused for its size. */
  deleteObjects(keys: string[]): Promise<void>;
  presignPut(key: string, contentType: string, ttlSeconds: number): Promise<string>;
  /** `null` when the object cannot be signed (no private bucket configured). */
  presignGet(key: string, ttlSeconds: number): Promise<string | null>;
  now(): Date;
  uuid(): string;
}

export const defaultVerificationDeps: VerificationDeps = {
  objectExists: (key) => storageObjectExists(key),
  objectSize: (key) => storageObjectSize(key),
  deleteObjects: (keys) => deleteStorageObjects(keys),
  presignPut: (key, contentType, ttl) => presignStoragePut(key, contentType, ttl),
  presignGet: (key, ttl) => presignStorageGet(key, ttl),
  now: () => new Date(),
  uuid: () => randomUUID(),
};

// ---------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------

export interface VerificationItem {
  id: string;
  kind: VerificationKind;
  status: VerificationStatus;
  document_type: string | null;
  document_no: string | null;
  name_on_document: string | null;
  /** The end date of the document (an ID's expiry, a licence's renewal date), `YYYY-MM-DD`. */
  expires_on: string | null;
  evidence_count: number;
  submitted_at: string;
  /** When a moderator decided (approved, rejected), or revoked it; the system's expiry revocation counts. */
  decided_at: string | null;
  /** For a rejection or a revocation: why. The system's reasons are `expired` and `number_changed`. */
  reason_code: string | null;
  /** The moderator's note, shown to the lister for a rejection or a revocation only. */
  note: string | null;
}

const day = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

export function toItem(r: VerificationRecord): VerificationItem {
  const decided = r.status === 'revoked' ? (r.revoked_at ?? r.updated_at) : r.status === 'submitted' ? null : (r.reviewed_at ?? r.updated_at);
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    document_type: r.document_type,
    document_no: r.document_no,
    name_on_document: r.name_on_document,
    expires_on: day(r.expires_on),
    evidence_count: r.evidence_keys.length,
    submitted_at: r.created_at.toISOString(),
    decided_at: decided ? decided.toISOString() : null,
    reason_code: r.reason_code,
    note: r.status === 'rejected' || r.status === 'revoked' ? r.note : null,
  };
}

// ---------------------------------------------------------------------------------------------
// The lister
// ---------------------------------------------------------------------------------------------

export interface EvidenceUploadSlot {
  /** Where the bytes go. The key is the one to send back in `submitVerification`. */
  key: string;
  upload_url: string;
  content_type: string;
  expires_in: number;
}

/** A new key under the caller's own prefix for one evidence file, with the format and size checked first. */
export function newEvidenceKey(
  actor: Actor,
  input: { content_type: string; size_bytes: number },
  uuid: () => string = randomUUID,
): string {
  assertCan(actor, 'verification.submit', { ownerId: actor.id });
  if (!(EVIDENCE_CONTENT_TYPES as readonly string[]).includes(input.content_type)) throw new DomainError('unsupported_format');
  if (!(input.size_bytes > 0) || input.size_bytes > MAX_EVIDENCE_BYTES) throw new DomainError('file_too_large');
  const ext = extensionFor(input.content_type);
  if (!ext) throw new DomainError('unsupported_format');
  return `${evidencePrefix(actor.id)}${uuid()}.${ext}`;
}

/** Which of these keys are the caller's own uploads that no verification row holds: the only ones safe to delete after a refusal. */
export async function unreferencedEvidence(tx: Tx, actor: Actor, keys: string[]): Promise<string[]> {
  assertCan(actor, 'verification.submit', { ownerId: actor.id });
  const held = new Set((await verificationsOf(tx, actor.id)).flatMap((r) => r.evidence_keys));
  return keys.filter((k) => isEvidenceKeyOf(actor.id, k) && !held.has(k));
}

/**
 * A presigned PUT for one evidence file. Photos and PDFs up to 8 MB; the key is minted here, under the caller's own prefix.
 */
export async function requestEvidenceUpload(
  tx: Tx,
  actor: Actor,
  input: { content_type: string; size_bytes: number },
  deps: VerificationDeps = defaultVerificationDeps,
): Promise<EvidenceUploadSlot> {
  void tx;
  const key = newEvidenceKey(actor, input, deps.uuid);
  const upload_url = await deps.presignPut(key, input.content_type, EVIDENCE_PRESIGN_TTL_SECONDS);
  return { key, upload_url, content_type: input.content_type, expires_in: EVIDENCE_PRESIGN_TTL_SECONDS };
}

export interface SubmitVerificationInput {
  kind: SubmittableKind;
  document_type: string;
  document_no: string;
  /** The name as printed on the document (a business's registered name for a licence). */
  name_on_document: string;
  tin?: string | null;
  /** The document's end date: required for a licence (the badge ends with it), optional for an ID. `YYYY-MM-DD`. */
  expires_on?: string | null;
  evidence_keys: string[];
}

/**
 * Submits a document for review. One `submitted` row per kind at a time, and not while a live approval of the same kind exists.
 * The row is written under the lister's own session (column grants and a row-security check on the evidence keys, migration
 * `20261201220000_v2_verification_badges`), and a trigger writes the audit row.
 */
export async function submitVerification(
  tx: Tx,
  actor: Actor,
  input: SubmitVerificationInput,
  deps: VerificationDeps = defaultVerificationDeps,
): Promise<VerificationItem> {
  assertCan(actor, 'verification.submit', { ownerId: actor.id });
  if (!isSubmittableKind(input.kind)) throw new DomainError('invalid_input');

  const facts = await myAccountFacts(tx);
  if (!facts) throw new DomainError('profile_not_found');
  // `profiles.account_type` is NULL until the person first lists (or becomes an agency): that is `none`.
  if (!(ACCOUNT_TYPES_FOR_KIND[input.kind] as readonly string[]).includes(facts.account_type ?? 'none')) throw new DomainError('wrong_account_type');
  // A document from an account whose phone and email nobody confirmed is not worth a moderator's time (D15: the phone comes first).
  if (!(await hasVerifiedContact(tx, actor.id))) throw new DomainError('phone_not_verified');

  if (!DOCUMENT_TYPES[input.kind].includes(input.document_type)) throw new DomainError('invalid_document_type');
  const documentNo = input.document_no.trim();
  if (documentNo.length < 3 || documentNo.length > 40) throw new DomainError('invalid_document_no');
  const name = input.name_on_document.trim();
  if (name.length < 2 || name.length > 120) throw new DomainError('invalid_name');
  const tin = input.tin?.trim() || null;
  if (tin && (tin.length > 30 || !/^[A-Za-z0-9-]+$/.test(tin))) throw new DomainError('invalid_tin');

  const now = deps.now();
  let expiresOn: Date | null = null;
  if (input.expires_on) {
    expiresOn = parseDay(input.expires_on);
    if (!expiresOn || expiresOn.getTime() < today(now).getTime()) throw new DomainError('invalid_expiry');
  } else if (input.kind === 'business_license') {
    throw new DomainError('expiry_required');
  }

  const keys = [...new Set(input.evidence_keys)];
  const limits = EVIDENCE_LIMITS[input.kind];
  if (keys.length !== input.evidence_keys.length || keys.length < limits.min || keys.length > limits.max) {
    throw new DomainError('invalid_evidence_count');
  }
  if (!keys.every((k) => isEvidenceKeyOf(actor.id, k))) throw new DomainError('invalid_evidence_key');
  // Measured, not trusted (R2.3, AUD-030): a presigned PUT cannot cap Content-Length. An oversized file is refused and deleted.
  const stored = await checkUploadedObjects(keys, { maxBytes: MAX_EVIDENCE_BYTES, size: deps.objectSize, remove: deps.deleteObjects });
  if (stored === 'file_too_large') throw new DomainError('file_too_large');
  if (stored === 'missing') throw new DomainError('evidence_not_uploaded');

  if (await findOpenSubmission(tx, actor.id, input.kind)) throw new DomainError('verification_pending');
  if (await findLiveApproval(tx, actor.id, input.kind, now)) throw new DomainError('already_verified');

  const row = await tx.verification.create({
    data: {
      profile_id: actor.id,
      kind: input.kind,
      status: 'submitted',
      document_type: input.document_type,
      document_no: documentNo,
      name_on_document: name,
      tin,
      expires_on: expiresOn,
      evidence_keys: keys,
    },
  });
  return toItem(row);
}

export interface MyVerifications {
  account_type: string | null;
  phone_verified: boolean;
  /** Newest first, phone included. */
  items: VerificationItem[];
  badges: ProfileBadges;
}

/** The caller's own verifications and the badges they currently earn. */
export async function listMyVerifications(tx: Tx, actor: Actor): Promise<MyVerifications> {
  assertCan(actor, 'verification.submit', { ownerId: actor.id });
  const [rows, facts, badges, contactOk] = await Promise.all([
    verificationsOf(tx, actor.id),
    myAccountFacts(tx),
    getProfileBadges(tx, actor.id),
    hasVerifiedContact(tx, actor.id),
  ]);
  return {
    account_type: facts?.account_type ?? null,
    // The clients read this as "the first gate is passed" (a phone OR a verified email); the Phone verified BADGE is `badges`, unchanged.
    phone_verified: badges.trust.includes('phone_verified') || contactOk,
    items: rows.map(toItem),
    badges,
  };
}

// ---------------------------------------------------------------------------------------------
// The moderator
// ---------------------------------------------------------------------------------------------

export const VERIFICATION_TABS = ['pending', 'approved', 'rejected', 'revoked', 'expiring'] as const;
export type VerificationTab = (typeof VERIFICATION_TABS)[number];

export const VERIFICATION_PAGE_SIZE = 25;

export interface VerificationCounts {
  pending: number;
  approved: number;
  rejected: number;
  revoked: number;
  expiring: number;
}

export interface VerificationQueueRow {
  verification_id: string;
  kind: VerificationKind;
  status: VerificationStatus;
  profile_id: string;
  profile_name: string;
  account_type: string | null;
  agency_name: string | null;
  document_type: string | null;
  document_no: string | null;
  name_on_document: string | null;
  expires_on: string | null;
  evidence_count: number;
  submitted_at: string;
  decided_at: string | null;
  decided_by_name: string | null;
  reason_code: string | null;
  /** The profile had an earlier row of this kind that was rejected or revoked. */
  resubmission: boolean;
  /** How the name on the document compares with the account: the profile for an ID, the agency for a licence. */
  name_match: NameMatch;
}

export interface VerificationQueue {
  tab: VerificationTab;
  rows: VerificationQueueRow[];
  total: number;
  page: number;
  page_size: number;
}

interface QueueSqlRow {
  verification_id: string;
  kind: VerificationKind;
  status: VerificationStatus;
  profile_id: string;
  profile_name: string;
  account_type: string | null;
  agency_name: string | null;
  document_type: string | null;
  document_no: string | null;
  name_on_document: string | null;
  expires_on: Date | null;
  evidence_count: number;
  submitted_at: Date;
  decided_at: Date | null;
  decided_by_name: string | null;
  reason_code: string | null;
  resubmission: boolean;
  total: bigint | number;
}

/** The name a document is compared with: the person for an ID, the registered business (the agency's name) for a licence. */
export function nameMatchFor(kind: VerificationKind, onDocument: string | null, profileName: string | null, agencyName: string | null): NameMatch {
  return kind === 'business_license'
    ? bestNameMatch(onDocument, [{ name: agencyName, business: true }])
    : bestNameMatch(onDocument, [{ name: profileName }]);
}

function assertReviewer(actor: Actor): void {
  assertCouldAct(actor, 'verification.review');
}

export async function getVerificationCounts(tx: Tx, actor: Actor): Promise<VerificationCounts> {
  assertReviewer(actor);
  const rows = await tx.$queryRaw<VerificationCounts[]>`SELECT * FROM public.verification_tab_counts()`;
  return rows[0] ?? { pending: 0, approved: 0, rejected: 0, revoked: 0, expiring: 0 };
}

export async function listVerificationQueue(
  tx: Tx,
  actor: Actor,
  input: { tab: VerificationTab; kind?: SubmittableKind | null; page?: number },
): Promise<VerificationQueue> {
  assertReviewer(actor);
  if (!(VERIFICATION_TABS as readonly string[]).includes(input.tab)) throw new DomainError('invalid_input');
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const rows = await tx.$queryRaw<QueueSqlRow[]>`
    SELECT * FROM public.verification_queue(${input.tab}, ${input.kind ?? null}, ${VERIFICATION_PAGE_SIZE}, ${(page - 1) * VERIFICATION_PAGE_SIZE})`;
  return {
    tab: input.tab,
    rows: rows.map((r) => ({
      verification_id: r.verification_id,
      kind: r.kind,
      status: r.status,
      profile_id: r.profile_id,
      profile_name: r.profile_name,
      account_type: r.account_type,
      agency_name: r.agency_name,
      document_type: r.document_type,
      document_no: r.document_no,
      name_on_document: r.name_on_document,
      expires_on: day(r.expires_on),
      evidence_count: r.evidence_count,
      submitted_at: r.submitted_at.toISOString(),
      decided_at: r.decided_at ? r.decided_at.toISOString() : null,
      decided_by_name: r.decided_by_name,
      reason_code: r.reason_code,
      resubmission: r.resubmission,
      name_match: nameMatchFor(r.kind, r.name_on_document, r.profile_name, r.agency_name),
    })),
    total: Number(rows[0]?.total ?? 0),
    page,
    page_size: VERIFICATION_PAGE_SIZE,
  };
}

export interface EvidenceLink {
  key: string;
  /** A short-lived read URL for the private object, or null when it cannot be signed. */
  url: string | null;
  /** Whether the object is in the bucket right now (fail-closed: unknown is `false`). */
  present: boolean;
  type: 'image' | 'pdf';
}

/**
 * Read links for the evidence of one verification. Only the person it belongs to and a reviewer may ask (spec §3: "presigned
 * only to the owner and to moderators"); the links expire after ten minutes.
 */
export async function getEvidenceLinks(
  tx: Tx,
  actor: Actor,
  input: { id: string },
  deps: VerificationDeps = defaultVerificationDeps,
): Promise<EvidenceLink[]> {
  const rec = await findVerification(tx, input.id);
  if (!rec) throw new DomainError('verification_not_found');
  if (rec.profile_id === actor.id) assertCan(actor, 'verification.submit', { ownerId: rec.profile_id });
  else assertCan(actor, 'verification.review', { ownerId: rec.profile_id });
  return linksFor(rec, deps);
}

async function linksFor(rec: VerificationRecord, deps: VerificationDeps): Promise<EvidenceLink[]> {
  return Promise.all(
    rec.evidence_keys.map(async (key) => {
      const [present, url] = await Promise.all([deps.objectExists(key), deps.presignGet(key, EVIDENCE_VIEW_TTL_SECONDS)]);
      return { key, url, present, type: key.toLowerCase().endsWith('.pdf') ? ('pdf' as const) : ('image' as const) };
    }),
  );
}

export interface VerificationSubject {
  profile_id: string;
  full_name: string;
  account_type: string | null;
  profile_status: string;
  member_since: string;
  agency_name: string | null;
  agency_license_number: string | null;
  phone_verified: boolean;
  trust_badges: string[];
  listings_live: number;
}

export interface VerificationDetail {
  verification: VerificationItem & { tin: string | null };
  subject: VerificationSubject;
  /** Every verification this profile has had, newest first. */
  history: VerificationItem[];
  evidence: EvidenceLink[];
  name_match: NameMatch;
}

interface SubjectSqlRow {
  profile_id: string;
  full_name: string;
  account_type: string | null;
  profile_status: string;
  member_since: Date;
  agency_name: string | null;
  agency_license_number: string | null;
  phone_verified: boolean;
  trust_badges: string[] | null;
  listings_live: number;
}

export async function getVerificationDetail(
  tx: Tx,
  actor: Actor,
  input: { id: string },
  deps: VerificationDeps = defaultVerificationDeps,
): Promise<VerificationDetail> {
  assertReviewer(actor);
  const rec = await findVerification(tx, input.id);
  if (!rec) throw new DomainError('verification_not_found');
  assertCan(actor, 'verification.review', { ownerId: rec.profile_id });

  const [subjectRows, history, evidence] = await Promise.all([
    tx.$queryRaw<SubjectSqlRow[]>`SELECT * FROM public.verification_subject(${rec.id}::uuid)`,
    verificationsOf(tx, rec.profile_id),
    linksFor(rec, deps),
  ]);
  const s = subjectRows[0];
  if (!s) throw new DomainError('verification_not_found');
  const subject: VerificationSubject = {
    profile_id: s.profile_id,
    full_name: s.full_name,
    account_type: s.account_type,
    profile_status: s.profile_status,
    member_since: s.member_since.toISOString(),
    agency_name: s.agency_name,
    agency_license_number: s.agency_license_number,
    phone_verified: s.phone_verified,
    trust_badges: s.trust_badges ?? [],
    listings_live: s.listings_live,
  };
  return {
    verification: { ...toItem(rec), tin: rec.tin },
    subject,
    history: history.map(toItem),
    evidence,
    name_match: nameMatchFor(rec.kind, rec.name_on_document, subject.full_name, subject.agency_name),
  };
}
