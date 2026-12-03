// GENERATED FILE — do not edit.
//
// Produced by `apps/api/scripts/generate-contracts.ts` from the contracts in
// `packages/core-sdk/src/contracts/` (v2 decision R7). Regenerate with:
//
//   pnpm generate:api
//
// 32 contract endpoints. Unlike ./generated.ts, output types are generated too:
// the server validates every response against the contract's zod schema.
//
// No imports, by design: this file has to type-check under React Native's TS
// config, where there is no Node and no DOM lib beyond `fetch`.

/** How one contract endpoint is addressed. */
export type ContractSpec = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Relative to `/v1`. `:name` segments are filled from the input. */
  path: string;
  auth: 'required' | 'public';
  /** Where the input keys that are not path params travel. */
  source: 'query' | 'body';
  pathParams: readonly string[];
  /** Codes this endpoint can return beyond `invalid_input`, `rate_limited`, `internal_error`. */
  errors: readonly string[];
};

export const CONTRACTS = {
  'billing.cancelOrder': { method: 'POST', path: '/orders/:id/cancel', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'order_not_found', 'invalid_status'] },
  'billing.checkout': { method: 'POST', path: '/orders', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'empty_quote', 'too_many_items', 'invalid_quantity', 'product_not_found', 'product_not_available', 'price_not_set', 'reference_exhausted'] },
  'billing.getOrder': { method: 'GET', path: '/orders/:id', auth: 'required', source: 'query', pathParams: ['id'], errors: ['order_not_found'] },
  'billing.listMyOrders': { method: 'GET', path: '/me/orders', auth: 'required', source: 'query', pathParams: [], errors: [] },
  'billing.submitReceipt': { method: 'POST', path: '/orders/:id/receipt', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'order_not_found', 'invalid_status', 'receipt_key_mismatch', 'invalid_sha256', 'invalid_payer_name', 'invalid_paid_at', 'receipt_not_uploaded'] },
  'identity.getProfileBadges': { method: 'GET', path: '/profiles/:id/badges', auth: 'public', source: 'query', pathParams: ['id'], errors: [] },
  'identity.listMyVerifications': { method: 'GET', path: '/me/verifications', auth: 'required', source: 'query', pathParams: [], errors: ['forbidden'] },
  'identity.requestEvidenceUpload': { method: 'POST', path: '/me/verifications/uploads', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'unsupported_format', 'file_too_large'] },
  'identity.submitVerification': { method: 'POST', path: '/me/verifications', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'phone_not_verified', 'wrong_account_type', 'invalid_document_type', 'invalid_document_no', 'invalid_name', 'invalid_tin', 'invalid_expiry', 'expiry_required', 'invalid_evidence_count', 'invalid_evidence_key', 'evidence_not_uploaded', 'verification_pending', 'already_verified'] },
  'listings.addMedia': { method: 'POST', path: '/listings/:id/media', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found', 'invalid_media_key', 'too_many_photos'] },
  'listings.archive': { method: 'POST', path: '/listings/:id/archive', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.cancelSubmission': { method: 'POST', path: '/listings/:id/cancel-submission', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.close': { method: 'POST', path: '/listings/:id/close', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'invalid_outcome'] },
  'listings.create': { method: 'POST', path: '/listings', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'invalid_title', 'invalid_price', 'invalid_sub_city', 'invalid_coordinates', 'invalid_date'] },
  'listings.deleteMedia': { method: 'DELETE', path: '/listings/:id/media/:media_id', auth: 'required', source: 'query', pathParams: ['id', 'media_id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found'] },
  'listings.getChecks': { method: 'GET', path: '/me/listings/:id/checks', auth: 'required', source: 'query', pathParams: ['id'], errors: ['not_found'] },
  'listings.getMine': { method: 'GET', path: '/me/listings/:id', auth: 'required', source: 'query', pathParams: ['id'], errors: ['not_found'] },
  'listings.listMedia': { method: 'GET', path: '/listings/:id/media', auth: 'required', source: 'query', pathParams: ['id'], errors: ['not_found'] },
  'listings.listMine': { method: 'GET', path: '/me/listings', auth: 'required', source: 'query', pathParams: [], errors: [] },
  'listings.pause': { method: 'POST', path: '/listings/:id/pause', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.previewChecks': { method: 'POST', path: '/listings/:id/checks', auth: 'required', source: 'body', pathParams: ['id'], errors: ['not_found'] },
  'listings.renew': { method: 'POST', path: '/listings/:id/renew', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'phone_not_verified'] },
  'listings.reopen': { method: 'POST', path: '/listings/:id/reopen', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.requestVideo': { method: 'POST', path: '/listings/:id/video', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found', 'unsupported_format', 'file_too_large', 'video_already_exists'] },
  'listings.resume': { method: 'POST', path: '/listings/:id/resume', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.saveDraft': { method: 'POST', path: '/listings/draft', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'invalid_title', 'invalid_price', 'invalid_sub_city', 'invalid_coordinates', 'invalid_date', 'not_found', 'invalid_status'] },
  'listings.setMediaOrder': { method: 'PUT', path: '/listings/:id/media/order', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found'] },
  'listings.setPrimaryMedia': { method: 'PUT', path: '/listings/:id/media/:media_id/primary', auth: 'required', source: 'body', pathParams: ['id', 'media_id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found'] },
  'listings.submit': { method: 'POST', path: '/listings/:id/submit', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'phone_not_verified', 'incomplete_listing'] },
  'listings.update': { method: 'PATCH', path: '/listings/:id', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'invalid_title', 'invalid_price', 'invalid_sub_city', 'invalid_coordinates', 'invalid_date', 'not_found', 'invalid_status'] },
  'locations.listCities': { method: 'GET', path: '/locations/cities', auth: 'public', source: 'query', pathParams: [], errors: [] },
  'locations.listSubCities': { method: 'GET', path: '/locations/sub-cities', auth: 'public', source: 'query', pathParams: [], errors: [] },
} as const satisfies Record<string, ContractSpec>;

export type ContractName = keyof typeof CONTRACTS;

/** What the caller supplies, per contract. */
export type ContractInputs = {
  'billing.cancelOrder': { id: string };
  'billing.checkout': { items: Array<{ product_id: string; quantity?: number; target_listing_id?: string | null; target_plan_id?: string | null }> };
  'billing.getOrder': { id: string };
  'billing.listMyOrders': Record<string, never>;
  'billing.submitReceipt': { id: string; storage_key: string; sha256: string; payer_name: string; payer_bank?: string | null; paid_at: string; bank_reference?: string | null };
  'identity.getProfileBadges': { id: string };
  'identity.listMyVerifications': Record<string, never>;
  'identity.requestEvidenceUpload': { content_type: string; size_bytes: number };
  'identity.submitVerification': { kind: "identity" | "business_license"; document_type: string; document_no: string; name_on_document: string; tin?: string | null; expires_on?: string | null; evidence_keys: Array<string> };
  'listings.addMedia': { id: string; storage_url: string; is_primary?: boolean; sort_order?: number };
  'listings.archive': { id: string };
  'listings.cancelSubmission': { id: string };
  'listings.close': { id: string; outcome: "rented" | "sold" };
  'listings.create': { title: string; price: number; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; description?: string | null; neighborhood?: string | null; lat?: number | null; lng?: number | null; is_negotiable?: boolean; construction_status?: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name?: string | null; available_from?: string | null; bedrooms?: number; bathrooms?: number; kitchens?: number | null; area_sqm?: number | null; floor_count?: number; is_furnished?: boolean; woreda?: string | null; has_parking?: boolean; has_generator?: boolean; has_water_tank?: boolean; has_elevator?: boolean; has_security_guard?: boolean; has_balcony_terrace?: boolean; nearby_schools?: Array<string> | null; nearby_hospitals?: Array<string> | null; nearby_markets?: Array<string> | null };
  'listings.deleteMedia': { id: string; media_id: string };
  'listings.getChecks': { id: string };
  'listings.getMine': { id: string };
  'listings.listMedia': { id: string };
  'listings.listMine': { status?: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; limit?: number; offset?: number };
  'listings.pause': { id: string };
  'listings.previewChecks': { id: string };
  'listings.renew': { id: string };
  'listings.reopen': { id: string };
  'listings.requestVideo': { id: string; content_type: string; size_bytes: number };
  'listings.resume': { id: string };
  'listings.saveDraft': { id?: string; title?: string; price?: number; property_type?: "house" | "apartment" | "condo" | "commercial" | "land"; purpose?: "sale" | "rent"; sub_city_id?: string; description?: string | null; neighborhood?: string | null; lat?: number | null; lng?: number | null; is_negotiable?: boolean; construction_status?: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name?: string | null; available_from?: string | null; bedrooms?: number; bathrooms?: number; kitchens?: number | null; area_sqm?: number | null; floor_count?: number; is_furnished?: boolean; woreda?: string | null; has_parking?: boolean; has_generator?: boolean; has_water_tank?: boolean; has_elevator?: boolean; has_security_guard?: boolean; has_balcony_terrace?: boolean; nearby_schools?: Array<string> | null; nearby_hospitals?: Array<string> | null; nearby_markets?: Array<string> | null };
  'listings.setMediaOrder': { id: string; ids: Array<string> };
  'listings.setPrimaryMedia': { id: string; media_id: string };
  'listings.submit': { id: string };
  'listings.update': { id: string; title?: string; price?: number; property_type?: "house" | "apartment" | "condo" | "commercial" | "land"; purpose?: "sale" | "rent"; sub_city_id?: string; description?: string | null; neighborhood?: string | null; lat?: number | null; lng?: number | null; is_negotiable?: boolean; construction_status?: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name?: string | null; available_from?: string | null; bedrooms?: number; bathrooms?: number; kitchens?: number | null; area_sqm?: number | null; floor_count?: number; is_furnished?: boolean; woreda?: string | null; has_parking?: boolean; has_generator?: boolean; has_water_tank?: boolean; has_elevator?: boolean; has_security_guard?: boolean; has_balcony_terrace?: boolean; nearby_schools?: Array<string> | null; nearby_hospitals?: Array<string> | null; nearby_markets?: Array<string> | null };
  'locations.listCities': Record<string, never>;
  'locations.listSubCities': Record<string, never>;
};

/** The `data` of a 200 response, per contract. */
export type ContractOutputs = {
  'billing.cancelOrder': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'billing.checkout': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'billing.getOrder': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'billing.listMyOrders': { items: Array<{ id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> }> };
  'billing.submitReceipt': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'identity.getProfileBadges': { trust: Array<"phone_verified" | "verified_owner" | "verified_agency">; status: Array<"pro_member" | "agency_member" | "responds_quickly" | "member_since">; memberSince: number | null };
  'identity.listMyVerifications': { account_type: string | null; phone_verified: boolean; items: Array<{ id: string; kind: "phone" | "identity" | "business_license"; status: "submitted" | "approved" | "rejected" | "revoked"; document_type: string | null; document_no: string | null; name_on_document: string | null; expires_on: string | null; evidence_count: number; submitted_at: string; decided_at: string | null; reason_code: string | null; note: string | null }>; badges: { trust: Array<"phone_verified" | "verified_owner" | "verified_agency">; status: Array<"pro_member" | "agency_member" | "responds_quickly" | "member_since">; memberSince: number | null } };
  'identity.requestEvidenceUpload': { key: string; upload_url: string; content_type: string; expires_in: number };
  'identity.submitVerification': { id: string; kind: "phone" | "identity" | "business_license"; status: "submitted" | "approved" | "rejected" | "revoked"; document_type: string | null; document_no: string | null; name_on_document: string | null; expires_on: string | null; evidence_count: number; submitted_at: string; decided_at: string | null; reason_code: string | null; note: string | null };
  'listings.addMedia': { id: string; storage_url: string; is_primary: boolean; sort_order: number; media_type: "image" | "video"; status: "pending" | "ready" | "failed"; created_at: string };
  'listings.archive': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number } };
  'listings.cancelSubmission': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number } };
  'listings.close': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number } };
  'listings.create': { id: string; owner_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; title: string; description: string | null; price: string; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; neighborhood: string | null; lat: string | null; lng: string | null; is_negotiable: boolean; construction_status: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name: string | null; available_from: string | null; rejection_reason: string | null; published_at: string | null; ranked_at: string | null; expires_at: string | null; created_at: string; updated_at: string; metadata: { bedrooms: number; bathrooms: number; kitchens: number | null; area_sqm: string | null; floor_count: number; is_furnished: boolean; woreda: string | null; has_parking: boolean; has_generator: boolean; has_water_tank: boolean; has_elevator: boolean; has_security_guard: boolean; has_balcony_terrace: boolean; nearby_schools: Array<string>; nearby_hospitals: Array<string>; nearby_markets: Array<string> } | null; pending_revision: { id: string; reasons: Array<string>; changes: { listing?: Record<string, string | number | boolean | null> }; created_at: string } | null };
  'listings.deleteMedia': { id: string };
  'listings.getChecks': { run_id: string | null; trigger: string | null; created_at: string | null; results: Array<{ check: "required_fields" | "text_policy" | "duplicate_photos" | "duplicate_listing" | "price_sanity" | "image_quality"; status: "pass" | "warn" | "fail"; details: Record<string, unknown> }>; summary: { pass: number; warn: number; fail: number } };
  'listings.getMine': { id: string; owner_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; title: string; description: string | null; price: string; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; neighborhood: string | null; lat: string | null; lng: string | null; is_negotiable: boolean; construction_status: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name: string | null; available_from: string | null; rejection_reason: string | null; published_at: string | null; ranked_at: string | null; expires_at: string | null; created_at: string; updated_at: string; metadata: { bedrooms: number; bathrooms: number; kitchens: number | null; area_sqm: string | null; floor_count: number; is_furnished: boolean; woreda: string | null; has_parking: boolean; has_generator: boolean; has_water_tank: boolean; has_elevator: boolean; has_security_guard: boolean; has_balcony_terrace: boolean; nearby_schools: Array<string>; nearby_hospitals: Array<string>; nearby_markets: Array<string> } | null; pending_revision: { id: string; reasons: Array<string>; changes: { listing?: Record<string, string | number | boolean | null> }; created_at: string } | null };
  'listings.listMedia': Array<{ id: string; storage_url: string; is_primary: boolean; sort_order: number; media_type: "image" | "video"; status: "pending" | "ready" | "failed"; created_at: string }>;
  'listings.listMine': { items: Array<{ id: string; title: string; price: string; purpose: "sale" | "rent"; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; sub_city_id: string; subcity_name: string | null; city_name: string | null; rejection_reason: string | null; published_at: string | null; expires_at: string | null; created_at: string; updated_at: string; cover_url: string | null; photo_count: number; pending_revision_id: string | null }>; has_more: boolean };
  'listings.pause': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number } };
  'listings.previewChecks': { run_id: string | null; trigger: string | null; created_at: string | null; results: Array<{ check: "required_fields" | "text_policy" | "duplicate_photos" | "duplicate_listing" | "price_sanity" | "image_quality"; status: "pass" | "warn" | "fail"; details: Record<string, unknown> }>; summary: { pass: number; warn: number; fail: number } };
  'listings.renew': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number } };
  'listings.reopen': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number } };
  'listings.requestVideo': { media_id: string; object_key: string; content_type: string };
  'listings.resume': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number } };
  'listings.saveDraft': { id: string; owner_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; title: string; description: string | null; price: string; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; neighborhood: string | null; lat: string | null; lng: string | null; is_negotiable: boolean; construction_status: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name: string | null; available_from: string | null; rejection_reason: string | null; published_at: string | null; ranked_at: string | null; expires_at: string | null; created_at: string; updated_at: string; metadata: { bedrooms: number; bathrooms: number; kitchens: number | null; area_sqm: string | null; floor_count: number; is_furnished: boolean; woreda: string | null; has_parking: boolean; has_generator: boolean; has_water_tank: boolean; has_elevator: boolean; has_security_guard: boolean; has_balcony_terrace: boolean; nearby_schools: Array<string>; nearby_hospitals: Array<string>; nearby_markets: Array<string> } | null; pending_revision: { id: string; reasons: Array<string>; changes: { listing?: Record<string, string | number | boolean | null> }; created_at: string } | null };
  'listings.setMediaOrder': Array<{ id: string; storage_url: string; is_primary: boolean; sort_order: number; media_type: "image" | "video"; status: "pending" | "ready" | "failed"; created_at: string }>;
  'listings.setPrimaryMedia': Array<{ id: string; storage_url: string; is_primary: boolean; sort_order: number; media_type: "image" | "video"; status: "pending" | "ready" | "failed"; created_at: string }>;
  'listings.submit': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number } };
  'listings.update': { id: string; owner_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; title: string; description: string | null; price: string; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; neighborhood: string | null; lat: string | null; lng: string | null; is_negotiable: boolean; construction_status: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name: string | null; available_from: string | null; rejection_reason: string | null; published_at: string | null; ranked_at: string | null; expires_at: string | null; created_at: string; updated_at: string; metadata: { bedrooms: number; bathrooms: number; kitchens: number | null; area_sqm: string | null; floor_count: number; is_furnished: boolean; woreda: string | null; has_parking: boolean; has_generator: boolean; has_water_tank: boolean; has_elevator: boolean; has_security_guard: boolean; has_balcony_terrace: boolean; nearby_schools: Array<string>; nearby_hospitals: Array<string>; nearby_markets: Array<string> } | null; pending_revision: { id: string; reasons: Array<string>; changes: { listing?: Record<string, string | number | boolean | null> }; created_at: string } | null };
  'locations.listCities': Array<{ id: string; name: string }>;
  'locations.listSubCities': Array<{ id: string; name: string; city_id: string; city_name: string }>;
};

/** The endpoint-specific error codes, per contract. */
export type ContractErrors = {
  'billing.cancelOrder': 'forbidden' | 'account_suspended' | 'order_not_found' | 'invalid_status';
  'billing.checkout': 'forbidden' | 'account_suspended' | 'empty_quote' | 'too_many_items' | 'invalid_quantity' | 'product_not_found' | 'product_not_available' | 'price_not_set' | 'reference_exhausted';
  'billing.getOrder': 'order_not_found';
  'billing.listMyOrders': never;
  'billing.submitReceipt': 'forbidden' | 'account_suspended' | 'order_not_found' | 'invalid_status' | 'receipt_key_mismatch' | 'invalid_sha256' | 'invalid_payer_name' | 'invalid_paid_at' | 'receipt_not_uploaded';
  'identity.getProfileBadges': never;
  'identity.listMyVerifications': 'forbidden';
  'identity.requestEvidenceUpload': 'forbidden' | 'account_suspended' | 'unsupported_format' | 'file_too_large';
  'identity.submitVerification': 'forbidden' | 'account_suspended' | 'phone_not_verified' | 'wrong_account_type' | 'invalid_document_type' | 'invalid_document_no' | 'invalid_name' | 'invalid_tin' | 'invalid_expiry' | 'expiry_required' | 'invalid_evidence_count' | 'invalid_evidence_key' | 'evidence_not_uploaded' | 'verification_pending' | 'already_verified';
  'listings.addMedia': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found' | 'invalid_media_key' | 'too_many_photos';
  'listings.archive': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.cancelSubmission': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.close': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'invalid_outcome';
  'listings.create': 'forbidden' | 'account_suspended' | 'invalid_title' | 'invalid_price' | 'invalid_sub_city' | 'invalid_coordinates' | 'invalid_date';
  'listings.deleteMedia': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found';
  'listings.getChecks': 'not_found';
  'listings.getMine': 'not_found';
  'listings.listMedia': 'not_found';
  'listings.listMine': never;
  'listings.pause': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.previewChecks': 'not_found';
  'listings.renew': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'phone_not_verified';
  'listings.reopen': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.requestVideo': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found' | 'unsupported_format' | 'file_too_large' | 'video_already_exists';
  'listings.resume': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.saveDraft': 'forbidden' | 'account_suspended' | 'invalid_title' | 'invalid_price' | 'invalid_sub_city' | 'invalid_coordinates' | 'invalid_date' | 'not_found' | 'invalid_status';
  'listings.setMediaOrder': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found';
  'listings.setPrimaryMedia': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found';
  'listings.submit': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'phone_not_verified' | 'incomplete_listing';
  'listings.update': 'forbidden' | 'account_suspended' | 'invalid_title' | 'invalid_price' | 'invalid_sub_city' | 'invalid_coordinates' | 'invalid_date' | 'not_found' | 'invalid_status';
  'locations.listCities': never;
  'locations.listSubCities': never;
};
