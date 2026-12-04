// GENERATED FILE — do not edit.
//
// Produced by `apps/api/scripts/generate-contracts.ts` from the contracts in
// `packages/core-sdk/src/contracts/` (v2 decision R7). Regenerate with:
//
//   pnpm generate:api
//
// 56 contract endpoints. Unlike ./generated.ts, output types are generated too:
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
  'billing.applyBoost': { method: 'POST', path: '/listings/:id/boosts', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'listing_not_boostable', 'boost_already_applied', 'refresh_too_soon', 'boost_unavailable', 'invalid_duration'] },
  'billing.buyBoost': { method: 'POST', path: '/listings/:id/boost-order', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'product_not_found', 'product_not_available', 'price_not_set', 'reference_exhausted', 'not_found', 'listing_not_boostable'] },
  'billing.cancelBoost': { method: 'POST', path: '/boosts/:id/cancel', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'billing.cancelOrder': { method: 'POST', path: '/orders/:id/cancel', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'order_not_found', 'invalid_status'] },
  'billing.checkout': { method: 'POST', path: '/orders', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'empty_quote', 'too_many_items', 'invalid_quantity', 'product_not_found', 'product_not_available', 'price_not_set', 'reference_exhausted'] },
  'billing.getBoostPlan': { method: 'GET', path: '/listings/:id/boosts', auth: 'required', source: 'query', pathParams: ['id'], errors: ['forbidden', 'not_found'] },
  'billing.getOrder': { method: 'GET', path: '/orders/:id', auth: 'required', source: 'query', pathParams: ['id'], errors: ['order_not_found'] },
  'billing.getPaymentInstructions': { method: 'GET', path: '/orders/:id/payment', auth: 'required', source: 'query', pathParams: ['id'], errors: ['order_not_found'] },
  'billing.listMyOrders': { method: 'GET', path: '/me/orders', auth: 'required', source: 'query', pathParams: [], errors: [] },
  'billing.requestReceiptUpload': { method: 'POST', path: '/orders/:id/receipt-upload', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'order_not_found', 'invalid_status', 'unsupported_format', 'file_too_large'] },
  'billing.submitReceipt': { method: 'POST', path: '/orders/:id/receipt', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'order_not_found', 'invalid_status', 'receipt_key_mismatch', 'invalid_sha256', 'invalid_payer_name', 'invalid_paid_at', 'receipt_not_uploaded'] },
  'engagement.blockUser': { method: 'POST', path: '/users/:id/block', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'cannot_block_self', 'profile_not_found'] },
  'engagement.deleteMessage': { method: 'DELETE', path: '/messages/:id', auth: 'required', source: 'query', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'message_not_found', 'delete_window_closed'] },
  'engagement.editMessage': { method: 'PATCH', path: '/messages/:id', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'message_not_found', 'edit_window_closed', 'conversation_closed', 'conversation_blocked', 'invalid_message', 'message_too_long'] },
  'engagement.getConversation': { method: 'GET', path: '/conversations/:id', auth: 'required', source: 'query', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'conversation_not_found'] },
  'engagement.getUnreadCount': { method: 'GET', path: '/me/inbox/unread', auth: 'required', source: 'query', pathParams: [], errors: ['forbidden'] },
  'engagement.hideMessage': { method: 'POST', path: '/messages/:id/hide', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'message_not_found'] },
  'engagement.listBlockedUsers': { method: 'GET', path: '/me/blocks', auth: 'required', source: 'query', pathParams: [], errors: ['forbidden', 'account_suspended'] },
  'engagement.listConversations': { method: 'GET', path: '/conversations', auth: 'required', source: 'query', pathParams: [], errors: ['forbidden'] },
  'engagement.listMessages': { method: 'GET', path: '/conversations/:id/messages', auth: 'required', source: 'query', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'conversation_not_found'] },
  'engagement.markRead': { method: 'POST', path: '/conversations/:id/read', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'conversation_not_found', 'message_not_found'] },
  'engagement.openConversation': { method: 'POST', path: '/conversations', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'listing_not_found', 'listing_unavailable', 'phone_not_verified', 'conversation_blocked', 'conversation_limit_reached'] },
  'engagement.reportMessage': { method: 'POST', path: '/messages/:id/report', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'message_not_found', 'invalid_reason', 'invalid_note', 'cannot_report_own_message', 'invalid_message'] },
  'engagement.requestAttachmentUpload': { method: 'POST', path: '/conversations/:id/attachment-upload', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'conversation_not_found', 'conversation_closed', 'conversation_blocked', 'unsupported_format', 'file_too_large'] },
  'engagement.sendMessage': { method: 'POST', path: '/conversations/:id/messages', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'conversation_not_found', 'conversation_closed', 'conversation_blocked', 'phone_not_verified', 'invalid_message', 'message_too_long', 'too_many_attachments', 'invalid_attachment_key', 'attachment_not_uploaded'] },
  'engagement.setArchived': { method: 'POST', path: '/conversations/:id/archive', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'conversation_not_found'] },
  'engagement.setMuted': { method: 'POST', path: '/conversations/:id/mute', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'conversation_not_found'] },
  'engagement.unblockUser': { method: 'DELETE', path: '/users/:id/block', auth: 'required', source: 'query', pathParams: ['id'], errors: ['forbidden', 'account_suspended'] },
  'identity.getProfileBadges': { method: 'GET', path: '/profiles/:id/badges', auth: 'public', source: 'query', pathParams: ['id'], errors: [] },
  'identity.listMyVerifications': { method: 'GET', path: '/me/verifications', auth: 'required', source: 'query', pathParams: [], errors: ['forbidden'] },
  'identity.requestEvidenceUpload': { method: 'POST', path: '/me/verifications/uploads', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'unsupported_format', 'file_too_large'] },
  'identity.submitVerification': { method: 'POST', path: '/me/verifications', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'phone_not_verified', 'wrong_account_type', 'invalid_document_type', 'invalid_document_no', 'invalid_name', 'invalid_tin', 'invalid_expiry', 'expiry_required', 'invalid_evidence_count', 'invalid_evidence_key', 'evidence_not_uploaded', 'verification_pending', 'already_verified'] },
  'listings.addMedia': { method: 'POST', path: '/listings/:id/media', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found', 'invalid_media_key', 'too_many_photos'] },
  'listings.archive': { method: 'POST', path: '/listings/:id/archive', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.cancelSubmission': { method: 'POST', path: '/listings/:id/cancel-submission', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'payment_under_review'] },
  'listings.close': { method: 'POST', path: '/listings/:id/close', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'invalid_outcome'] },
  'listings.create': { method: 'POST', path: '/listings', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'invalid_title', 'invalid_price', 'invalid_sub_city', 'invalid_coordinates', 'invalid_date'] },
  'listings.deleteMedia': { method: 'DELETE', path: '/listings/:id/media/:media_id', auth: 'required', source: 'query', pathParams: ['id', 'media_id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found'] },
  'listings.getChecks': { method: 'GET', path: '/me/listings/:id/checks', auth: 'required', source: 'query', pathParams: ['id'], errors: ['not_found'] },
  'listings.getMine': { method: 'GET', path: '/me/listings/:id', auth: 'required', source: 'query', pathParams: ['id'], errors: ['not_found'] },
  'listings.getSubmitPlan': { method: 'GET', path: '/listings/:id/submit-plan', auth: 'required', source: 'query', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.listMedia': { method: 'GET', path: '/listings/:id/media', auth: 'required', source: 'query', pathParams: ['id'], errors: ['not_found'] },
  'listings.listMine': { method: 'GET', path: '/me/listings', auth: 'required', source: 'query', pathParams: [], errors: [] },
  'listings.pause': { method: 'POST', path: '/listings/:id/pause', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.previewChecks': { method: 'POST', path: '/listings/:id/checks', auth: 'required', source: 'body', pathParams: ['id'], errors: ['not_found'] },
  'listings.renew': { method: 'POST', path: '/listings/:id/renew', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'phone_not_verified', 'duration_required', 'invalid_duration', 'posting_fee_unavailable', 'product_not_found', 'product_not_available', 'price_not_set', 'reference_exhausted'] },
  'listings.reopen': { method: 'POST', path: '/listings/:id/reopen', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.requestVideo': { method: 'POST', path: '/listings/:id/video', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found', 'unsupported_format', 'file_too_large', 'video_already_exists'] },
  'listings.resume': { method: 'POST', path: '/listings/:id/resume', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'] },
  'listings.saveDraft': { method: 'POST', path: '/listings/draft', auth: 'required', source: 'body', pathParams: [], errors: ['forbidden', 'account_suspended', 'invalid_title', 'invalid_price', 'invalid_sub_city', 'invalid_coordinates', 'invalid_date', 'not_found', 'invalid_status'] },
  'listings.setMediaOrder': { method: 'PUT', path: '/listings/:id/media/order', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found'] },
  'listings.setPrimaryMedia': { method: 'PUT', path: '/listings/:id/media/:media_id/primary', auth: 'required', source: 'body', pathParams: ['id', 'media_id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'media_not_found'] },
  'listings.submit': { method: 'POST', path: '/listings/:id/submit', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status', 'phone_not_verified', 'incomplete_listing', 'duration_required', 'invalid_duration', 'posting_fee_unavailable', 'product_not_found', 'product_not_available', 'price_not_set', 'reference_exhausted'] },
  'listings.update': { method: 'PATCH', path: '/listings/:id', auth: 'required', source: 'body', pathParams: ['id'], errors: ['forbidden', 'account_suspended', 'invalid_title', 'invalid_price', 'invalid_sub_city', 'invalid_coordinates', 'invalid_date', 'not_found', 'invalid_status'] },
  'locations.listCities': { method: 'GET', path: '/locations/cities', auth: 'public', source: 'query', pathParams: [], errors: [] },
  'locations.listSubCities': { method: 'GET', path: '/locations/sub-cities', auth: 'public', source: 'query', pathParams: [], errors: [] },
} as const satisfies Record<string, ContractSpec>;

export type ContractName = keyof typeof CONTRACTS;

/** What the caller supplies, per contract. */
export type ContractInputs = {
  'billing.applyBoost': { id: string; kind: "premium" | "featured" | "refresh"; duration_days?: number | null };
  'billing.buyBoost': { id: string; product_id: string };
  'billing.cancelBoost': { id: string };
  'billing.cancelOrder': { id: string };
  'billing.checkout': { items: Array<{ product_id: string; quantity?: number; target_listing_id?: string | null; target_plan_id?: string | null }> };
  'billing.getBoostPlan': { id: string };
  'billing.getOrder': { id: string };
  'billing.getPaymentInstructions': { id: string };
  'billing.listMyOrders': Record<string, never>;
  'billing.requestReceiptUpload': { id: string; content_type: string; size_bytes: number };
  'billing.submitReceipt': { id: string; storage_key: string; sha256: string; payer_name: string; payer_bank?: string | null; paid_at: string; bank_reference?: string | null };
  'engagement.blockUser': { id: string };
  'engagement.deleteMessage': { id: string };
  'engagement.editMessage': { id: string; body: string };
  'engagement.getConversation': { id: string };
  'engagement.getUnreadCount': Record<string, never>;
  'engagement.hideMessage': { id: string };
  'engagement.listBlockedUsers': Record<string, never>;
  'engagement.listConversations': { box?: "all" | "buying" | "listings" | "archived"; q?: string; limit?: number; before?: string };
  'engagement.listMessages': { id: string; before?: string; limit?: number };
  'engagement.markRead': { id: string; message_id?: string | null };
  'engagement.openConversation': { listing_id: string };
  'engagement.reportMessage': { id: string; reason: "spam" | "harassment" | "scam" | "inappropriate" | "other"; note?: string | null };
  'engagement.requestAttachmentUpload': { id: string; content_type: string; size_bytes: number };
  'engagement.sendMessage': { id: string; body?: string | null; attachment_keys?: Array<string>; client_id?: string | null };
  'engagement.setArchived': { id: string; archived: boolean };
  'engagement.setMuted': { id: string; muted: boolean };
  'engagement.unblockUser': { id: string };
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
  'listings.getSubmitPlan': { id: string };
  'listings.listMedia': { id: string };
  'listings.listMine': { status?: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; limit?: number; offset?: number };
  'listings.pause': { id: string };
  'listings.previewChecks': { id: string };
  'listings.renew': { id: string; duration_days?: number | null };
  'listings.reopen': { id: string };
  'listings.requestVideo': { id: string; content_type: string; size_bytes: number };
  'listings.resume': { id: string };
  'listings.saveDraft': { id?: string; title?: string; price?: number; property_type?: "house" | "apartment" | "condo" | "commercial" | "land"; purpose?: "sale" | "rent"; sub_city_id?: string; description?: string | null; neighborhood?: string | null; lat?: number | null; lng?: number | null; is_negotiable?: boolean; construction_status?: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name?: string | null; available_from?: string | null; bedrooms?: number; bathrooms?: number; kitchens?: number | null; area_sqm?: number | null; floor_count?: number; is_furnished?: boolean; woreda?: string | null; has_parking?: boolean; has_generator?: boolean; has_water_tank?: boolean; has_elevator?: boolean; has_security_guard?: boolean; has_balcony_terrace?: boolean; nearby_schools?: Array<string> | null; nearby_hospitals?: Array<string> | null; nearby_markets?: Array<string> | null };
  'listings.setMediaOrder': { id: string; ids: Array<string> };
  'listings.setPrimaryMedia': { id: string; media_id: string };
  'listings.submit': { id: string; duration_days?: number | null };
  'listings.update': { id: string; title?: string; price?: number; property_type?: "house" | "apartment" | "condo" | "commercial" | "land"; purpose?: "sale" | "rent"; sub_city_id?: string; description?: string | null; neighborhood?: string | null; lat?: number | null; lng?: number | null; is_negotiable?: boolean; construction_status?: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name?: string | null; available_from?: string | null; bedrooms?: number; bathrooms?: number; kitchens?: number | null; area_sqm?: number | null; floor_count?: number; is_furnished?: boolean; woreda?: string | null; has_parking?: boolean; has_generator?: boolean; has_water_tank?: boolean; has_elevator?: boolean; has_security_guard?: boolean; has_balcony_terrace?: boolean; nearby_schools?: Array<string> | null; nearby_hospitals?: Array<string> | null; nearby_markets?: Array<string> | null };
  'locations.listCities': Record<string, never>;
  'locations.listSubCities': Record<string, never>;
};

/** The `data` of a 200 response, per contract. */
export type ContractOutputs = {
  'billing.applyBoost': { boost_id: string; kind: "premium" | "featured" | "refresh"; status: "scheduled" | "active" | "ended" | "cancelled"; starts_at: string; ends_at: string | null; duration_days: number | null; source: "order" | "subscription" | "grant" | "migration" | "credit" };
  'billing.buyBoost': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'billing.cancelBoost': { credited: boolean; days_credited: number; credit_id: string | null };
  'billing.cancelOrder': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'billing.checkout': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'billing.getBoostPlan': { listing_id: string; status: string; boostable: boolean; blockers: Array<{ kind: "premium" | "featured" | "refresh"; blocker: string | null; next_at: string | null }>; boosts: Array<{ id: string; listing_id: string; kind: "premium" | "featured" | "refresh"; status: "scheduled" | "active" | "ended" | "cancelled"; starts_at: string; ends_at: string | null; duration_days: number | null; cancelled_at: string | null; cancel_reason: string | null; days_credited: number }>; stock: Array<{ kind: "premium" | "featured" | "refresh"; duration_days: number | null; count: number }>; options: Array<{ product_id: string; price_id: string; kind: "premium" | "featured" | "refresh"; duration_days: number | null; pack_size: number | null; name_en: string; name_am: string; currency: "ETB"; total: string; vat_amount: string; subtotal: string; starts_at: string | null; queued: boolean }>; billing_enforce: boolean };
  'billing.getOrder': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'billing.getPaymentInstructions': { order: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> }; reference: string; accounts: Array<{ id: string; bank_name: string; account_name: string; account_number: string; kind: "bank" | "wallet" }>; listing: { id: string; title: string; status: string } | null; receipt_uploaded: boolean };
  'billing.listMyOrders': { items: Array<{ id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> }> };
  'billing.requestReceiptUpload': { key: string; upload_url: string; content_type: string; expires_in: number };
  'billing.submitReceipt': { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; subtotal: string; vat_amount: string; total: string; currency: string; provider: string; expires_at: string; confirmed_at: string | null; rejected_at: string | null; rejection_reason: string | null; cancelled_at: string | null; refunded_at: string | null; created_at: string; items: Array<{ id: string; price_id: string; product_kind: "posting_fee" | "boost_premium" | "boost_featured" | "boost_refresh" | "subscription"; quantity: number; unit_amount: string; target_listing_id: string | null; target_plan_id: string | null; meta: Record<string, unknown> }> };
  'engagement.blockUser': { ok: true };
  'engagement.deleteMessage': { message: { id: string; conversation_id: string; seq: number; sender_id: string | null; mine: boolean; kind: "text" | "image" | "offer" | "viewing" | "system"; body: string | null; attachments: Array<{ key: string; url: string | null }>; ref_offer_id: string | null; ref_viewing_id: string | null; system_code: string | null; system_vars: Record<string, unknown>; client_id: string | null; created_at: string; edited_at: string | null; deleted: boolean } };
  'engagement.editMessage': { message: { id: string; conversation_id: string; seq: number; sender_id: string | null; mine: boolean; kind: "text" | "image" | "offer" | "viewing" | "system"; body: string | null; attachments: Array<{ key: string; url: string | null }>; ref_offer_id: string | null; ref_viewing_id: string | null; system_code: string | null; system_vars: Record<string, unknown>; client_id: string | null; created_at: string; edited_at: string | null; deleted: boolean }; hint: "phone" | "payment" | null };
  'engagement.getConversation': { id: string; listing: { id: string; title: string; price: string; purpose: string; status: string; photo: string | null }; my_role: "seeker" | "lister"; status: "open" | "closed" | "blocked"; closed_reason: string | null; can_send: boolean; counterpart: { id: string; name: string; avatar: string | null; trust_badges: Array<string>; status_badges: Array<string> }; last_message: { kind: "text" | "image" | "offer" | "viewing" | "system"; body: string | null; sender_id: string | null; deleted: boolean; at: string } | null; unread_count: number; muted: boolean; archived: boolean; read_seq: number; counterpart_read_seq: number };
  'engagement.getUnreadCount': { count: number };
  'engagement.hideMessage': { ok: true };
  'engagement.listBlockedUsers': { items: Array<{ profile_id: string; name: string; avatar: string | null; blocked_at: string }> };
  'engagement.listConversations': { items: Array<{ id: string; listing: { id: string; title: string; price: string; purpose: string; status: string; photo: string | null }; my_role: "seeker" | "lister"; status: "open" | "closed" | "blocked"; closed_reason: string | null; can_send: boolean; counterpart: { id: string; name: string; avatar: string | null; trust_badges: Array<string>; status_badges: Array<string> }; last_message: { kind: "text" | "image" | "offer" | "viewing" | "system"; body: string | null; sender_id: string | null; deleted: boolean; at: string } | null; unread_count: number; muted: boolean; archived: boolean }>; next_before: string | null };
  'engagement.listMessages': { items: Array<{ id: string; conversation_id: string; seq: number; sender_id: string | null; mine: boolean; kind: "text" | "image" | "offer" | "viewing" | "system"; body: string | null; attachments: Array<{ key: string; url: string | null }>; ref_offer_id: string | null; ref_viewing_id: string | null; system_code: string | null; system_vars: Record<string, unknown>; client_id: string | null; created_at: string; edited_at: string | null; deleted: boolean }>; has_more: boolean };
  'engagement.markRead': { last_read_message_id: string | null };
  'engagement.openConversation': { conversation_id: string; created: boolean };
  'engagement.reportMessage': { report_id: string };
  'engagement.requestAttachmentUpload': { key: string; upload_url: string; content_type: string; expires_in: number };
  'engagement.sendMessage': { message: { id: string; conversation_id: string; seq: number; sender_id: string | null; mine: boolean; kind: "text" | "image" | "offer" | "viewing" | "system"; body: string | null; attachments: Array<{ key: string; url: string | null }>; ref_offer_id: string | null; ref_viewing_id: string | null; system_code: string | null; system_vars: Record<string, unknown>; client_id: string | null; created_at: string; edited_at: string | null; deleted: boolean }; created: boolean; hint: "phone" | "payment" | null };
  'engagement.setArchived': { archived: boolean; muted: boolean };
  'engagement.setMuted': { archived: boolean; muted: boolean };
  'engagement.unblockUser': { ok: true };
  'identity.getProfileBadges': { trust: Array<"phone_verified" | "verified_owner" | "verified_agency">; status: Array<"pro_member" | "agency_member" | "responds_quickly" | "member_since">; memberSince: number | null };
  'identity.listMyVerifications': { account_type: string | null; phone_verified: boolean; items: Array<{ id: string; kind: "phone" | "identity" | "business_license"; status: "submitted" | "approved" | "rejected" | "revoked"; document_type: string | null; document_no: string | null; name_on_document: string | null; expires_on: string | null; evidence_count: number; submitted_at: string; decided_at: string | null; reason_code: string | null; note: string | null }>; badges: { trust: Array<"phone_verified" | "verified_owner" | "verified_agency">; status: Array<"pro_member" | "agency_member" | "responds_quickly" | "member_since">; memberSince: number | null } };
  'identity.requestEvidenceUpload': { key: string; upload_url: string; content_type: string; expires_in: number };
  'identity.submitVerification': { id: string; kind: "phone" | "identity" | "business_license"; status: "submitted" | "approved" | "rejected" | "revoked"; document_type: string | null; document_no: string | null; name_on_document: string | null; expires_on: string | null; evidence_count: number; submitted_at: string; decided_at: string | null; reason_code: string | null; note: string | null };
  'listings.addMedia': { id: string; storage_url: string; is_primary: boolean; sort_order: number; media_type: "image" | "video"; status: "pending" | "ready" | "failed"; created_at: string };
  'listings.archive': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number }; order?: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } };
  'listings.cancelSubmission': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number }; order?: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } };
  'listings.close': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number }; order?: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } };
  'listings.create': { id: string; owner_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; title: string; description: string | null; price: string; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; neighborhood: string | null; lat: string | null; lng: string | null; is_negotiable: boolean; construction_status: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name: string | null; available_from: string | null; rejection_reason: string | null; published_at: string | null; ranked_at: string | null; expires_at: string | null; created_at: string; updated_at: string; metadata: { bedrooms: number; bathrooms: number; kitchens: number | null; area_sqm: string | null; floor_count: number; is_furnished: boolean; woreda: string | null; has_parking: boolean; has_generator: boolean; has_water_tank: boolean; has_elevator: boolean; has_security_guard: boolean; has_balcony_terrace: boolean; nearby_schools: Array<string>; nearby_hospitals: Array<string>; nearby_markets: Array<string> } | null; pending_revision: { id: string; reasons: Array<string>; changes: { listing?: Record<string, string | number | boolean | null> }; created_at: string } | null };
  'listings.deleteMedia': { id: string };
  'listings.getChecks': { run_id: string | null; trigger: string | null; created_at: string | null; results: Array<{ check: "required_fields" | "text_policy" | "duplicate_photos" | "duplicate_listing" | "price_sanity" | "image_quality"; status: "pass" | "warn" | "fail"; details: Record<string, unknown> }>; summary: { pass: number; warn: number; fail: number } };
  'listings.getMine': { id: string; owner_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; title: string; description: string | null; price: string; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; neighborhood: string | null; lat: string | null; lng: string | null; is_negotiable: boolean; construction_status: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name: string | null; available_from: string | null; rejection_reason: string | null; published_at: string | null; ranked_at: string | null; expires_at: string | null; created_at: string; updated_at: string; metadata: { bedrooms: number; bathrooms: number; kitchens: number | null; area_sqm: string | null; floor_count: number; is_furnished: boolean; woreda: string | null; has_parking: boolean; has_generator: boolean; has_water_tank: boolean; has_elevator: boolean; has_security_guard: boolean; has_balcony_terrace: boolean; nearby_schools: Array<string>; nearby_hospitals: Array<string>; nearby_markets: Array<string> } | null; pending_revision: { id: string; reasons: Array<string>; changes: { listing?: Record<string, string | number | boolean | null> }; created_at: string } | null };
  'listings.getSubmitPlan': { listing_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; kind: "submit" | "resubmit" | "renew"; mode: "slot" | "free_window" | "payment" | "awaiting_payment"; source: "order" | "subscription" | "grant" | "migration" | "credit" | null; duration_days: number | null; options: Array<{ product_id: string; price_id: string; duration_days: number; name_en: string; name_am: string; currency: "ETB"; total: string; vat_amount: string; subtotal: string }>; order: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } | null };
  'listings.listMedia': Array<{ id: string; storage_url: string; is_primary: boolean; sort_order: number; media_type: "image" | "video"; status: "pending" | "ready" | "failed"; created_at: string }>;
  'listings.listMine': { items: Array<{ id: string; title: string; price: string; purpose: "sale" | "rent"; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; sub_city_id: string; subcity_name: string | null; city_name: string | null; rejection_reason: string | null; published_at: string | null; expires_at: string | null; created_at: string; updated_at: string; cover_url: string | null; photo_count: number; pending_revision_id: string | null }>; has_more: boolean };
  'listings.pause': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number }; order?: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } };
  'listings.previewChecks': { run_id: string | null; trigger: string | null; created_at: string | null; results: Array<{ check: "required_fields" | "text_policy" | "duplicate_photos" | "duplicate_listing" | "price_sanity" | "image_quality"; status: "pass" | "warn" | "fail"; details: Record<string, unknown> }>; summary: { pass: number; warn: number; fail: number } };
  'listings.renew': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number }; order?: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } };
  'listings.reopen': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number }; order?: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } };
  'listings.requestVideo': { media_id: string; object_key: string; content_type: string };
  'listings.resume': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number }; order?: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } };
  'listings.saveDraft': { id: string; owner_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; title: string; description: string | null; price: string; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; neighborhood: string | null; lat: string | null; lng: string | null; is_negotiable: boolean; construction_status: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name: string | null; available_from: string | null; rejection_reason: string | null; published_at: string | null; ranked_at: string | null; expires_at: string | null; created_at: string; updated_at: string; metadata: { bedrooms: number; bathrooms: number; kitchens: number | null; area_sqm: string | null; floor_count: number; is_furnished: boolean; woreda: string | null; has_parking: boolean; has_generator: boolean; has_water_tank: boolean; has_elevator: boolean; has_security_guard: boolean; has_balcony_terrace: boolean; nearby_schools: Array<string>; nearby_hospitals: Array<string>; nearby_markets: Array<string> } | null; pending_revision: { id: string; reasons: Array<string>; changes: { listing?: Record<string, string | number | boolean | null> }; created_at: string } | null };
  'listings.setMediaOrder': Array<{ id: string; storage_url: string; is_primary: boolean; sort_order: number; media_type: "image" | "video"; status: "pending" | "ready" | "failed"; created_at: string }>;
  'listings.setPrimaryMedia': Array<{ id: string; storage_url: string; is_primary: boolean; sort_order: number; media_type: "image" | "video"; status: "pending" | "ready" | "failed"; created_at: string }>;
  'listings.submit': { id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; published_at: string | null; expires_at: string | null; auto_published?: boolean; checks?: { pass: number; warn: number; fail: number }; order?: { id: string; reference: string; status: "awaiting_payment" | "payment_submitted" | "confirmed" | "rejected" | "expired" | "cancelled" | "refunded"; total: string; currency: string; expires_at: string } };
  'listings.update': { id: string; owner_id: string; status: "draft" | "pending_payment" | "pending_review" | "active" | "paused" | "under_offer" | "rented" | "sold" | "expired" | "rejected" | "removed" | "archived"; title: string; description: string | null; price: string; property_type: "house" | "apartment" | "condo" | "commercial" | "land"; purpose: "sale" | "rent"; sub_city_id: string; neighborhood: string | null; lat: string | null; lng: string | null; is_negotiable: boolean; construction_status: "off_plan" | "under_construction" | "ready_to_move"; agent_display_name: string | null; available_from: string | null; rejection_reason: string | null; published_at: string | null; ranked_at: string | null; expires_at: string | null; created_at: string; updated_at: string; metadata: { bedrooms: number; bathrooms: number; kitchens: number | null; area_sqm: string | null; floor_count: number; is_furnished: boolean; woreda: string | null; has_parking: boolean; has_generator: boolean; has_water_tank: boolean; has_elevator: boolean; has_security_guard: boolean; has_balcony_terrace: boolean; nearby_schools: Array<string>; nearby_hospitals: Array<string>; nearby_markets: Array<string> } | null; pending_revision: { id: string; reasons: Array<string>; changes: { listing?: Record<string, string | number | boolean | null> }; created_at: string } | null };
  'locations.listCities': Array<{ id: string; name: string }>;
  'locations.listSubCities': Array<{ id: string; name: string; city_id: string; city_name: string }>;
};

/** The endpoint-specific error codes, per contract. */
export type ContractErrors = {
  'billing.applyBoost': 'forbidden' | 'account_suspended' | 'not_found' | 'listing_not_boostable' | 'boost_already_applied' | 'refresh_too_soon' | 'boost_unavailable' | 'invalid_duration';
  'billing.buyBoost': 'forbidden' | 'account_suspended' | 'product_not_found' | 'product_not_available' | 'price_not_set' | 'reference_exhausted' | 'not_found' | 'listing_not_boostable';
  'billing.cancelBoost': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'billing.cancelOrder': 'forbidden' | 'account_suspended' | 'order_not_found' | 'invalid_status';
  'billing.checkout': 'forbidden' | 'account_suspended' | 'empty_quote' | 'too_many_items' | 'invalid_quantity' | 'product_not_found' | 'product_not_available' | 'price_not_set' | 'reference_exhausted';
  'billing.getBoostPlan': 'forbidden' | 'not_found';
  'billing.getOrder': 'order_not_found';
  'billing.getPaymentInstructions': 'order_not_found';
  'billing.listMyOrders': never;
  'billing.requestReceiptUpload': 'forbidden' | 'account_suspended' | 'order_not_found' | 'invalid_status' | 'unsupported_format' | 'file_too_large';
  'billing.submitReceipt': 'forbidden' | 'account_suspended' | 'order_not_found' | 'invalid_status' | 'receipt_key_mismatch' | 'invalid_sha256' | 'invalid_payer_name' | 'invalid_paid_at' | 'receipt_not_uploaded';
  'engagement.blockUser': 'forbidden' | 'account_suspended' | 'cannot_block_self' | 'profile_not_found';
  'engagement.deleteMessage': 'forbidden' | 'account_suspended' | 'message_not_found' | 'delete_window_closed';
  'engagement.editMessage': 'forbidden' | 'account_suspended' | 'message_not_found' | 'edit_window_closed' | 'conversation_closed' | 'conversation_blocked' | 'invalid_message' | 'message_too_long';
  'engagement.getConversation': 'forbidden' | 'account_suspended' | 'conversation_not_found';
  'engagement.getUnreadCount': 'forbidden';
  'engagement.hideMessage': 'forbidden' | 'account_suspended' | 'message_not_found';
  'engagement.listBlockedUsers': 'forbidden' | 'account_suspended';
  'engagement.listConversations': 'forbidden';
  'engagement.listMessages': 'forbidden' | 'account_suspended' | 'conversation_not_found';
  'engagement.markRead': 'forbidden' | 'account_suspended' | 'conversation_not_found' | 'message_not_found';
  'engagement.openConversation': 'forbidden' | 'account_suspended' | 'listing_not_found' | 'listing_unavailable' | 'phone_not_verified' | 'conversation_blocked' | 'conversation_limit_reached';
  'engagement.reportMessage': 'forbidden' | 'account_suspended' | 'message_not_found' | 'invalid_reason' | 'invalid_note' | 'cannot_report_own_message' | 'invalid_message';
  'engagement.requestAttachmentUpload': 'forbidden' | 'account_suspended' | 'conversation_not_found' | 'conversation_closed' | 'conversation_blocked' | 'unsupported_format' | 'file_too_large';
  'engagement.sendMessage': 'forbidden' | 'account_suspended' | 'conversation_not_found' | 'conversation_closed' | 'conversation_blocked' | 'phone_not_verified' | 'invalid_message' | 'message_too_long' | 'too_many_attachments' | 'invalid_attachment_key' | 'attachment_not_uploaded';
  'engagement.setArchived': 'forbidden' | 'account_suspended' | 'conversation_not_found';
  'engagement.setMuted': 'forbidden' | 'account_suspended' | 'conversation_not_found';
  'engagement.unblockUser': 'forbidden' | 'account_suspended';
  'identity.getProfileBadges': never;
  'identity.listMyVerifications': 'forbidden';
  'identity.requestEvidenceUpload': 'forbidden' | 'account_suspended' | 'unsupported_format' | 'file_too_large';
  'identity.submitVerification': 'forbidden' | 'account_suspended' | 'phone_not_verified' | 'wrong_account_type' | 'invalid_document_type' | 'invalid_document_no' | 'invalid_name' | 'invalid_tin' | 'invalid_expiry' | 'expiry_required' | 'invalid_evidence_count' | 'invalid_evidence_key' | 'evidence_not_uploaded' | 'verification_pending' | 'already_verified';
  'listings.addMedia': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found' | 'invalid_media_key' | 'too_many_photos';
  'listings.archive': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.cancelSubmission': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'payment_under_review';
  'listings.close': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'invalid_outcome';
  'listings.create': 'forbidden' | 'account_suspended' | 'invalid_title' | 'invalid_price' | 'invalid_sub_city' | 'invalid_coordinates' | 'invalid_date';
  'listings.deleteMedia': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found';
  'listings.getChecks': 'not_found';
  'listings.getMine': 'not_found';
  'listings.getSubmitPlan': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.listMedia': 'not_found';
  'listings.listMine': never;
  'listings.pause': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.previewChecks': 'not_found';
  'listings.renew': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'phone_not_verified' | 'duration_required' | 'invalid_duration' | 'posting_fee_unavailable' | 'product_not_found' | 'product_not_available' | 'price_not_set' | 'reference_exhausted';
  'listings.reopen': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.requestVideo': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found' | 'unsupported_format' | 'file_too_large' | 'video_already_exists';
  'listings.resume': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status';
  'listings.saveDraft': 'forbidden' | 'account_suspended' | 'invalid_title' | 'invalid_price' | 'invalid_sub_city' | 'invalid_coordinates' | 'invalid_date' | 'not_found' | 'invalid_status';
  'listings.setMediaOrder': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found';
  'listings.setPrimaryMedia': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'media_not_found';
  'listings.submit': 'forbidden' | 'account_suspended' | 'not_found' | 'invalid_status' | 'phone_not_verified' | 'incomplete_listing' | 'duration_required' | 'invalid_duration' | 'posting_fee_unavailable' | 'product_not_found' | 'product_not_available' | 'price_not_set' | 'reference_exhausted';
  'listings.update': 'forbidden' | 'account_suspended' | 'invalid_title' | 'invalid_price' | 'invalid_sub_city' | 'invalid_coordinates' | 'invalid_date' | 'not_found' | 'invalid_status';
  'locations.listCities': never;
  'locations.listSubCities': never;
};
