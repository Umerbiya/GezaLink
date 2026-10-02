import { rpc } from './rpc';
import { uploadAgreementPhotoToR2 } from './storage';
import { authClient } from '@/lib/auth-client';
import {
  listPendingDrafts,
  markDraftSynced,
  type LocalAgreementDraft,
} from '@/lib/agreement-draft-store';

export interface AgreementSaveResult {
  id: string;
  status: string;
}

function toRemotePayload(draft: LocalAgreementDraft) {
  return {
    listing_id: draft.listingId,
    showing_request_id: draft.showingRequestId ?? null,
    lead_id: draft.leadId ?? null,
    owner_name: draft.ownerName ?? null,
    owner_phone: draft.ownerPhone ?? null,
    tenant_name: draft.tenantName ?? null,
    tenant_phone: draft.tenantPhone ?? null,
    agreed_amount: draft.agreedAmount ?? null,
    lease_period_months: draft.leasePeriodMonths ?? null,
    other_terms: draft.otherTerms ?? null,
    device_filled_at: draft.deviceFilledAt,
    fill_lat: draft.fillLat ?? null,
    fill_lng: draft.fillLng ?? null,
  };
}

/** Push one local draft to the server — idempotent on client_draft_id. */
export async function syncAgreementDraft(draft: LocalAgreementDraft) {
  const res = await rpc<AgreementSaveResult>('save_agreement_draft', {
    p_client_draft_id: draft.clientDraftId,
    p_payload: toRemotePayload(draft),
  });
  if (res.data) {
    await markDraftSynced(draft.clientDraftId, res.data.id, res.data.status);
  }
  return res;
}

/**
 * Flush every locally-pending draft. Best-effort — call on mount and on app
 * foreground; failures just leave drafts queued for the next attempt (never
 * throws, never blocks the caller).
 */
export async function syncAllPendingAgreementDrafts(): Promise<void> {
  const pending = await listPendingDrafts();
  for (const draft of pending) {
    try {
      await syncAgreementDraft(draft);
    } catch {
      // Offline or transient failure — stays queued, retried on the next sync.
    }
  }
}

export function markTenantSigned(agreementId: string, occurredAt: string) {
  return rpc<AgreementSaveResult>('mark_agreement_tenant_signed', {
    p_agreement_id: agreementId,
    p_occurred_at: occurredAt,
  });
}

export function markOwnerSigned(agreementId: string, occurredAt: string) {
  return rpc<AgreementSaveResult>('mark_agreement_owner_signed', {
    p_agreement_id: agreementId,
    p_occurred_at: occurredAt,
  });
}

/**
 * Uploads the signed-paper photo directly to the actor's own storage folder
 * (media/agreements/{uid}/...) then registers it against the Agreement,
 * flipping status to photo_uploaded. Online-only — unlike the draft fill step,
 * this requires connectivity (matches how the rest of the app treats
 * state-transition actions, e.g. startShowing).
 */
export async function uploadAgreementPhoto(agreementId: string, base64Webp: string) {
  // A cache-backed session read (not `supabase.auth.getUser()`'s unconditional
  // network round trip) — used only to fail fast with a friendly message if
  // signed out; the upload key itself is minted server-side from
  // `agreementId` by `/v1/documents/presign` (which re-checks the caller is
  // that agreement's `filled_by_id`), not from the uid.
  const { data: session } = await authClient.getSession();
  if (!session?.user?.id) return { data: null, error: 'You are not signed in.' } as const;

  let key: string;
  try {
    key = await uploadAgreementPhotoToR2(agreementId, base64Webp);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Upload failed.';
    return { data: null, error: message } as const;
  }

  return rpc<AgreementSaveResult>('register_agreement_photo', {
    p_agreement_id: agreementId,
    p_storage_path: key,
    p_file_hash: null,
  });
}
