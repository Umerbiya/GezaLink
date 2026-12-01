// GENERATED FILE — do not edit.
//
// Produced by `apps/api/scripts/generate-client.ts` from
// `apps/api/src/rpc/registry.ts`, which is itself assembled from the live Postgres
// catalog. Regenerate with:
//
//   pnpm --filter @Gezalink/api-server generate:client
//
// 50 routes. Argument types come from the catalog and therefore cannot
// drift from the database. **Return types are not generated** — every function
// builds its own JSON in its body and the catalog does not describe that shape, so
// each call site names its own type (see ./index.ts).
//
// No imports, by design: this file has to type-check under React Native's TS
// config, where there is no Node and no DOM lib.

/** How one route is addressed. */
export type RouteSpec = {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  auth: 'required' | 'public';
  /** Where non-path arguments travel. */
  source: 'query' | 'body';
  /** Postgres argument name → path parameter name. */
  pathBound: Record<string, string>;
  /** Array-typed arguments, which are comma-joined in a query string. */
  arrayArgs: string[];
};

export const ROUTES = {
  become_owner: { method: 'POST', path: '/owner/activate', auth: 'required', source: 'body', pathBound: {}, arrayArgs: [] },
  cancel_my_requirement: { method: 'POST', path: '/requirements/:id/cancel', auth: 'required', source: 'body', pathBound: { p_requirement_id: 'id' }, arrayArgs: [] },
  cancel_showing: { method: 'POST', path: '/showings/:id/cancel', auth: 'required', source: 'body', pathBound: { p_showing_id: 'id' }, arrayArgs: [] },
  confirm_offer_draft: { method: 'POST', path: '/offers/:id/confirm', auth: 'required', source: 'body', pathBound: { p_offer_id: 'id' }, arrayArgs: [] },
  confirm_showing: { method: 'POST', path: '/showings/:id/confirm', auth: 'required', source: 'body', pathBound: { p_showing_id: 'id' }, arrayArgs: [] },
  create_find_me_request: { method: 'POST', path: '/find-me', auth: 'public', source: 'body', pathBound: {}, arrayArgs: ['p_property_types'] },
  create_inquiry: { method: 'POST', path: '/listings/:id/inquiries', auth: 'public', source: 'body', pathBound: { p_listing_id: 'id' }, arrayArgs: [] },
  delete_notification: { method: 'DELETE', path: '/notifications/:id', auth: 'required', source: 'query', pathBound: { p_id: 'id' }, arrayArgs: [] },
  get_boost_options: { method: 'GET', path: '/boost/options', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_broker_status: { method: 'GET', path: '/broker/status', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_my_appointments: { method: 'GET', path: '/showings', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_my_avatar_url: { method: 'GET', path: '/profile/avatar', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_my_boost_requests: { method: 'GET', path: '/boost/requests', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_my_listings: { method: 'GET', path: '/owner/listings', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_my_notifications: { method: 'GET', path: '/notifications', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_my_offers: { method: 'GET', path: '/offers', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_my_requirements: { method: 'GET', path: '/requirements', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_notification_prefs: { method: 'GET', path: '/profile/notification-prefs', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  get_offer_contact: { method: 'GET', path: '/offers/:id/contact', auth: 'required', source: 'query', pathBound: { p_offer_id: 'id' }, arrayArgs: [] },
  get_offer_thread: { method: 'GET', path: '/offers/:id/thread', auth: 'required', source: 'query', pathBound: { p_offer_id: 'id' }, arrayArgs: [] },
  get_public_offer_counts: { method: 'GET', path: '/listings/offer-counts', auth: 'public', source: 'query', pathBound: {}, arrayArgs: ['p_listing_ids'] },
  list_cities: { method: 'GET', path: '/geography/cities', auth: 'public', source: 'query', pathBound: {}, arrayArgs: [] },
  list_sub_cities: { method: 'GET', path: '/geography/sub-cities/active', auth: 'public', source: 'query', pathBound: {}, arrayArgs: [] },
  mark_all_notifications_read: { method: 'POST', path: '/notifications/read-all', auth: 'required', source: 'body', pathBound: {}, arrayArgs: [] },
  mark_notification_read: { method: 'POST', path: '/notifications/:id/read', auth: 'required', source: 'body', pathBound: { p_id: 'id' }, arrayArgs: [] },
  owner_add_listing_media: { method: 'POST', path: '/owner/listings/:id/media', auth: 'required', source: 'body', pathBound: { p_listing_id: 'id' }, arrayArgs: [] },
  owner_clear_deal: { method: 'POST', path: '/owner/listings/:id/clear-deal', auth: 'required', source: 'body', pathBound: { p_id: 'id' }, arrayArgs: [] },
  owner_create_listing: { method: 'POST', path: '/owner/listings', auth: 'required', source: 'body', pathBound: {}, arrayArgs: ['p_nearby_schools', 'p_nearby_hospitals', 'p_nearby_markets'] },
  owner_delete_listing: { method: 'DELETE', path: '/owner/listings/:id', auth: 'required', source: 'query', pathBound: { p_id: 'id' }, arrayArgs: [] },
  owner_delete_listing_media: { method: 'DELETE', path: '/owner/media/:mediaId', auth: 'required', source: 'query', pathBound: { p_media_id: 'mediaId' }, arrayArgs: [] },
  owner_delete_listing_video: { method: 'DELETE', path: '/owner/video/:mediaId', auth: 'required', source: 'query', pathBound: { p_media_id: 'mediaId' }, arrayArgs: [] },
  owner_get_listing: { method: 'GET', path: '/owner/listings/:id', auth: 'required', source: 'query', pathBound: { p_id: 'id' }, arrayArgs: [] },
  owner_get_listing_video: { method: 'GET', path: '/owner/listings/:id/video', auth: 'required', source: 'query', pathBound: { p_listing_id: 'id' }, arrayArgs: [] },
  owner_list_listing_media: { method: 'GET', path: '/owner/listings/:id/media', auth: 'required', source: 'query', pathBound: { p_listing_id: 'id' }, arrayArgs: [] },
  owner_list_offers: { method: 'GET', path: '/owner/offers', auth: 'required', source: 'query', pathBound: {}, arrayArgs: [] },
  owner_renew_listing: { method: 'POST', path: '/owner/listings/:id/renew', auth: 'required', source: 'body', pathBound: { p_id: 'id' }, arrayArgs: [] },
  owner_request_video_upload: { method: 'POST', path: '/owner/listings/:id/video/presign', auth: 'required', source: 'body', pathBound: { p_listing_id: 'id' }, arrayArgs: [] },
  owner_set_media_order: { method: 'PUT', path: '/owner/listings/:id/media/order', auth: 'required', source: 'body', pathBound: { p_listing_id: 'id' }, arrayArgs: ['p_ids'] },
  owner_set_primary_media: { method: 'PUT', path: '/owner/media/:mediaId/primary', auth: 'required', source: 'body', pathBound: { p_media_id: 'mediaId' }, arrayArgs: [] },
  owner_submit_listing: { method: 'POST', path: '/owner/listings/:id/submit', auth: 'required', source: 'body', pathBound: { p_id: 'id' }, arrayArgs: [] },
  owner_update_listing: { method: 'PATCH', path: '/owner/listings/:id', auth: 'required', source: 'body', pathBound: { p_id: 'id' }, arrayArgs: ['p_nearby_schools', 'p_nearby_hospitals', 'p_nearby_markets'] },
  register_push_token: { method: 'POST', path: '/notifications/push-token', auth: 'required', source: 'body', pathBound: {}, arrayArgs: [] },
  report_fall_through: { method: 'POST', path: '/offers/:id/fall-through', auth: 'required', source: 'body', pathBound: { p_offer_id: 'id' }, arrayArgs: [] },
  report_listing: { method: 'POST', path: '/reports/listing', auth: 'required', source: 'body', pathBound: {}, arrayArgs: ['p_reasons'] },
  request_boost: { method: 'POST', path: '/boost/requests', auth: 'required', source: 'body', pathBound: {}, arrayArgs: [] },
  respond_offer: { method: 'POST', path: '/offers/:id/respond', auth: 'required', source: 'body', pathBound: { p_offer_id: 'id' }, arrayArgs: [] },
  submit_offer: { method: 'POST', path: '/offers', auth: 'required', source: 'body', pathBound: {}, arrayArgs: [] },
  update_my_avatar: { method: 'PUT', path: '/profile/avatar', auth: 'required', source: 'body', pathBound: {}, arrayArgs: [] },
  update_notification_prefs: { method: 'PUT', path: '/profile/notification-prefs', auth: 'required', source: 'body', pathBound: {}, arrayArgs: [] },
  withdraw_offer: { method: 'POST', path: '/offers/:id/withdraw', auth: 'required', source: 'body', pathBound: { p_offer_id: 'id' }, arrayArgs: [] },
} as const satisfies Record<string, RouteSpec>;

export type RpcName = keyof typeof ROUTES;

// ---------------------------------------------------------------------------
// Argument types, one per route
// ---------------------------------------------------------------------------

/** `POST /owner/activate` — Grant the signed-in tenant the owner capability (idempotent). Takes no arguments. */
export type BecomeOwnerArgs = Record<never, never>;

/** `POST /requirements/:id/cancel` — Customer cancels one of their active requirements. */
export type CancelMyRequirementArgs = {
  p_requirement_id: string | null;
};

/** `POST /showings/:id/cancel` — Cancel a showing. */
export type CancelShowingArgs = {
  p_showing_id: string | null;
};

/** `POST /offers/:id/confirm` — Customer confirms an advisor-drafted offer, submitting it. */
export type ConfirmOfferDraftArgs = {
  p_offer_id: string | null;
};

/** `POST /showings/:id/confirm` — Confirm a requested showing. */
export type ConfirmShowingArgs = {
  p_showing_id: string | null;
};

/** `POST /find-me` — Submit a "find me a place" request. */
export type CreateFindMeRequestArgs = {
  p_contact: string | null;
  p_name?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_purpose?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_property_types?: string[] | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_sub_city_id?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_budget_min?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_budget_max?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_bedrooms_min?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_bathrooms_min?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_area_min?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_area_max?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_move_in_from?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_move_in_to?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_occupant_count?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_notes?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_saved_search_id?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_device_id?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_sub_city_name?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `POST /listings/:id/inquiries` — Record a contact-property inquiry on a managed listing. */
export type CreateInquiryArgs = {
  p_listing_id: string | null;
  p_device_id?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `DELETE /notifications/:id` — Delete one notification. */
export type DeleteNotificationArgs = {
  p_id: string | null;
};

/** `GET /boost/options` — Boost packages and the banks to pay them into. Takes no arguments. */
export type GetBoostOptionsArgs = Record<never, never>;

/** `GET /broker/status` — Whether the caller is an approved broker. Takes no arguments. */
export type GetBrokerStatusArgs = Record<never, never>;

/** `GET /showings` — The caller's upcoming showings. Takes no arguments. */
export type GetMyAppointmentsArgs = Record<never, never>;

/** `GET /profile/avatar` — The caller's avatar object key. Takes no arguments. */
export type GetMyAvatarUrlArgs = Record<never, never>;

/** `GET /boost/requests` — The caller's boost requests. Takes no arguments. */
export type GetMyBoostRequestsArgs = Record<never, never>;

/** `GET /owner/listings` — The caller's own listings. Takes no arguments. */
export type GetMyListingsArgs = Record<never, never>;

/** `GET /notifications` — The caller's in-app notifications. Takes no arguments. */
export type GetMyNotificationsArgs = Record<never, never>;

/** `GET /offers` — The caller's offers, paged. */
export type GetMyOffersArgs = {
  p_limit?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_cursor_updated_at?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_cursor_id?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `GET /requirements` — The caller's requirements with status, criteria, advisor card and counts. Takes no arguments. */
export type GetMyRequirementsArgs = Record<never, never>;

/** `GET /profile/notification-prefs` — The caller's notification channel preferences. Takes no arguments. */
export type GetNotificationPrefsArgs = Record<never, never>;

/** `GET /offers/:id/contact` — The counterparty's contact details on an accepted offer. */
export type GetOfferContactArgs = {
  p_offer_id: string | null;
};

/** `GET /offers/:id/thread` — The negotiation event thread. */
export type GetOfferThreadArgs = {
  p_offer_id: string | null;
};

/** `GET /listings/offer-counts` — Active negotiation counts for a set of listings. */
export type GetPublicOfferCountsArgs = {
  p_listing_ids: string[] | null;
};

/** `GET /geography/cities` — Active cities, alphabetical. Takes no arguments. */
export type ListCitiesArgs = Record<never, never>;

/** `GET /geography/sub-cities/active` — Active sub-cities with their parent city name. Takes no arguments. */
export type ListSubCitiesArgs = Record<never, never>;

/** `POST /notifications/read-all` — Mark every notification read. Takes no arguments. */
export type MarkAllNotificationsReadArgs = Record<never, never>;

/** `POST /notifications/:id/read` — Mark one notification read. */
export type MarkNotificationReadArgs = {
  p_id: string | null;
};

/** `POST /owner/listings/:id/media` — Attach an uploaded image to a listing. */
export type OwnerAddListingMediaArgs = {
  p_listing_id: string | null;
  p_storage_url: string | null;
  p_is_primary?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_sort_order?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `POST /owner/listings/:id/clear-deal` — Remove the discount from an owner listing. */
export type OwnerClearDealArgs = {
  p_id: string | null;
};

/** `POST /owner/listings` — Create a draft owner listing. */
export type OwnerCreateListingArgs = {
  p_title: string | null;
  p_description: string | null;
  p_price: string | number | null;
  p_property_type: string | null;
  p_purpose: string | null;
  p_sub_city_id: string | null;
  p_bedrooms?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_bathrooms?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_area_sqm?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_is_furnished?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_parking?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_generator?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_water_tank?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_elevator?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_security_guard?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_balcony_terrace?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_lat?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_lng?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_floor_count?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_woreda?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_is_negotiable?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_construction_status?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_kitchens?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_nearby_schools?: string[] | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_nearby_hospitals?: string[] | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_nearby_markets?: string[] | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_deal_price?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_deal_expires_at?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `DELETE /owner/listings/:id` — Soft-delete an owner listing. */
export type OwnerDeleteListingArgs = {
  p_id: string | null;
};

/** `DELETE /owner/media/:mediaId` — Delete one media row. */
export type OwnerDeleteListingMediaArgs = {
  p_media_id: string | null;
};

/** `DELETE /owner/video/:mediaId` — Delete a listing's video. */
export type OwnerDeleteListingVideoArgs = {
  p_media_id: string | null;
};

/** `GET /owner/listings/:id` — One owner listing with its metadata. */
export type OwnerGetListingArgs = {
  p_id: string | null;
};

/** `GET /owner/listings/:id/video` — A listing's video row, if any. */
export type OwnerGetListingVideoArgs = {
  p_listing_id: string | null;
};

/** `GET /owner/listings/:id/media` — A listing's media rows, ordered. */
export type OwnerListListingMediaArgs = {
  p_listing_id: string | null;
};

/** `GET /owner/offers` — Offers on the caller's listings, paged. */
export type OwnerListOffersArgs = {
  p_limit?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_cursor_updated_at?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_cursor_id?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_bucket?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `POST /owner/listings/:id/renew` — Renew a live owner listing. */
export type OwnerRenewListingArgs = {
  p_id: string | null;
};

/** `POST /owner/listings/:id/video/presign` — Reserve a video slot and return its upload target. */
export type OwnerRequestVideoUploadArgs = {
  p_listing_id: string | null;
  p_content_type: string | null;
  p_size_bytes: number | null;
};

/** `PUT /owner/listings/:id/media/order` — Reorder a listing's media. */
export type OwnerSetMediaOrderArgs = {
  p_listing_id: string | null;
  p_ids: string[] | null;
};

/** `PUT /owner/media/:mediaId/primary` — Make one media row the listing cover. */
export type OwnerSetPrimaryMediaArgs = {
  p_media_id: string | null;
};

/** `POST /owner/listings/:id/submit` — Submit a draft listing for review. */
export type OwnerSubmitListingArgs = {
  p_id: string | null;
};

/** `PATCH /owner/listings/:id` — Update an owner listing. */
export type OwnerUpdateListingArgs = {
  p_id: string | null;
  p_title: string | null;
  p_description: string | null;
  p_price: string | number | null;
  p_property_type: string | null;
  p_purpose: string | null;
  p_sub_city_id: string | null;
  p_bedrooms?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_bathrooms?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_area_sqm?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_is_furnished?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_parking?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_generator?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_water_tank?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_elevator?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_security_guard?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_balcony_terrace?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_lat?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_lng?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_floor_count?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_woreda?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_is_negotiable?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_construction_status?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_kitchens?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_nearby_schools?: string[] | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_nearby_hospitals?: string[] | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_nearby_markets?: string[] | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_deal_price?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_deal_expires_at?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `POST /notifications/push-token` — Register an Expo push token for this device. */
export type RegisterPushTokenArgs = {
  p_token: string | null;
  p_platform?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `POST /offers/:id/fall-through` — Report that an accepted deal fell through. */
export type ReportFallThroughArgs = {
  p_offer_id: string | null;
};

/** `POST /reports/listing` — Report a listing. */
export type ReportListingArgs = {
  p_listing_id: string | null;
  p_reasons: string[] | null;
  p_note?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `POST /boost/requests` — Request a boost on an owner listing. */
export type RequestBoostArgs = {
  p_listing_id: string | null;
  p_package_id: string | null;
  p_bank_account_id: string | null;
  p_bank_reference: string | null;
};

/** `POST /offers/:id/respond` — Accept, decline or counter an offer. */
export type RespondOfferArgs = {
  p_offer_id: string | null;
  p_action: string | null;
  p_counter_amount?: string | number | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `POST /offers` — Tenant submits an offer. */
export type SubmitOfferArgs = {
  p_listing_id: string | null;
  p_amount: string | number | null;
  p_occupant_count: number | null;
  p_move_in_date: string | null;
  p_lease_duration_months?: number | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_occupant_type?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_has_pets?: boolean | null; // optional: omit the key to use the Postgres default; null sets NULL
  p_move_in_end?: string | null; // optional: omit the key to use the Postgres default; null sets NULL
};

/** `PUT /profile/avatar` — Set the caller's avatar object key. */
export type UpdateMyAvatarArgs = {
  p_avatar_url: string | null;
};

/** `PUT /profile/notification-prefs` — Replace the notification channel preferences. */
export type UpdateNotificationPrefsArgs = {
  p_prefs: unknown | null;
};

/** `POST /offers/:id/withdraw` — Tenant withdraws their offer. */
export type WithdrawOfferArgs = {
  p_offer_id: string | null;
};

/** Every route's argument type, keyed by name. */
export type RpcArgs = {
  become_owner: BecomeOwnerArgs;
  cancel_my_requirement: CancelMyRequirementArgs;
  cancel_showing: CancelShowingArgs;
  confirm_offer_draft: ConfirmOfferDraftArgs;
  confirm_showing: ConfirmShowingArgs;
  create_find_me_request: CreateFindMeRequestArgs;
  create_inquiry: CreateInquiryArgs;
  delete_notification: DeleteNotificationArgs;
  get_boost_options: GetBoostOptionsArgs;
  get_broker_status: GetBrokerStatusArgs;
  get_my_appointments: GetMyAppointmentsArgs;
  get_my_avatar_url: GetMyAvatarUrlArgs;
  get_my_boost_requests: GetMyBoostRequestsArgs;
  get_my_listings: GetMyListingsArgs;
  get_my_notifications: GetMyNotificationsArgs;
  get_my_offers: GetMyOffersArgs;
  get_my_requirements: GetMyRequirementsArgs;
  get_notification_prefs: GetNotificationPrefsArgs;
  get_offer_contact: GetOfferContactArgs;
  get_offer_thread: GetOfferThreadArgs;
  get_public_offer_counts: GetPublicOfferCountsArgs;
  list_cities: ListCitiesArgs;
  list_sub_cities: ListSubCitiesArgs;
  mark_all_notifications_read: MarkAllNotificationsReadArgs;
  mark_notification_read: MarkNotificationReadArgs;
  owner_add_listing_media: OwnerAddListingMediaArgs;
  owner_clear_deal: OwnerClearDealArgs;
  owner_create_listing: OwnerCreateListingArgs;
  owner_delete_listing: OwnerDeleteListingArgs;
  owner_delete_listing_media: OwnerDeleteListingMediaArgs;
  owner_delete_listing_video: OwnerDeleteListingVideoArgs;
  owner_get_listing: OwnerGetListingArgs;
  owner_get_listing_video: OwnerGetListingVideoArgs;
  owner_list_listing_media: OwnerListListingMediaArgs;
  owner_list_offers: OwnerListOffersArgs;
  owner_renew_listing: OwnerRenewListingArgs;
  owner_request_video_upload: OwnerRequestVideoUploadArgs;
  owner_set_media_order: OwnerSetMediaOrderArgs;
  owner_set_primary_media: OwnerSetPrimaryMediaArgs;
  owner_submit_listing: OwnerSubmitListingArgs;
  owner_update_listing: OwnerUpdateListingArgs;
  register_push_token: RegisterPushTokenArgs;
  report_fall_through: ReportFallThroughArgs;
  report_listing: ReportListingArgs;
  request_boost: RequestBoostArgs;
  respond_offer: RespondOfferArgs;
  submit_offer: SubmitOfferArgs;
  update_my_avatar: UpdateMyAvatarArgs;
  update_notification_prefs: UpdateNotificationPrefsArgs;
  withdraw_offer: WithdrawOfferArgs;
};
