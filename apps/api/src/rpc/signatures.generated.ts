// GENERATED FILE — do not edit.
//
// Produced by `apps/api/scripts/generate-signatures.ts` from
// `infra/postgres/extracted/{functions-index.txt,functions.sql}`, the Phase 0
// measurement of the live database. Regenerate with:
//
//   pnpm --filter @Gezalink/api-server generate:signatures
//
// `src/__tests__/registry.test.ts` re-derives these from the same extraction, so
// a stale copy of this file fails the test suite rather than production.
//
// 50 functions. Postgres types in use: boolean, date, integer, jsonb, numeric, text, text[], timestamp with time zone, uuid, uuid[].

export type PgType =
  | 'boolean'
  | 'date'
  | 'integer'
  | 'jsonb'
  | 'numeric'
  | 'text'
  | 'text[]'
  | 'timestamp with time zone'
  | 'uuid'
  | 'uuid[]';

export type ArgSpec = { name: string; pgType: PgType; required: boolean };

/**
 * What `callRpcAs` needs: `json`/`jsonb`/`text`/`uuid` are scalar returns read
 * from a single `result` column, `void` is a call made for its effect, and
 * `set` means `RETURNS TABLE(...)` — which must be called as
 * `SELECT * FROM fn(...)` to produce the row array PostgREST returned.
 */
export type ReturnKind = 'json' | 'jsonb' | 'text' | 'uuid' | 'void' | 'set';

export type Signature = { returns: ReturnKind; args: ArgSpec[] };

export const SIGNATURES: Record<string, Signature> = {
  become_owner: { returns: 'text', args: [] },
  cancel_my_requirement: { returns: 'json', args: [
    { name: 'p_requirement_id', pgType: 'uuid', required: true },
  ] },
  cancel_showing: { returns: 'jsonb', args: [
    { name: 'p_showing_id', pgType: 'uuid', required: true },
  ] },
  confirm_offer_draft: { returns: 'jsonb', args: [
    { name: 'p_offer_id', pgType: 'uuid', required: true },
  ] },
  confirm_showing: { returns: 'jsonb', args: [
    { name: 'p_showing_id', pgType: 'uuid', required: true },
  ] },
  create_find_me_request: { returns: 'jsonb', args: [
    { name: 'p_contact', pgType: 'text', required: true },
    { name: 'p_name', pgType: 'text', required: false },
    { name: 'p_purpose', pgType: 'text', required: false },
    { name: 'p_property_types', pgType: 'text[]', required: false },
    { name: 'p_sub_city_id', pgType: 'uuid', required: false },
    { name: 'p_budget_min', pgType: 'numeric', required: false },
    { name: 'p_budget_max', pgType: 'numeric', required: false },
    { name: 'p_bedrooms_min', pgType: 'integer', required: false },
    { name: 'p_bathrooms_min', pgType: 'integer', required: false },
    { name: 'p_area_min', pgType: 'integer', required: false },
    { name: 'p_area_max', pgType: 'integer', required: false },
    { name: 'p_move_in_from', pgType: 'date', required: false },
    { name: 'p_move_in_to', pgType: 'date', required: false },
    { name: 'p_occupant_count', pgType: 'integer', required: false },
    { name: 'p_notes', pgType: 'text', required: false },
    { name: 'p_saved_search_id', pgType: 'uuid', required: false },
    { name: 'p_device_id', pgType: 'text', required: false },
    { name: 'p_sub_city_name', pgType: 'text', required: false },
  ] },
  create_inquiry: { returns: 'jsonb', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
    { name: 'p_device_id', pgType: 'text', required: false },
    { name: 'p_ip', pgType: 'text', required: false },
  ] },
  delete_notification: { returns: 'jsonb', args: [
    { name: 'p_id', pgType: 'uuid', required: true },
  ] },
  get_boost_options: { returns: 'json', args: [] },
  get_broker_status: { returns: 'json', args: [] },
  get_my_appointments: { returns: 'jsonb', args: [] },
  get_my_avatar_url: { returns: 'text', args: [] },
  get_my_boost_requests: { returns: 'json', args: [] },
  get_my_listings: { returns: 'json', args: [] },
  get_my_notifications: { returns: 'jsonb', args: [] },
  get_my_offers: { returns: 'json', args: [
    { name: 'p_limit', pgType: 'integer', required: false },
    { name: 'p_cursor_updated_at', pgType: 'timestamp with time zone', required: false },
    { name: 'p_cursor_id', pgType: 'uuid', required: false },
  ] },
  get_my_requirements: { returns: 'json', args: [] },
  get_notification_prefs: { returns: 'jsonb', args: [] },
  get_offer_contact: { returns: 'jsonb', args: [
    { name: 'p_offer_id', pgType: 'uuid', required: true },
  ] },
  get_offer_thread: { returns: 'json', args: [
    { name: 'p_offer_id', pgType: 'uuid', required: true },
  ] },
  get_public_offer_counts: { returns: 'set', args: [
    { name: 'p_listing_ids', pgType: 'uuid[]', required: true },
  ] },
  list_cities: { returns: 'jsonb', args: [] },
  list_sub_cities: { returns: 'jsonb', args: [] },
  mark_all_notifications_read: { returns: 'jsonb', args: [] },
  mark_notification_read: { returns: 'jsonb', args: [
    { name: 'p_id', pgType: 'uuid', required: true },
  ] },
  owner_add_listing_media: { returns: 'uuid', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
    { name: 'p_storage_url', pgType: 'text', required: true },
    { name: 'p_is_primary', pgType: 'boolean', required: false },
    { name: 'p_sort_order', pgType: 'integer', required: false },
  ] },
  owner_clear_deal: { returns: 'void', args: [
    { name: 'p_id', pgType: 'uuid', required: true },
  ] },
  owner_create_listing: { returns: 'uuid', args: [
    { name: 'p_title', pgType: 'text', required: true },
    { name: 'p_description', pgType: 'text', required: true },
    { name: 'p_price', pgType: 'numeric', required: true },
    { name: 'p_property_type', pgType: 'text', required: true },
    { name: 'p_purpose', pgType: 'text', required: true },
    { name: 'p_sub_city_id', pgType: 'uuid', required: true },
    { name: 'p_bedrooms', pgType: 'integer', required: false },
    { name: 'p_bathrooms', pgType: 'integer', required: false },
    { name: 'p_area_sqm', pgType: 'numeric', required: false },
    { name: 'p_is_furnished', pgType: 'boolean', required: false },
    { name: 'p_has_parking', pgType: 'boolean', required: false },
    { name: 'p_has_generator', pgType: 'boolean', required: false },
    { name: 'p_has_water_tank', pgType: 'boolean', required: false },
    { name: 'p_has_elevator', pgType: 'boolean', required: false },
    { name: 'p_has_security_guard', pgType: 'boolean', required: false },
    { name: 'p_has_balcony_terrace', pgType: 'boolean', required: false },
    { name: 'p_lat', pgType: 'numeric', required: false },
    { name: 'p_lng', pgType: 'numeric', required: false },
    { name: 'p_floor_count', pgType: 'integer', required: false },
    { name: 'p_woreda', pgType: 'text', required: false },
    { name: 'p_is_negotiable', pgType: 'boolean', required: false },
    { name: 'p_construction_status', pgType: 'text', required: false },
    { name: 'p_kitchens', pgType: 'integer', required: false },
    { name: 'p_nearby_schools', pgType: 'text[]', required: false },
    { name: 'p_nearby_hospitals', pgType: 'text[]', required: false },
    { name: 'p_nearby_markets', pgType: 'text[]', required: false },
    { name: 'p_deal_price', pgType: 'numeric', required: false },
    { name: 'p_deal_expires_at', pgType: 'timestamp with time zone', required: false },
  ] },
  owner_delete_listing: { returns: 'void', args: [
    { name: 'p_id', pgType: 'uuid', required: true },
  ] },
  owner_delete_listing_media: { returns: 'void', args: [
    { name: 'p_media_id', pgType: 'uuid', required: true },
  ] },
  owner_delete_listing_video: { returns: 'void', args: [
    { name: 'p_media_id', pgType: 'uuid', required: true },
  ] },
  owner_get_listing: { returns: 'json', args: [
    { name: 'p_id', pgType: 'uuid', required: true },
  ] },
  owner_get_listing_video: { returns: 'jsonb', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
  ] },
  owner_list_listing_media: { returns: 'json', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
  ] },
  owner_list_offers: { returns: 'json', args: [
    { name: 'p_limit', pgType: 'integer', required: false },
    { name: 'p_cursor_updated_at', pgType: 'timestamp with time zone', required: false },
    { name: 'p_cursor_id', pgType: 'uuid', required: false },
    { name: 'p_bucket', pgType: 'text', required: false },
  ] },
  owner_renew_listing: { returns: 'text', args: [
    { name: 'p_id', pgType: 'uuid', required: true },
  ] },
  owner_request_video_upload: { returns: 'jsonb', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
    { name: 'p_content_type', pgType: 'text', required: true },
    { name: 'p_size_bytes', pgType: 'integer', required: true },
  ] },
  owner_set_media_order: { returns: 'void', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
    { name: 'p_ids', pgType: 'uuid[]', required: true },
  ] },
  owner_set_primary_media: { returns: 'void', args: [
    { name: 'p_media_id', pgType: 'uuid', required: true },
  ] },
  owner_submit_listing: { returns: 'text', args: [
    { name: 'p_id', pgType: 'uuid', required: true },
  ] },
  owner_update_listing: { returns: 'text', args: [
    { name: 'p_id', pgType: 'uuid', required: true },
    { name: 'p_title', pgType: 'text', required: true },
    { name: 'p_description', pgType: 'text', required: true },
    { name: 'p_price', pgType: 'numeric', required: true },
    { name: 'p_property_type', pgType: 'text', required: true },
    { name: 'p_purpose', pgType: 'text', required: true },
    { name: 'p_sub_city_id', pgType: 'uuid', required: true },
    { name: 'p_bedrooms', pgType: 'integer', required: false },
    { name: 'p_bathrooms', pgType: 'integer', required: false },
    { name: 'p_area_sqm', pgType: 'numeric', required: false },
    { name: 'p_is_furnished', pgType: 'boolean', required: false },
    { name: 'p_has_parking', pgType: 'boolean', required: false },
    { name: 'p_has_generator', pgType: 'boolean', required: false },
    { name: 'p_has_water_tank', pgType: 'boolean', required: false },
    { name: 'p_has_elevator', pgType: 'boolean', required: false },
    { name: 'p_has_security_guard', pgType: 'boolean', required: false },
    { name: 'p_has_balcony_terrace', pgType: 'boolean', required: false },
    { name: 'p_lat', pgType: 'numeric', required: false },
    { name: 'p_lng', pgType: 'numeric', required: false },
    { name: 'p_floor_count', pgType: 'integer', required: false },
    { name: 'p_woreda', pgType: 'text', required: false },
    { name: 'p_is_negotiable', pgType: 'boolean', required: false },
    { name: 'p_construction_status', pgType: 'text', required: false },
    { name: 'p_kitchens', pgType: 'integer', required: false },
    { name: 'p_nearby_schools', pgType: 'text[]', required: false },
    { name: 'p_nearby_hospitals', pgType: 'text[]', required: false },
    { name: 'p_nearby_markets', pgType: 'text[]', required: false },
    { name: 'p_deal_price', pgType: 'numeric', required: false },
    { name: 'p_deal_expires_at', pgType: 'timestamp with time zone', required: false },
  ] },
  register_push_token: { returns: 'jsonb', args: [
    { name: 'p_token', pgType: 'text', required: true },
    { name: 'p_platform', pgType: 'text', required: false },
  ] },
  report_fall_through: { returns: 'jsonb', args: [
    { name: 'p_offer_id', pgType: 'uuid', required: true },
  ] },
  report_listing: { returns: 'uuid', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
    { name: 'p_reasons', pgType: 'text[]', required: true },
    { name: 'p_note', pgType: 'text', required: false },
  ] },
  request_boost: { returns: 'uuid', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
    { name: 'p_package_id', pgType: 'uuid', required: true },
    { name: 'p_bank_account_id', pgType: 'uuid', required: true },
    { name: 'p_bank_reference', pgType: 'text', required: true },
  ] },
  respond_offer: { returns: 'jsonb', args: [
    { name: 'p_offer_id', pgType: 'uuid', required: true },
    { name: 'p_action', pgType: 'text', required: true },
    { name: 'p_counter_amount', pgType: 'numeric', required: false },
  ] },
  submit_offer: { returns: 'uuid', args: [
    { name: 'p_listing_id', pgType: 'uuid', required: true },
    { name: 'p_amount', pgType: 'numeric', required: true },
    { name: 'p_occupant_count', pgType: 'integer', required: true },
    { name: 'p_move_in_date', pgType: 'date', required: true },
    { name: 'p_lease_duration_months', pgType: 'integer', required: false },
    { name: 'p_occupant_type', pgType: 'text', required: false },
    { name: 'p_has_pets', pgType: 'boolean', required: false },
    { name: 'p_move_in_end', pgType: 'date', required: false },
  ] },
  update_my_avatar: { returns: 'jsonb', args: [
    { name: 'p_avatar_url', pgType: 'text', required: true },
  ] },
  update_notification_prefs: { returns: 'jsonb', args: [
    { name: 'p_prefs', pgType: 'jsonb', required: true },
  ] },
  withdraw_offer: { returns: 'void', args: [
    { name: 'p_offer_id', pgType: 'uuid', required: true },
  ] },
};
