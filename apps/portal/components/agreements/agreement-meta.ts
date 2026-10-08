/**
 * Shared vocabulary and pure helpers for Agreement capture (stage-3.md Phase 3.5,
 * D10): the labels, the draft-validation rule, and the serial normalizer, with no
 * React and no server imports so the capture screen, the custodian's forms panel
 * and the close picker all say the same thing and one test pins it.
 *
 * The step *order* lives in `@Gezalink/api/domain/agreement-steps` (the server and
 * the screen must agree on it); this file is only what the screen adds.
 */

import type { AgreementStatus } from '@Gezalink/database';

export const AGREEMENT_STATUS_LABEL: Record<AgreementStatus, string> = {
  draft: 'Draft',
  filled: 'Details filled',
  tenant_signed: 'Tenant signed',
  owner_signed: 'Owner signed',
  photo_uploaded: 'Form photographed',
  verified: 'Verified',
};

/** The five steps as the stepper shows them (`verified` is finance's, not a capture step). */
export const CAPTURE_STEPS = [
  { key: 'draft', label: 'Details' },
  { key: 'tenant_signed', label: 'Tenant signs' },
  { key: 'owner_signed', label: 'Owner signs' },
  { key: 'photo_uploaded', label: 'Photo + code' },
] as const;

/** How far along the stepper an agreement is: 0 = nothing recorded, 4 = photographed. */
export function stepProgress(status: AgreementStatus | null): number {
  switch (status) {
    case null:
    case 'draft':
      return 0;
    case 'filled':
      return 1;
    case 'tenant_signed':
      return 2;
    case 'owner_signed':
      return 3;
    default:
      return 4;
  }
}

export const CODE_STATUS_LABEL: Record<string, string> = {
  issued: 'In stock',
  allocated_to_actor: 'Held by you',
  bound_to_agreement: 'On a photographed form',
  consumed_on_deal: 'Used on a deal',
  voided: 'Voided',
};

export interface DraftFields {
  ownerName: string;
  ownerPhone: string;
  tenantName: string;
  tenantPhone: string;
  agreedAmount: string;
  leasePeriodMonths: string;
  otherTerms: string;
}

export const EMPTY_DRAFT: DraftFields = {
  ownerName: '',
  ownerPhone: '',
  tenantName: '',
  tenantPhone: '',
  agreedAmount: '',
  leasePeriodMonths: '',
  otherTerms: '',
};

/**
 * The five fields whose presence moves the SQL's status `draft → filled` and
 * records the `contact_exchanged` event: the moment GezaLink's anti-leakage
 * protection ends. Mirrors `save_agreement_draft`'s `v_filled`, so the screen can
 * warn before the save that does it.
 */
export function isFilled(f: DraftFields): boolean {
  return [f.ownerName, f.ownerPhone, f.tenantName, f.tenantPhone, f.agreedAmount].every((v) => v.trim().length > 0);
}

const PHONE = /^\+?[0-9][0-9\s-]{6,17}$/;

export type DraftErrors = Partial<Record<keyof DraftFields, string>>;

/** What the form can check before the server does. A blank field is allowed — a draft may be partial. */
export function validateDraft(f: DraftFields): DraftErrors {
  const errors: DraftErrors = {};
  if (f.ownerPhone.trim() && !PHONE.test(f.ownerPhone.trim())) errors.ownerPhone = 'That does not look like a phone number.';
  if (f.tenantPhone.trim() && !PHONE.test(f.tenantPhone.trim())) errors.tenantPhone = 'That does not look like a phone number.';
  if (f.agreedAmount.trim()) {
    const n = Number(f.agreedAmount.replace(/,/g, ''));
    if (!Number.isFinite(n) || n <= 0) errors.agreedAmount = 'Enter the agreed amount as a positive number.';
  }
  if (f.leasePeriodMonths.trim()) {
    const n = Number(f.leasePeriodMonths);
    if (!Number.isInteger(n) || n < 1 || n > 120) errors.leasePeriodMonths = 'Enter whole months, between 1 and 120.';
  }
  return errors;
}

/** The amount as the plain decimal string the server stores (no thousands separators). */
export function cleanAmount(raw: string): string | null {
  const v = raw.replace(/,/g, '').trim();
  return v ? v : null;
}

/**
 * The serial as printed on the form. Codes are issued upper-case
 * (`<PREFIX>-<YEAR>-<seq>`), and the server matches the serial exactly after
 * trimming, so a lower-case keystroke on a phone must not be a `unknown_code`.
 */
export function normalizeSerial(raw: string): string {
  return raw.trim().toUpperCase();
}

export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png'] as const;

/** `null` when the file can be uploaded, else why not — the server checks again. */
export function photoProblem(file: { type: string; size: number } | null): string | null {
  if (!file) return 'Take or choose a photo of the signed form.';
  if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) return 'Only JPEG or PNG photos are accepted.';
  if (file.size > PHOTO_MAX_BYTES) return 'That photo is larger than 8 MB.';
  return null;
}

/**
 * A fresh idempotency key for a draft that does not exist yet. `crypto.randomUUID`
 * only exists in a secure context (https or localhost), and this screen is opened on
 * a phone, sometimes over plain http on a dev network — so fall back to building a
 * v4 id from `getRandomValues`, which is available everywhere.
 */
export function newClientDraftId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
