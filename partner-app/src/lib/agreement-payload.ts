/**
 * Pure agreement logic: the locally stored draft, what is sent to the server, and the photo
 * call. Kept free of React Native / AsyncStorage imports so it runs under `node --test`.
 *
 * D10 (docs/new/workflow_diagnosis.md §5): every agreement is keyed to an ACCEPTED offer. The
 * draft payload therefore names `offer_id` and nothing that could contradict it — no
 * `lead_id`, no `requirement_id`, no `listing_id` (the server derives the listing from the
 * offer and no longer trusts one from the client). A stored draft with no offer cannot be
 * sent: the server's lead-keyed fallback was dropped in P1.5 (migration 20261019130000).
 */

export interface LocalAgreementDraft {
  clientDraftId: string;
  /** The accepted offer this agreement captures. */
  offerId?: string | null;
  showingRequestId?: string | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  tenantName?: string | null;
  tenantPhone?: string | null;
  agreedAmount?: string | null;
  leasePeriodMonths?: number | null;
  otherTerms?: string | null;
  /** Device-reported — captured once, at fill time, never overwritten by sync. */
  deviceFilledAt: string; // ISO
  fillLat?: number | null;
  fillLng?: number | null;
  /** Set once the server has accepted this draft at least once. */
  serverId?: string | null;
  serverStatus?: string | null;
  /** True while local edits haven't yet round-tripped to the server. */
  pendingSync: boolean;
  updatedAt: string; // ISO — local edit time
}

/**
 * Reads a draft from storage. Any keys an older build stored (`leadId`, `listingId`,
 * `legacy*`) are dropped, and a draft with no offer reads as `offerId: null`, which
 * `buildAgreementDraftPayload` refuses.
 */
export function normalizeStoredDraft(raw: Record<string, unknown>): LocalAgreementDraft {
  const { leadId: _lead, listingId: _listing, legacyLeadId: _ll, legacyListingId: _lli, ...rest } =
    raw as Record<string, unknown>;
  const draft = rest as unknown as LocalAgreementDraft;
  return { ...draft, offerId: draft.offerId ?? null };
}

/** The `p_payload` of `save_agreement_draft`. */
export function buildAgreementDraftPayload(draft: LocalAgreementDraft): Record<string, unknown> {
  const body = {
    showing_request_id: draft.showingRequestId ?? null,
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
  if (draft.offerId) return { offer_id: draft.offerId, ...body };
  throw new Error('An accepted offer is required to save an agreement.');
}

/** What a broker types from the printed form: trimmed and upper-cased, as the server compares it. */
export function normalizeCodeSerial(raw: string): string {
  return raw.trim().toUpperCase();
}

/**
 * The arguments of the 4-arg `register_agreement_photo`: the serial printed on the form is what
 * binds that form to this agreement (D10). A photo without it would leave the code unbound, which
 * is only tolerated for installed older builds.
 */
export function buildAgreementPhotoArgs(agreementId: string, storageKey: string, codeSerial: string) {
  const serial = normalizeCodeSerial(codeSerial);
  if (!serial) throw new Error('code_required');
  return {
    p_agreement_id: agreementId,
    p_storage_path: storageKey,
    p_file_hash: null,
    p_code_serial: serial,
  };
}

/**
 * The request of `capture_signed_agreement` (P4.3): the whole paper capture in one call. The
 * agreement already exists as a filled draft (the photo's storage key is minted from its id), so
 * this carries the same fields again; the server skips the steps already done and is idempotent
 * on `p_client_draft_id`. Signatures are stamped with the moment of capture.
 */
export function buildCaptureSignedRequest(
  draft: LocalAgreementDraft,
  storageKey: string,
  codeSerial: string,
  signedAt: string,
) {
  const serial = normalizeCodeSerial(codeSerial);
  if (!serial) throw new Error('code_required');
  const { offer_id, ...payload } = buildAgreementDraftPayload(draft) as { offer_id: string } & Record<string, unknown>;
  return {
    p_offer_id: offer_id,
    p_client_draft_id: draft.clientDraftId,
    p_payload: { ...payload, signed_at: signedAt },
    p_photo_key: storageKey,
    p_file_hash: null,
    p_code_serial: serial,
  };
}
