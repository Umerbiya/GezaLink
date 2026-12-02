/**
 * `identity` — the pure rules of verification (spec `listing-lifecycle.md` §3, decisions D15, D17, Q5).
 *
 * No database and no storage in this file, so every rule here has a table test (`rules.test.ts`).
 */

export const VERIFICATION_KINDS = ['phone', 'identity', 'business_license'] as const;
export type VerificationKind = (typeof VERIFICATION_KINDS)[number];

/** The kinds a person can submit. `phone` is recorded by the OTP hook and never submitted or reviewed. */
export const SUBMITTABLE_KINDS = ['identity', 'business_license'] as const;
export type SubmittableKind = (typeof SUBMITTABLE_KINDS)[number];

export type VerificationStatus = 'submitted' | 'approved' | 'rejected' | 'revoked';

export type AccountType = 'individual' | 'agency' | 'none';

/** Which account types may submit which kind (spec §3 "Who"): an ID for an individual, a trade licence for an agency. */
export const ACCOUNT_TYPES_FOR_KIND: Record<SubmittableKind, readonly AccountType[]> = {
  // `none` is a person who has not listed yet (`ensure_lister_account` makes them an individual at their first listing); they may
  // verify first.
  identity: ['individual', 'none'],
  business_license: ['agency'],
};

/** Decision Q5: the ID documents accepted for Verified Owner, and the one document of a Verified Agency. */
export const DOCUMENT_TYPES: Record<SubmittableKind, readonly string[]> = {
  identity: ['national_id', 'fayda', 'passport', 'driving_licence'],
  business_license: ['trade_license'],
};

/** Evidence photos per submission: identity is front, back and an optional selfie; a licence is one or two pages. */
export const EVIDENCE_LIMITS: Record<SubmittableKind, { min: number; max: number }> = {
  identity: { min: 1, max: 3 },
  business_license: { min: 1, max: 2 },
};

export const EVIDENCE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export const MAX_EVIDENCE_BYTES = 8 * 1024 * 1024;
export const EVIDENCE_PRESIGN_TTL_SECONDS = 300;
export const EVIDENCE_VIEW_TTL_SECONDS = 600;

/** Spec §3: documents are deleted 90 days after a rejection or a revocation. Approved evidence is kept. */
export const EVIDENCE_RETENTION_DAYS = 90;
/** Spec §3: a licence renewal reminder at T-30d, and (this phase) a second at T-7d. */
export const REMINDER_DAYS = [30, 7] as const;

export const REJECTION_REASONS = [
  'unreadable',
  'document_mismatch',
  'name_mismatch',
  'expired_document',
  'document_not_accepted',
  'suspected_fraud',
  'other',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const REVOCATION_REASONS = [
  'document_invalid',
  'suspected_fraud',
  'licence_lapsed',
  'details_changed',
  'requested_by_user',
  'other',
] as const;
export type RevocationReason = (typeof REVOCATION_REASONS)[number];

/** Written by the system, never chosen by a moderator: an expiry revocation, and a phone number that changed. */
export const SYSTEM_REASONS = ['expired', 'number_changed'] as const;

export function isSubmittableKind(value: unknown): value is SubmittableKind {
  return (SUBMITTABLE_KINDS as readonly unknown[]).includes(value);
}

/** The object-key prefix every evidence file of `profileId` must sit under (the row-security check repeats it in SQL). */
export function evidencePrefix(profileId: string): string {
  return `verifications/${profileId}/`;
}

/** Is `key` an evidence key of this profile: right prefix, no path tricks, one plain file name. */
export function isEvidenceKeyOf(profileId: string, key: string): boolean {
  if (!key.startsWith(evidencePrefix(profileId))) return false;
  const rest = key.slice(evidencePrefix(profileId).length);
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(rest) && !rest.includes('..');
}

const EXT_FOR_TYPE: Record<(typeof EVIDENCE_CONTENT_TYPES)[number], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export function extensionFor(contentType: string): string | null {
  return (EXT_FOR_TYPE as Record<string, string>)[contentType] ?? null;
}

// ---------------------------------------------------------------------------------------------
// Name match
// ---------------------------------------------------------------------------------------------

export type NameMatch = 'match' | 'partial' | 'mismatch' | 'unknown';

/** Lower case, accents and punctuation gone, runs of space collapsed. Ethiopic letters are kept as they are. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Business suffixes that decide nothing: "Abebe Real Estate PLC" and "Abebe Real Estate" are the same registered name. */
const BUSINESS_NOISE = new Set(['plc', 'p', 'l', 'c', 'pvt', 'ltd', 'llc', 'inc', 'sc', 'share', 'company', 'co', 'private', 'limited']);

function tokens(name: string, dropBusinessNoise: boolean): string[] {
  const all = normalizeName(name).split(' ').filter(Boolean);
  return dropBusinessNoise ? all.filter((t) => !BUSINESS_NOISE.has(t)) : all;
}

/**
 * How the name on the document compares with the name on the account. What a moderator reads beside the two names, never
 * what decides: `match` is the same words in any order (Ethiopian names are written in more than one order), `partial` is
 * a shared name with the rest different (a missing grandfather's name, an initial), `mismatch` shares nothing.
 * `unknown` means one side is empty.
 */
export function compareNames(onDocument: string | null | undefined, onAccount: string | null | undefined, opts: { business?: boolean } = {}): NameMatch {
  const a = tokens(onDocument ?? '', opts.business === true);
  const b = tokens(onAccount ?? '', opts.business === true);
  if (a.length === 0 || b.length === 0) return 'unknown';
  const setA = new Set(a);
  const setB = new Set(b);
  const shared = [...setA].filter((t) => setB.has(t)).length;
  if (shared === 0) return 'mismatch';
  if (shared === setA.size && shared === setB.size) return 'match';
  return 'partial';
}

/** The best result against several candidate names (the profile name and the agency name). */
export function bestNameMatch(onDocument: string | null | undefined, candidates: ReadonlyArray<{ name: string | null | undefined; business?: boolean }>): NameMatch {
  const order: NameMatch[] = ['match', 'partial', 'mismatch', 'unknown'];
  let best: NameMatch = 'unknown';
  for (const c of candidates) {
    const r = compareNames(onDocument, c.name, { business: c.business });
    if (order.indexOf(r) < order.indexOf(best)) best = r;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------------

/** `YYYY-MM-DD` as a UTC calendar day, or null for anything else (a real date: 2026-02-31 is refused). */
export function parseDay(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : d;
}

export function today(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Whole days from `now` to the end date, negative once it has passed. */
export function daysUntil(day: Date, now: Date = new Date()): number {
  return Math.round((day.getTime() - today(now).getTime()) / 86_400_000);
}

// ---------------------------------------------------------------------------------------------
// Agency page (S3.5)
// ---------------------------------------------------------------------------------------------

export const AGENCY_LANGUAGES = ['en', 'am', 'om', 'ti', 'so', 'aa'] as const;
export type AgencyLanguage = (typeof AGENCY_LANGUAGES)[number];
export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MIN_SLUG = 3;
export const MAX_SLUG = 60;

/**
 * A URL slug from a business name: Latin letters and digits, hyphen-separated. A name with none of them (Amharic script only)
 * has no Latin form to derive, so the result is empty and the form asks the person to type one.
 */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
}

export function isValidSlug(slug: string): boolean {
  return slug.length >= MIN_SLUG && slug.length <= MAX_SLUG && SLUG_PATTERN.test(slug);
}
