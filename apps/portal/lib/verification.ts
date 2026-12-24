/**
 * What a member may submit for verification on the web (dec-23 3.2). Client components cannot import the server, so this restates
 * `packages/api/src/modules/identity/rules.ts` (as the app's `lib/verification.ts` does); `verification.test.ts` holds it to
 * `packages/core-sdk/src/__fixtures__/verification-rules.json`. The server still decides every submission.
 */

export type SubmittableKind = 'identity' | 'business_license';

export const SUBMITTABLE_KINDS: readonly SubmittableKind[] = ['identity', 'business_license'];

/** Decision Q5: the ID documents accepted for Verified Owner, and the one document of a Verified Agency. */
export const DOCUMENT_TYPES: Record<SubmittableKind, readonly string[]> = {
  identity: ['national_id', 'fayda', 'passport', 'driving_licence'],
  business_license: ['trade_license'],
};

/** Photos per submission: an ID is front, back and an optional selfie; a licence is one or two pages. */
export const EVIDENCE_LIMITS: Record<SubmittableKind, { min: number; max: number }> = {
  identity: { min: 1, max: 3 },
  business_license: { min: 1, max: 2 },
};

export const ACCOUNT_TYPES_FOR_KIND: Record<SubmittableKind, readonly string[]> = {
  identity: ['individual', 'none'],
  business_license: ['agency'],
};

export const MAX_EVIDENCE_BYTES = 8 * 1024 * 1024;

export const isSubmittableKind = (v: unknown): v is SubmittableKind => v === 'identity' || v === 'business_license';

/** May an account of this type submit this kind? (`null` is an account the server could not read: let the server decide.) */
export function canSubmitKind(kind: SubmittableKind, accountType: string | null): boolean {
  return accountType === null || ACCOUNT_TYPES_FOR_KIND[kind].includes(accountType);
}

export type VerificationField = 'document_type' | 'document_no' | 'name' | 'tin' | 'expires_on' | 'evidence';
export type VerificationFieldError =
  | 'required' | 'documentNoShort' | 'documentNoLong' | 'nameShort' | 'nameLong' | 'tin' | 'date' | 'datePast' | 'photosFew';

export interface VerificationForm {
  kind: SubmittableKind;
  document_type: string;
  document_no: string;
  name: string;
  tin: string;
  /** `YYYY-MM-DD` or empty. */
  expires_on: string;
  evidenceCount: number;
}

/** `YYYY-MM-DD` to a UTC midnight, or `null` for anything that is not a real calendar day. */
export function parseDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : d;
}

/** The problems that stop "Submit", keyed by field. The limits are the service's (`submitVerification`); empty means ready. */
export function validateVerification(f: VerificationForm, today: Date = new Date()): Partial<Record<VerificationField, VerificationFieldError>> {
  const e: Partial<Record<VerificationField, VerificationFieldError>> = {};
  if (!DOCUMENT_TYPES[f.kind].includes(f.document_type)) e.document_type = 'required';

  const no = f.document_no.trim().length;
  if (no === 0) e.document_no = 'required';
  else if (no < 3) e.document_no = 'documentNoShort';
  else if (no > 40) e.document_no = 'documentNoLong';

  const name = f.name.trim().length;
  if (name === 0) e.name = 'required';
  else if (name < 2) e.name = 'nameShort';
  else if (name > 120) e.name = 'nameLong';

  const tin = f.tin.trim();
  if (tin !== '' && (tin.length > 30 || !/^[A-Za-z0-9-]+$/.test(tin))) e.tin = 'tin';

  if (f.expires_on.trim() === '') {
    if (f.kind === 'business_license') e.expires_on = 'required';
  } else {
    const day = parseDay(f.expires_on.trim());
    const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    if (!day) e.expires_on = 'date';
    else if (day.getTime() < midnight) e.expires_on = 'datePast';
  }

  const { min, max } = EVIDENCE_LIMITS[f.kind];
  if (f.evidenceCount < min || f.evidenceCount > max) e.evidence = 'photosFew';
  return e;
}

/** May the form for this kind be offered now? `status` is the newest row of the kind, or `none`. */
export function canSubmit(kind: SubmittableKind, s: { accountType: string | null; contactVerified: boolean; status: string }): boolean {
  return canSubmitKind(kind, s.accountType ?? 'none') && s.contactVerified && s.status !== 'submitted' && s.status !== 'approved';
}

export const EVIDENCE_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
