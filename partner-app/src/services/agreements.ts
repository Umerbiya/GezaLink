import { rpc } from './rpc';
import { uploadAgreementPhotoToR2 } from './storage';
import { authClient } from '@/lib/auth-client';
import {
  listPendingDrafts,
  markDraftSynced,
} from '@/lib/agreement-draft-store';
import {
  buildAgreementDraftPayload,
  buildAgreementPhotoArgs,
  buildCaptureSignedRequest,
  normalizeCodeSerial,
  type LocalAgreementDraft,
} from '@/lib/agreement-payload';

export interface AgreementSaveResult {
  id: string;
  status: string;
}

/** The offer's agreement as `get_offer_agreement` reports it. The bound serial is never part of it. */
export interface OfferAgreementState {
  offer_id: string;
  /** The caller is the listing's designated closer. */
  is_closer: boolean;
  agreement: {
    id: string;
    status: string;
    filled_by_id: string | null;
    filled_by_name: string | null;
    filled_by_me: boolean;
    tenant_signed_at: string | null;
    owner_signed_at: string | null;
    photo_uploaded: boolean;
    code_bound: boolean;
    /** A deal has already been closed on this agreement. */
    closed: boolean;
  } | null;
}

/**
 * Where an accepted offer's agreement stands, for a capturer or the designated closer. Raises
 * `not_agreement_capturer` for anyone else and `offer_not_accepted` for an offer that is not (or
 * no longer) an accepted, non-backup one.
 */
export function getOfferAgreement(offerId: string) {
  return rpc<OfferAgreementState>('get_offer_agreement', { p_offer_id: offerId });
}

/** Push one local draft to the server — idempotent on client_draft_id. */
export async function syncAgreementDraft(draft: LocalAgreementDraft) {
  let payload: Record<string, unknown>;
  try {
    payload = buildAgreementDraftPayload(draft);
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : 'Something went wrong.' } as const;
  }
  const res = await rpc<AgreementSaveResult>('save_agreement_draft', {
    p_client_draft_id: draft.clientDraftId,
    p_payload: payload,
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
 * Uploads the signed-paper photo to the private documents bucket, then registers it against the
 * Agreement, flipping status to photo_uploaded. `codeSerial` is the number printed on the paper
 * form: registering the photo BINDS that form to this agreement (D10), and the closer re-enters
 * the same serial at deal closure. Online-only — unlike the draft fill step, this requires
 * connectivity (matches how the rest of the app treats state-transition actions, e.g.
 * startShowing).
 */
export async function uploadAgreementPhoto(agreementId: string, base64Webp: string, codeSerial: string) {
  // Checked before the upload, so an empty serial never costs a wasted photo upload.
  const serial = normalizeCodeSerial(codeSerial);
  if (!serial) return { data: null, error: 'Enter the code printed on the agreement form.' } as const;

  // A cache-backed session read (not `supabase.auth.getUser()`'s unconditional
  // network round trip) — used only to fail fast with a friendly message if
  // signed out; the upload key itself is minted server-side from
  // `agreementId` by `/v1/documents/presign` (which re-checks the caller is
  // that agreement's `filled_by_id` or the listing's designated closer), not from the uid.
  const { data: session } = await authClient.getSession();
  if (!session?.user?.id) return { data: null, error: 'You are not signed in.' } as const;

  let key: string;
  try {
    key = await uploadAgreementPhotoToR2(agreementId, base64Webp);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Upload failed.';
    return { data: null, error: message } as const;
  }

  return rpc<AgreementSaveResult>('register_agreement_photo', buildAgreementPhotoArgs(agreementId, key, serial));
}

/**
 * P4.3: the whole capture in one submit. Saves the draft (so the agreement exists), uploads the
 * photo, then `capture_signed_agreement` records both signatures, the photo, the code and the
 * 72 h reserve in a single transaction. If the connection drops after the upload, running it
 * again continues from wherever the server got to. Online-only, like the photo step.
 */
export async function captureSignedAgreement(draft: LocalAgreementDraft, base64Webp: string, codeSerial: string) {
  const serial = normalizeCodeSerial(codeSerial);
  if (!serial) return { data: null, error: 'Enter the code printed on the agreement form.' } as const;

  const synced = await syncAgreementDraft(draft);
  if (synced.error || !synced.data) return { data: null, error: synced.error ?? 'Could not save the agreement.' } as const;

  const { data: session } = await authClient.getSession();
  if (!session?.user?.id) return { data: null, error: 'You are not signed in.' } as const;

  let key: string;
  try {
    key = await uploadAgreementPhotoToR2(synced.data.id, base64Webp);
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : 'Upload failed.' } as const;
  }

  return rpc<AgreementSaveResult & { events: number }>(
    'capture_signed_agreement',
    buildCaptureSignedRequest(draft, key, serial, new Date().toISOString()),
  );
}
