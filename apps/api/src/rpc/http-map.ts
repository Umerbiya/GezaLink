/**
 * The one hand-authored half of the RPC registry: how each Postgres function is
 * addressed over HTTP.
 *
 * Everything else about a function — its argument names, their Postgres types,
 * which are optional, and what it returns — is **generated** from the live
 * catalog into `./signatures.generated.ts`, because those are facts about the
 * database and transcribing them by hand is how a `numeric` quietly becomes a
 * `text`. What cannot be generated is the method, the path, and who may call it.
 * That is this file.
 *
 * ---------------------------------------------------------------------------
 * Appendix A is 51 routes. The mobile apps call 84 functions.
 * ---------------------------------------------------------------------------
 * The plan's Appendix A lists 51 RPCs and Phase 0 measured "49, all present
 * live". Both undercount. Counted from the call sites in
 * `marketplace-app/src/**` and `partner-app/src/**`, the real number is **84**,
 * and the 35 the appendix omits are not an edge — they are the whole of
 * `partner-app`'s working day:
 *
 *   broker dashboard · calendar slots (block/unblock/reschedule) · deals and
 *   payouts (list/get/preview/close/payment accounts) · agreements
 *   (draft/tenant-signed/owner-signed/photo) · broker listings CRUD
 *   (upsert/status/delete/renew/clear-deal) · the showing lifecycle
 *   (start/verify-code/complete) · notification preferences · the broker
 *   application
 *
 * Appendix A also lists two functions **no mobile app calls**:
 * `submit_offer_on_behalf` and `respond_offer_on_behalf`. Those are portal-side
 * (`packages/api/src/public/offers.ts`, called by staff acting for
 * a customer) and reach Postgres in-process through `packages/api/src/rpc.ts`.
 * Exposing them over the mobile REST surface would put "act as another user"
 * on an endpoint two consumer apps can reach, so they are deliberately **not**
 * here. See `docs/api/phase-3-findings.md` §1.
 *
 * ---------------------------------------------------------------------------
 * `auth` is read from the function body, never from the GRANT
 * ---------------------------------------------------------------------------
 * Supabase granted `EXECUTE ... TO anon` on **all 84** of these (and on
 * `_require_broker` too — it is a blanket default, not a decision). So the grant
 * says nothing about who may call what. The real boundary is inside each body:
 * `_require_broker()`, a `raise 'not_authenticated'`, or
 * a `where owner_id = auth.uid()` that silently matches nothing for a guest.
 *
 * `auth: 'required'` is therefore the default for every entry, and `'public'`
 * appears only where a guest call is a real product flow — reference data, the
 * public "N people negotiating" badge, and the two guest contact paths (inquiry, find-me) that
 * take a `p_device_id` precisely because there is no `auth.uid()` yet.
 * `registry.test.ts` pins that allow-list, so adding a sixth public route means
 * changing a test that says out loud why.
 *
 * ---------------------------------------------------------------------------
 * Four deviations from Appendix A's paths, each forced by the signature
 * ---------------------------------------------------------------------------
 * Appendix A was written without the signatures in hand, and four of its paths
 * name a resource the function does not take as an argument. A path parameter
 * that binds to nothing is worse than a different path: it looks authoritative
 * and is ignored.
 *
 *   `owner_set_primary_media`   A-A: PUT  /v1/owner/listings/:id/media/primary
 *                               here: PUT /v1/owner/media/:mediaId/primary
 *                               (takes only `p_media_id` — no listing id)
 *   `owner_delete_listing_video` A-A: DELETE /v1/owner/listings/:id/video
 *                               here: DELETE /v1/owner/video/:mediaId
 *                               (takes `p_media_id`, not a listing id)
 *   `broker_delete_listing_video` same, under /v1/broker
 *   `get_public_offer_counts`   A-A: GET /v1/listings/:id/offer-counts
 *                               here: GET /v1/listings/offer-counts?ids=a,b,c
 *                               (takes `uuid[]` — it is the batch call the
 *                               listing *feed* makes, one request for the page)
 *
 * And one addition: `list_sub_cities` (an RPC, active sub-cities only, its own
 * shape) collides with Appendix A's `mobile_sub_cities` view read at
 * `GET /v1/geography/sub-cities`. Both are live and both are called, so the RPC
 * takes `/v1/geography/sub-cities/active`.
 */

/** Which mobile app calls it — carried through to the OpenAPI tags. */
export type RpcApp = 'marketplace' | 'partner' | 'both';

export type HttpMapping = {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  /**
   * `'required'` → 401 without a session, and the RPC runs as `authenticated`.
   * `'public'`   → runs as `anon` when there is no session, as the caller when
   *                there is. Only for the five verified guest flows.
   */
  auth: 'required' | 'public';
  app: RpcApp;
  /**
   * Postgres arg name → path parameter name. Anything not listed comes from the
   * query string on GET/DELETE and from the JSON body otherwise.
   */
  params?: Record<string, string>;
  /**
   * Postgres arg name → a value the **server** supplies from the request, never
   * the client. Today only `'ip'` (the caller's address, `req.ip`). Such an
   * argument is removed from the input schema, so a body that names it is a 422:
   * `create_inquiry`'s per-IP velocity guard is worthless if the caller picks
   * the IP it is counted against.
   */
  serverBound?: Record<string, 'ip'>;
  /** One line for the OpenAPI summary. */
  summary: string;
};

export const HTTP_MAP: Record<string, HttpMapping> = {
  // ── Geography (reference data, guest-callable) ─────────────────────────────
  list_cities: {
    method: 'GET', path: '/geography/cities', auth: 'public', app: 'both',
    summary: 'Active cities, alphabetical.',
  },
  list_sub_cities: {
    method: 'GET', path: '/geography/sub-cities/active', auth: 'public', app: 'both',
    summary: 'Active sub-cities with their parent city name.',
  },

  // ── Owner self-listing (marketplace-app) ──────────────────────────────────
  become_owner: {
    method: 'POST', path: '/owner/activate', auth: 'required', app: 'marketplace',
    summary: 'Grant the signed-in tenant the owner capability (idempotent).',
  },
  owner_create_listing: {
    method: 'POST', path: '/owner/listings', auth: 'required', app: 'marketplace',
    summary: 'Create a draft owner listing.',
  },
  get_my_listings: {
    method: 'GET', path: '/owner/listings', auth: 'required', app: 'marketplace',
    summary: "The caller's own listings.",
  },
  owner_get_listing: {
    method: 'GET', path: '/owner/listings/:id', auth: 'required', app: 'marketplace',
    params: { p_id: 'id' },
    summary: 'One owner listing with its metadata.',
  },
  owner_update_listing: {
    method: 'PATCH', path: '/owner/listings/:id', auth: 'required', app: 'marketplace',
    params: { p_id: 'id' },
    summary: 'Update an owner listing.',
  },
  owner_submit_listing: {
    method: 'POST', path: '/owner/listings/:id/submit', auth: 'required', app: 'marketplace',
    params: { p_id: 'id' },
    summary: 'Submit a draft listing for review.',
  },
  owner_delete_listing: {
    method: 'DELETE', path: '/owner/listings/:id', auth: 'required', app: 'marketplace',
    params: { p_id: 'id' },
    summary: 'Soft-delete an owner listing.',
  },
  owner_renew_listing: {
    method: 'POST', path: '/owner/listings/:id/renew', auth: 'required', app: 'marketplace',
    params: { p_id: 'id' },
    summary: 'Renew a live owner listing.',
  },
  owner_clear_deal: {
    method: 'POST', path: '/owner/listings/:id/clear-deal', auth: 'required', app: 'marketplace',
    params: { p_id: 'id' },
    summary: 'Remove the discount from an owner listing.',
  },
  owner_add_listing_media: {
    method: 'POST', path: '/owner/listings/:id/media', auth: 'required', app: 'marketplace',
    params: { p_listing_id: 'id' },
    summary: 'Attach an uploaded image to a listing.',
  },
  owner_list_listing_media: {
    method: 'GET', path: '/owner/listings/:id/media', auth: 'required', app: 'marketplace',
    params: { p_listing_id: 'id' },
    summary: "A listing's media rows, ordered.",
  },
  owner_delete_listing_media: {
    method: 'DELETE', path: '/owner/media/:mediaId', auth: 'required', app: 'marketplace',
    params: { p_media_id: 'mediaId' },
    summary: 'Delete one media row.',
  },
  owner_set_primary_media: {
    // Deviates from Appendix A — see the header. Takes only p_media_id.
    method: 'PUT', path: '/owner/media/:mediaId/primary', auth: 'required', app: 'marketplace',
    params: { p_media_id: 'mediaId' },
    summary: 'Make one media row the listing cover.',
  },
  owner_set_media_order: {
    method: 'PUT', path: '/owner/listings/:id/media/order', auth: 'required', app: 'marketplace',
    params: { p_listing_id: 'id' },
    summary: 'Reorder a listing\'s media.',
  },
  owner_request_video_upload: {
    method: 'POST', path: '/owner/listings/:id/video/presign', auth: 'required', app: 'marketplace',
    params: { p_listing_id: 'id' },
    summary: 'Reserve a video slot and return its upload target.',
  },
  owner_get_listing_video: {
    method: 'GET', path: '/owner/listings/:id/video', auth: 'required', app: 'marketplace',
    params: { p_listing_id: 'id' },
    summary: "A listing's video row, if any.",
  },
  owner_delete_listing_video: {
    // Deviates from Appendix A — see the header. Takes p_media_id.
    method: 'DELETE', path: '/owner/video/:mediaId', auth: 'required', app: 'marketplace',
    params: { p_media_id: 'mediaId' },
    summary: "Delete a listing's video.",
  },
  owner_list_offers: {
    method: 'GET', path: '/owner/offers', auth: 'required', app: 'both',
    summary: 'Offers on the caller\'s listings, paged.',
  },

  // ── Profile (both apps) ───────────────────────────────────────────────────
  get_my_avatar_url: {
    method: 'GET', path: '/profile/avatar', auth: 'required', app: 'both',
    summary: "The caller's avatar object key.",
  },
  update_my_avatar: {
    method: 'PUT', path: '/profile/avatar', auth: 'required', app: 'both',
    summary: "Set the caller's avatar object key.",
  },
  update_partner_profile: {
    method: 'PATCH', path: '/profile/partner', auth: 'required', app: 'partner',
    summary: 'Update a broker\'s display name and avatar.',
  },
  get_notification_prefs: {
    method: 'GET', path: '/profile/notification-prefs', auth: 'required', app: 'partner',
    summary: "The caller's notification channel preferences.",
  },
  update_notification_prefs: {
    method: 'PUT', path: '/profile/notification-prefs', auth: 'required', app: 'partner',
    summary: 'Replace the notification channel preferences.',
  },

  // ── Broker context (partner-app) ──────────────────────────────────────────
  get_broker_context: {
    method: 'GET', path: '/broker/context', auth: 'required', app: 'partner',
    summary: 'Broker identity, tier and assignment scope.',
  },
  get_broker_status: {
    method: 'GET', path: '/broker/status', auth: 'required', app: 'both',
    summary: 'Whether the caller is an approved broker.',
  },
  get_broker_dashboard: {
    method: 'GET', path: '/broker/dashboard', auth: 'required', app: 'partner',
    summary: 'Broker home counters.',
  },

  // ── Broker listings ───────────────────────────────────────────────────────
  list_broker_listings: {
    method: 'GET', path: '/broker/listings', auth: 'required', app: 'partner',
    summary: "A broker's listings, optionally filtered by status.",
  },
  get_broker_listing: {
    method: 'GET', path: '/broker/listings/:id', auth: 'required', app: 'partner',
    params: { p_id: 'id' },
    summary: 'One broker listing.',
  },
  upsert_broker_listing: {
    // POST, not PUT /:id — `p_id` is nullable and null means "create".
    method: 'POST', path: '/broker/listings', auth: 'required', app: 'partner',
    summary: 'Create or update a broker listing from a payload.',
  },
  set_broker_listing_status: {
    method: 'PUT', path: '/broker/listings/:id/status', auth: 'required', app: 'partner',
    params: { p_id: 'id' },
    summary: "Change a broker listing's status.",
  },
  delete_broker_listing: {
    method: 'DELETE', path: '/broker/listings/:id', auth: 'required', app: 'partner',
    params: { p_id: 'id' },
    summary: 'Soft-delete a broker listing.',
  },
  renew_broker_listing: {
    method: 'POST', path: '/broker/listings/:id/renew', auth: 'required', app: 'partner',
    params: { p_id: 'id' },
    summary: 'Renew a live broker listing.',
  },
  clear_broker_deal: {
    method: 'POST', path: '/broker/listings/:id/clear-deal', auth: 'required', app: 'partner',
    params: { p_id: 'id' },
    summary: 'Remove the discount from a broker listing.',
  },
  broker_request_video_upload: {
    method: 'POST', path: '/broker/listings/:id/video/presign', auth: 'required', app: 'partner',
    params: { p_listing_id: 'id' },
    summary: 'Reserve a video slot on a broker listing.',
  },
  broker_delete_listing_video: {
    // Deviates from Appendix A — see the header. Takes p_media_id.
    method: 'DELETE', path: '/broker/video/:mediaId', auth: 'required', app: 'partner',
    params: { p_media_id: 'mediaId' },
    summary: "Delete a broker listing's video.",
  },

  // ── Broker calendar ───────────────────────────────────────────────────────
  list_broker_slots: {
    method: 'GET', path: '/broker/slots', auth: 'required', app: 'partner',
    summary: 'Calendar slots in a date range.',
  },
  block_broker_slot: {
    method: 'POST', path: '/broker/slots/block', auth: 'required', app: 'partner',
    summary: 'Block one calendar slot.',
  },
  unblock_broker_slot: {
    method: 'POST', path: '/broker/slots/:slotId/unblock', auth: 'required', app: 'partner',
    params: { p_slot_id: 'slotId' },
    summary: 'Release a blocked calendar slot.',
  },

  // ── Broker showings ───────────────────────────────────────────────────────
  get_broker_showing: {
    method: 'GET', path: '/broker/showings/:showingId', auth: 'required', app: 'partner',
    params: { p_showing_id: 'showingId' },
    summary: 'One showing, broker view.',
  },
  start_broker_showing: {
    method: 'POST', path: '/broker/showings/:showingId/start', auth: 'required', app: 'partner',
    params: { p_showing_id: 'showingId' },
    summary: 'Start a showing, with the broker\'s coordinates.',
  },
  verify_broker_showing_code: {
    method: 'POST', path: '/broker/showings/:showingId/verify-code', auth: 'required', app: 'partner',
    params: { p_showing_id: 'showingId' },
    summary: "Verify the tenant's showing code.",
  },
  complete_broker_showing: {
    method: 'POST', path: '/broker/showings/:showingId/complete', auth: 'required', app: 'partner',
    params: { p_showing_id: 'showingId' },
    summary: 'Record a showing outcome.',
  },
  reschedule_broker_showing: {
    method: 'POST', path: '/broker/showings/:showingId/reschedule', auth: 'required', app: 'partner',
    params: { p_showing_id: 'showingId' },
    summary: 'Move a showing to another slot.',
  },
  notify_overdue_showings: {
    method: 'POST', path: '/broker/showings/notify-overdue', auth: 'required', app: 'partner',
    summary: 'Nudge showings past their slot.',
  },

  // ── Broker deals and payouts ──────────────────────────────────────────────
  list_broker_deals: {
    method: 'GET', path: '/broker/deals', auth: 'required', app: 'partner',
    summary: "A broker's deals in one bucket.",
  },
  get_broker_deal: {
    method: 'GET', path: '/broker/deals/:id', auth: 'required', app: 'partner',
    params: { p_payout_id: 'id' },
    summary: 'One deal by payout id.',
  },
  // Closes against an accepted offer (D10).
  close_broker_deal_v2: {
    method: 'POST', path: '/broker/offers/:id/close', auth: 'required', app: 'partner',
    params: { p_offer_id: 'id' },
    summary: 'Close a deal against an accepted offer and create the payout.',
  },
  // P3.1: finance sent a deal back; the closer fixes and resubmits it, or abandons it.
  resubmit_broker_deal: {
    method: 'POST', path: '/broker/deals/:id/resubmit', auth: 'required', app: 'partner',
    params: { p_deal_id: 'id' },
    summary: 'Resubmit a deal that finance sent back for correction.',
  },
  abandon_deal: {
    method: 'POST', path: '/broker/deals/:id/abandon', auth: 'required', app: 'partner',
    params: { p_deal_id: 'id' },
    summary: 'Abandon a deal awaiting correction: the offer falls through and the listing reopens.',
  },
  // P4.7: the payee (or staff) disputes a deal or holds a payout.
  raise_dispute: {
    method: 'POST', path: '/disputes', auth: 'required', app: 'partner',
    summary: 'Raise a dispute on a deal or a payout; a payout dispute puts the payout on hold.',
  },
  // Phase 4.2: the two reads the close-deal screen makes while the broker types, keyed by the
  // same offer and the offer's agreement state.
  list_deal_payment_accounts_v2: {
    method: 'GET', path: '/broker/offers/:id/payment-accounts', auth: 'required', app: 'partner',
    params: { p_offer_id: 'id' },
    summary: 'Bank accounts available for a deal, keyed by the accepted offer.',
  },
  get_deal_commission_preview_v2: {
    method: 'POST', path: '/broker/offers/:id/commission-preview', auth: 'required', app: 'partner',
    params: { p_offer_id: 'id' },
    summary: 'Commission preview for a closing price, keyed by the accepted offer.',
  },
  get_offer_agreement: {
    method: 'GET', path: '/broker/offers/:id/agreement', auth: 'required', app: 'partner',
    params: { p_offer_id: 'id' },
    summary: "An accepted offer's agreement state for a capturer or the closer (never the serial).",
  },

  // ── Broker agreements ─────────────────────────────────────────────────────
  save_agreement_draft: {
    method: 'POST', path: '/broker/agreements/draft', auth: 'required', app: 'partner',
    summary: 'Upsert an agreement draft by client draft id.',
  },
  // P4.3: the whole paper capture (draft, both signatures, photo, code) in one call.
  capture_signed_agreement: {
    method: 'POST', path: '/broker/offers/:id/agreement/capture', auth: 'required', app: 'partner',
    params: { p_offer_id: 'id' },
    summary: 'Capture the signed paper agreement in one submit: draft, both signatures, photo and code.',
  },
  mark_agreement_tenant_signed: {
    method: 'POST', path: '/broker/agreements/:id/tenant-signed', auth: 'required', app: 'partner',
    params: { p_agreement_id: 'id' },
    summary: 'Record the tenant signature.',
  },
  mark_agreement_owner_signed: {
    method: 'POST', path: '/broker/agreements/:id/owner-signed', auth: 'required', app: 'partner',
    params: { p_agreement_id: 'id' },
    summary: 'Record the owner signature.',
  },
  register_agreement_photo: {
    // Two live overloads: (agreement, path, hash) and the same + `p_code_serial`.
    // One route: the serial is optional here, and named-notation binding lets
    // Postgres pick the overload by which arguments were sent.
    method: 'POST', path: '/broker/agreements/:id/photo', auth: 'required', app: 'partner',
    params: { p_agreement_id: 'id' },
    summary: 'Attach the photographed agreement, with the bound agreement-code serial.',
  },

  // ── Broker application ────────────────────────────────────────────────────
  submit_broker_application: {
    method: 'POST', path: '/broker/applications', auth: 'required', app: 'partner',
    summary: 'Submit a broker application.',
  },
  get_my_last_broker_application: {
    method: 'GET', path: '/broker/applications/last', auth: 'required', app: 'partner',
    summary: "The caller's most recent application.",
  },

  // ── Broker notifications (a separate table scope from /notifications) ─────
  get_broker_notifications: {
    method: 'GET', path: '/broker/notifications', auth: 'required', app: 'partner',
    summary: "A broker's 100 most recent notifications.",
  },
  mark_broker_notification_read: {
    method: 'POST', path: '/broker/notifications/:id/read', auth: 'required', app: 'partner',
    params: { p_id: 'id' },
    summary: 'Mark one broker notification read.',
  },
  mark_all_broker_notifications_read: {
    method: 'POST', path: '/broker/notifications/read-all', auth: 'required', app: 'partner',
    summary: 'Mark every broker notification read.',
  },
  request_broker_boost: {
    method: 'POST', path: '/broker/boost/requests', auth: 'required', app: 'partner',
    summary: 'Request a boost on a broker listing.',
  },

  // ── Offers and negotiation ────────────────────────────────────────────────
  submit_offer: {
    method: 'POST', path: '/offers', auth: 'required', app: 'marketplace',
    summary: 'Tenant submits an offer.',
  },
  confirm_offer_draft: {
    method: 'POST', path: '/offers/:id/confirm', auth: 'required', app: 'marketplace',
    params: { p_offer_id: 'id' },
    summary: 'Customer confirms an advisor-drafted offer, submitting it.',
  },
  get_my_offers: {
    method: 'GET', path: '/offers', auth: 'required', app: 'both',
    summary: "The caller's offers, paged.",
  },
  respond_offer: {
    method: 'POST', path: '/offers/:id/respond', auth: 'required', app: 'both',
    params: { p_offer_id: 'id' },
    summary: 'Accept, decline or counter an offer.',
  },
  withdraw_offer: {
    method: 'POST', path: '/offers/:id/withdraw', auth: 'required', app: 'marketplace',
    params: { p_offer_id: 'id' },
    summary: 'Tenant withdraws their offer.',
  },
  get_offer_thread: {
    method: 'GET', path: '/offers/:id/thread', auth: 'required', app: 'both',
    params: { p_offer_id: 'id' },
    summary: 'The negotiation event thread.',
  },
  get_offer_contact: {
    method: 'GET', path: '/offers/:id/contact', auth: 'required', app: 'both',
    params: { p_offer_id: 'id' },
    summary: "The counterparty's contact details on an accepted offer.",
  },
  report_fall_through: {
    method: 'POST', path: '/offers/:id/fall-through', auth: 'required', app: 'both',
    params: { p_offer_id: 'id' },
    summary: 'Report that an accepted deal fell through.',
  },
  get_public_offer_counts: {
    // Deviates from Appendix A — see the header. Batch by design: one request
    // per listing page, not per card.
    method: 'GET', path: '/listings/offer-counts', auth: 'public', app: 'marketplace',
    summary: 'Active negotiation counts for a set of listings.',
  },

  // ── Showings (marketplace-app) ────────────────────────────────────────────
  get_my_appointments: {
    method: 'GET', path: '/showings', auth: 'required', app: 'both',
    summary: "The caller's upcoming showings.",
  },
  confirm_showing: {
    method: 'POST', path: '/showings/:id/confirm', auth: 'required', app: 'partner',
    params: { p_showing_id: 'id' },
    summary: 'Confirm a requested showing.',
  },
  cancel_showing: {
    method: 'POST', path: '/showings/:id/cancel', auth: 'required', app: 'both',
    params: { p_showing_id: 'id' },
    summary: 'Cancel a showing.',
  },

  // ── Requirements (Stage 2) ────────────────────────────────────────────────
  get_my_requirements: {
    method: 'GET', path: '/requirements', auth: 'required', app: 'marketplace',
    summary: "The caller's requirements with status, criteria, advisor card and counts.",
  },
  cancel_my_requirement: {
    method: 'POST', path: '/requirements/:id/cancel', auth: 'required', app: 'marketplace',
    params: { p_requirement_id: 'id' },
    summary: 'Customer cancels one of their active requirements.',
  },

  // ── Boost ─────────────────────────────────────────────────────────────────
  get_boost_options: {
    method: 'GET', path: '/boost/options', auth: 'required', app: 'both',
    summary: 'Boost packages and the banks to pay them into.',
  },
  request_boost: {
    method: 'POST', path: '/boost/requests', auth: 'required', app: 'marketplace',
    summary: 'Request a boost on an owner listing.',
  },
  get_my_boost_requests: {
    method: 'GET', path: '/boost/requests', auth: 'required', app: 'both',
    summary: "The caller's boost requests.",
  },

  // ── Notifications ─────────────────────────────────────────────────────────
  get_my_notifications: {
    method: 'GET', path: '/notifications', auth: 'required', app: 'both',
    summary: "The caller's in-app notifications.",
  },
  mark_notification_read: {
    method: 'POST', path: '/notifications/:id/read', auth: 'required', app: 'both',
    params: { p_id: 'id' },
    summary: 'Mark one notification read.',
  },
  mark_all_notifications_read: {
    method: 'POST', path: '/notifications/read-all', auth: 'required', app: 'both',
    summary: 'Mark every notification read.',
  },
  delete_notification: {
    method: 'DELETE', path: '/notifications/:id', auth: 'required', app: 'both',
    params: { p_id: 'id' },
    summary: 'Delete one notification.',
  },
  register_push_token: {
    method: 'POST', path: '/notifications/push-token', auth: 'required', app: 'both',
    summary: 'Register an Expo push token for this device.',
  },

  // ── Reports ───────────────────────────────────────────────────────────────
  report_listing: {
    method: 'POST', path: '/reports/listing', auth: 'required', app: 'marketplace',
    summary: 'Report a listing.',
  },

  // ── Guest contact capture (the p_device_id paths) ────────────────────────────
  create_inquiry: {
    // The one contact-property entry point.
    // `p_ip` is the server's `req.ip`, not a client field (see `serverBound`).
    method: 'POST', path: '/listings/:id/inquiries', auth: 'public', app: 'marketplace',
    params: { p_listing_id: 'id' },
    serverBound: { p_ip: 'ip' },
    summary: 'Record a contact-property inquiry on a managed listing.',
  },
  create_find_me_request: {
    method: 'POST', path: '/find-me', auth: 'public', app: 'marketplace',
    summary: 'Submit a "find me a place" request.',
  },
};

/**
 * The only functions a guest may call. Mirrored by `registry.test.ts`, which
 * fails if `auth: 'public'` appears anywhere outside this list — the point being
 * that widening the anonymous surface has to be a deliberate edit to a test that
 * explains itself, not a one-word change in the table above.
 */
export const PUBLIC_RPCS = [
  'list_cities',
  'list_sub_cities',
  'get_public_offer_counts',
  'create_inquiry',
  'create_find_me_request',
] as const;
