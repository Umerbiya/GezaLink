'use server';

import crypto from 'crypto';
import { revalidatePath } from 'next/cache';

import { putStorageObject } from './storage';
import { err, ok, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { callRpcAs } from './rpc-core';
import { domainAppError } from './domain/errors';
import { blockedWriteError } from './write-guard';
import { authorizeCould } from './domain/authorize';

/**
 * Agreement capture (pr-new.md §9, decision D10): draft → filled → tenant_signed →
 * owner_signed → photo_uploaded → verified. `verified` is set by finance.ts's
 * verifyDeal, not here.
 *
 * Every action here is a thin call to the SQL RPC through `callRpcAs(actor)`, so
 * `auth.uid()` is the actor and `_require_agreement_capturer` decides — the same
 * function the partner app reaches. There is exactly one implementation of the
 * capture rules, the signature order and the two-tier reserve (Phase 2.8 deleted
 * the TypeScript copy, `applyTierTwoReserveOnTenantSigned`). Who may capture is the
 * matrix's `agreement.*` rows; the SQL is the arbiter, so this file asks the
 * database rather than guessing at roles.
 *
 * The bare `RAISE EXCEPTION` text is API and is returned verbatim in `message`
 * (`not_agreement_capturer`, `offer_not_accepted`, `invalid_state`, …).
 */

export interface AgreementDraftInput {
  /** Idempotency key: a retried offline sync never duplicates. */
  clientDraftId: string;
  /** The accepted offer this agreement captures. `listing_id` is derived from it. */
  offerId: string;
  showingRequestId?: string | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  tenantName?: string | null;
  tenantPhone?: string | null;
  agreedAmount?: string | null;
  leasePeriodMonths?: number | null;
  otherTerms?: string | null;
  /** Device-reported — distinct from server created_at/updated_at (sync time). */
  deviceFilledAt: string; // ISO
  fillLat?: number | null;
  fillLng?: number | null;
}

type AgreementResult = ServerActionResult<{ id: string; status: string }>;

const BARE_CODE = /^[a-z][a-z0-9_]{2,63}$/;

async function rpc<T>(actorId: string, fn: string, args: Record<string, unknown>): Promise<ServerActionResult<T>> {
  const res = await callRpcAs<T>({ id: actorId }, fn, args);
  if (res.error) {
    if (BARE_CODE.test(res.error.message)) {
      return { data: null, error: domainAppError(res.error.message) };
    }
    console.error(`[agreements] ${fn} failed: ${res.error.message}`);
    return err('INTERNAL', 'Failed to record the Agreement step.');
  }
  return ok(res.data as T);
}

function revalidateAgreement(): void {
  revalidatePath('/admin/agreement-codes');
  revalidatePath('/admin/reservation-conflicts');
}

/**
 * Upsert the in-progress Agreement by client_draft_id. The caller becomes
 * `filled_by_id` on create (and must be a capturer of the offer); a draft that
 * belongs to someone else is `not_agreement_capturer`.
 */
export async function saveAgreementDraft(input: AgreementDraftInput): Promise<AgreementResult> {
  // SQL stays the authority (`_require_agreement_capturer`); this is the role-capability
  // pre-flight on the matrix row, which also refuses a blocked actor before any work.
  const auth = await authorizeCould('agreement.create');
  if (auth.error) return { data: null, error: auth.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!input.clientDraftId?.trim()) return err('VALIDATION_ERROR', 'clientDraftId is required.');
  if (!input.offerId) return err('VALIDATION_ERROR', 'offerId is required.');

  const payload = {
    offer_id: input.offerId,
    showing_request_id: input.showingRequestId ?? null,
    owner_name: input.ownerName ?? null,
    owner_phone: input.ownerPhone ?? null,
    tenant_name: input.tenantName ?? null,
    tenant_phone: input.tenantPhone ?? null,
    agreed_amount: input.agreedAmount ?? null,
    lease_period_months: input.leasePeriodMonths ?? null,
    other_terms: input.otherTerms ?? null,
    device_filled_at: input.deviceFilledAt,
    fill_lat: input.fillLat ?? null,
    fill_lng: input.fillLng ?? null,
  };
  const res = await rpc<{ id: string; status: string }>(actor.id, 'save_agreement_draft', {
    p_client_draft_id: input.clientDraftId,
    p_payload: { value: JSON.stringify(payload), cast: 'jsonb' },
  });
  if (res.error) return res;
  revalidateAgreement();
  return ok({ id: res.data.id, status: res.data.status });
}

async function markSigned(agreementId: string, which: 'tenant' | 'owner', occurredAt: string): Promise<AgreementResult> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  const res = await rpc<{ id: string; status: string }>(
    actor.id,
    which === 'tenant' ? 'mark_agreement_tenant_signed' : 'mark_agreement_owner_signed',
    { p_agreement_id: agreementId, p_occurred_at: { value: occurredAt, cast: 'timestamptz' } },
  );
  if (res.error) return res;
  revalidateAgreement();
  return ok({ id: res.data.id, status: res.data.status });
}

/** Captured at the showing; the first tenant signature takes the hard reserve (SQL). */
export async function markTenantSigned(agreementId: string, occurredAt: string) {
  // SQL stays the authority (`_require_agreement_capturer`); this is the role-capability
  // pre-flight on the matrix row, which also refuses a blocked actor before any work.
  const auth = await authorizeCould('agreement.tenant_signed');
  if (auth.error) return { data: null, error: auth.error };

  return markSigned(agreementId, 'tenant', occurredAt);
}

/** Frequently trails the tenant's signature by hours/days. */
export async function markOwnerSigned(agreementId: string, occurredAt: string) {
  // SQL stays the authority (`_require_agreement_capturer`); this is the role-capability
  // pre-flight on the matrix row, which also refuses a blocked actor before any work.
  const auth = await authorizeCould('agreement.owner_signed');
  if (auth.error) return { data: null, error: auth.error };

  return markSigned(agreementId, 'owner', occurredAt);
}

/**
 * Photo of the fully-signed paper — the evidentiary artifact for disputes — and the
 * serial printed on it, which is bound to this agreement here (D10 rule 3). The
 * closer later enters the same serial at close.
 */
export async function uploadAgreementPhoto(
  agreementId: string,
  codeSerial: string,
  formData: FormData,
): Promise<AgreementResult> {
  // SQL stays the authority (`_require_agreement_capturer`); this is the role-capability
  // pre-flight on the matrix row, which also refuses a blocked actor before any work.
  const auth = await authorizeCould('agreement.photo');
  if (auth.error) return { data: null, error: auth.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!codeSerial?.trim()) return err('VALIDATION_ERROR', 'The Agreement Code printed on the form is required.');

  const file = formData.get('file') as File;
  if (!file) return err('VALIDATION_ERROR', 'No file provided.');
  if (!['image/jpeg', 'image/png'].includes(file.type)) {
    return err('VALIDATION_ERROR', 'Only JPEG/PNG images are allowed.');
  }
  if (file.size > 8 * 1024 * 1024) {
    return err('VALIDATION_ERROR', 'File is too large. Maximum size is 8MB.');
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const ext = file.name.split('.').pop() || 'jpg';
  const path = `agreements/${agreementId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;

  // Private bucket — a photographed, signed legal agreement. The `agreements/`
  // prefix is not on the public allow-list, so this is presign-only on read. The
  // object is written before the RPC (which authorizes); an unauthorized call
  // leaves an orphan, never a database row.
  try {
    await putStorageObject(path, buffer, file.type || 'application/octet-stream');
  } catch (uploadError) {
    console.error('[uploadAgreementPhoto]', uploadError);
    return err('INTERNAL', 'Upload failed');
  }

  const res = await rpc<{ id: string; status: string }>(actor.id, 'register_agreement_photo', {
    p_agreement_id: agreementId,
    p_storage_path: path,
    p_file_hash: fileHash,
    p_code_serial: codeSerial.trim(),
  });
  if (res.error) return res;
  revalidateAgreement();
  return ok({ id: res.data.id, status: res.data.status });
}
