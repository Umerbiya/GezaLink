/**
 * Pure agreement logic: the locally stored draft, what is sent to the server, and the photo
 * call. Kept free of React Native / AsyncStorage imports so it runs under `node --test`.
 *
 * D10 (docs/new/workflow_diagnosis.md §5): every agreement is keyed to an ACCEPTED offer. The
 * draft payload therefore names `offer_id` and nothing that could contradict it — no
 * `lead_id`, no `requirement_id`, no `listing_id` (the server derives the listing from the
 * offer and no longer trusts one from the client). The one exception is a draft written by an
 * older build, which only knows a lead and a listing: it is sent in its legacy shape so the
 * server can map it through `legacy_record_map` during the compatibility window, and is never
 * rewritten into an offer on the device (the device cannot resolve it).
 */

export interface LocalAgreementDraft {
  clientDraftId: string;
  /** The accepted offer this agreement captures. Null only for a legacy draft (see above). */
  offerId?: string | null;
  /** Legacy drafts only: what an older build stored instead of an offer. */
  legacyLeadId?: string | null;
  legacyListingId?: string | null;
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
 * Upgrades a draft read from storage. Builds before Phase 4.2 stored `listingId` and `leadId`;
 * rename them to the `legacy*` keys so nothing new can be written with them, and make sure a
 * draft with no offer reads as `offerId: null` rather than undefined.
 */
export function normalizeStoredDraft(raw: Record<string, unknown>): LocalAgreementDraft {
  const { leadId, listingId, ...rest } = raw as Record<string, unknown> & {
    leadId?: string | null;
    listingId?: string | null;
  };
  const draft = rest as unknown as LocalAgreementDraft;
  return {
    ...draft,
    offerId: draft.offerId ?? null,
    legacyLeadId: draft.legacyLeadId ?? leadId ?? null,
    legacyListingId: draft.legacyListingId ?? listingId ?? null,
  };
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
  if (draft.legacyLeadId && draft.legacyListingId) {
    return { lead_id: draft.legacyLeadId, listing_id: draft.legacyListingId, ...body };
  }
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
