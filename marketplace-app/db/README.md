# `db/` — hand-applied SQL history

These files are the SQL statements that were run directly against the shared Supabase
project as each mobile backend phase (`TO_BE_IMPLEMENTED.md`) landed. They are **not**
Prisma migrations and are not applied automatically by any build/deploy step — they're a
chronological record of what was run by hand, kept for audit/replay purposes.

**Known drift (see `TO_BE_IMPLEMENTED.md` A6):** these statements were consolidated into a
single idempotent tracked migration, `prisma/migrations/20260702120000_Gezalink_mobile_backend/`
(see that migration's own `README.md` for the runbook). That consolidation surfaced a
pre-existing drift between the folder's migration history and what's actually been applied to
the live database (8 pending / 8 history-only), which blocks `prisma migrate deploy` until a
team member runs `prisma migrate resolve --applied ...` and baselines it. That's a portal/web
task, not a mobile one — this README doesn't attempt to resolve it, just flags it so the loose
files below aren't mistaken for the current source of truth (the Prisma migration is).

## Index (chronological)

| File | What it did |
|---|---|
| `2026-07-02-profiles-on-signup.sql` | A1: auto-create a `profiles` row on Supabase Auth signup. |
| `2026-07-02-submit-lead-rpc.sql` | A2: server-side lead submission RPC. |
| `2026-07-02-a3-lead-rate-limit.sql` | A3: lead velocity / rate limiting. |
| `2026-07-02-a4-listings-view-expand.sql` | A4: expand the public listings view (map coords, tier, demotion). |
| `2026-07-02-a5-profiles-pii-lockdown.sql` | A5: close anon PII leaks (profiles column-level access, owner-phone gating). |
| `2026-07-02-listings-public-read-and-seed.sql` | Public read views + seed listings (idempotent). |
| `2026-07-02-user-owned-rls.sql` | RLS for client access to user-owned tables. |
| `2026-07-02-b3-adopt-guest-activity.sql` | B3: link prior guest activity to a user on sign-in. |
| `2026-07-02-c2-showings-rpc.sql` | C2: server-side showings RPCs. |
| `2026-07-02-c3-my-applications.sql` | C3: read a signed-in user's applications from the server. |
| `2026-07-02-c7-notifications.sql` | C7: push tokens + in-app notification read/mark RPCs. |
| `2026-07-03-notification-logs-ensure.sql` | Ensure the `notification_logs` delivery-audit table exists. |
| `2026-07-05-become-owner-selfheal.sql` | Fix: missing-profile error on self-listing. |
| `2026-07-05-boost-and-listing-media.sql` | Listing photos, map coordinates, paid boosting (bank transfer). |
| `2026-07-05-mobile-listing-views.sql` | Public listing read views, without the demo seed. |
| `2026-07-05-owner-broker-self-listing.sql` | Owner self-listing + broker hub. |
| `2026-07-06-fix-listing-photo-upload.sql` | Fix: owner listing-photo uploads not reaching storage. |
| `2026-07-06-owner-listing-manage.sql` | Owner listing management — renew, edit (→ re-review). |
| `2026-07-06-owner-listing-media-manage.sql` | Manage existing listing photos — list, delete, set cover. |
| `2026-07-09-contact-attempts.sql` | "Call Gezalink" managed-marketplace contact attempts. |
| `2026-07-09-map-leakage-and-listing-details.sql` | Map-leakage guard + expanded listing details. |
| `2026-07-16-unify-tenant-owner.sql` | Unify tenant/`direct_owner` as a capability, not a separate role. |
| `2026-07-18-normalize-listing-media-keys.sql` | Normalize `listing_media.storage_url`/`watermarked_url` to bare keys. |
| `2026-07-18-owner-listing-negotiable-status.sql` | Owner listing negotiable/status fields. |
| `2026-07-19-tenant-avatar.sql` | Tenant avatar / profile photo. |
| `2026-07-23-mobile-listings-negotiable.sql` | Expose `is_negotiable` on the `mobile_listings` view. |
| `2026-07-23-my-appointments.sql` | Appointments module fix. |
| `2026-07-31-mobile-listing-media-video.sql` | Surface `media_type` (and filter to `status = 'ready'`) on `mobile_listing_media` so tenants can see broker-uploaded video. |
| `2026-08-01-offers.sql` | Tenant offers / negotiation ("Send Offer"): `offers` + `offer_events` tables, `listings.is_single_unit`, and the submit/respond/withdraw/list/thread/contact RPCs. |
| `2026-08-02-offer-advisor.sql` | Managed-marketplace advisor on offers: `offers.assigned_advisor_id`, `resolve_offer_advisor()` (least-loaded `call_center_agent` for the listing's city), and submit/list/thread/contact RPCs updated to assign + surface the buyer's advisor on high-value listings. |
| `2026-08-06-restrict-broker-owner-listing.sql` | Close the marketplace-app owner self-listing flow to brokers; brokers manage listings exclusively via partner-app. |
| `2026-08-06-listing-deals.sql` | Real "Deals": `listings.deal_price`/`deal_expires_at`/`deal_started_at`, exposed on `mobile_listings`; `owner_create_listing`/`owner_update_listing`/`owner_get_listing` extended; `owner_clear_deal` one-tap end; `get_public_offer_counts` for live negotiation-activity signal. |
| `2026-08-08-offer-accept-locking.sql` | P0-A offer concurrency: `ListingStatus.reserved`; `offers.is_single_unit` (denormalized); partial unique indexes (1 accepted per single-unit listing, 1 active negotiation per tenant×listing); `respond_offer` takes `FOR UPDATE` locks + guards the accept and flips single-unit listings to `reserved`; `submit_offer` maps the duplicate-index violation to `offer_exists`. Reopen from `reserved` is P1 (fall-through). |
| `2026-08-08-offer-broker-responder.sql` | P0-B offer responder resolution: the non-tenant party in `respond_offer` (turn/auth check + notification recipient) and `owner_list_offers` (visibility filter) now resolves to `coalesce(listings.local_broker_id, listings.owner_id)` instead of `owner_id` only, so managing brokers are no longer locked out of offers on their own listings. Function bodies only — no schema change, no Prisma migration. |
| `2026-08-08-offer-fall-through.sql` | P1 post-acceptance fall-through: adds `OfferStatus.fell_through` + `OfferEventType.fell_through` (mirrored in Prisma migration `20260808130000_offer_fell_through`), and `report_fall_through(offer_id)` — either party (tenant, or `coalesce(local_broker_id, owner_id)`) collapses an `accepted` offer to `fell_through` (append-only, distinct from `declined`), reopens a `reserved` single-unit listing back to `active` without reviving auto-declined tenants, and notifies with "not a terms rejection" context (high-value routes the follow-up through the assigned advisor). No commission reversal (commission fires at lease signing). |
| `2026-08-08-offer-counter-cap.sql` | P2 abuse guard: caps counter rounds per negotiation (10) in `respond_offer`'s counter path — `counter_limit_reached` once the thread hits the ceiling; accept/decline/withdraw stay open so a stalled thread must resolve. Function body only (supersedes `respond_offer` from `2026-08-08-offer-broker-responder.sql`, P0-A/P0-B logic retained), no schema change, no Prisma migration. |
| `2026-08-08-offer-expiry.sql` | P2 lifecycle guard (schema half): adds `OfferStatus.expired` (terminal TTL state, distinct from `declined`/`withdrawn`) + `offers.reminder_sent_at` (one-shot pre-expiry reminder marker), mirrored in Prisma migration `20260808150000_offer_expiry`. The reaping runs as a portal cron (`apps/portal/src/app/api/cron/offer-expiry`, logic in `packages/api/src/cron/offer-expiry.ts`): reminds the awaiting party at ≥3 days idle, expires the offer at ≥7 days. Expiring offers never reserved the listing, so nothing reopens; no `offer_events` row (no party actor for a system sweep). |
| `2026-08-08-offer-pagination.sql` | P5 cursor pagination: `get_my_offers` and `owner_list_offers` now take `(p_limit, p_cursor_updated_at, p_cursor_id)` and return one keyset page (ordered `updated_at desc, id desc`, `(updated_at, id) < cursor`) instead of the caller's full set. Old zero-arg overloads DROPped first so PostgREST has one candidate. SELECT shape/scoping preserved verbatim (owner_list_offers keeps the `coalesce(local_broker_id, owner_id)` filter; get_my_offers keeps advisor_name + cover_url). Function bodies only, no schema change, no Prisma migration. |
| `2026-08-08-offer-advisor-actions.sql` | P3 "advisor nudges, owner decides": adds `OfferAdvisorActionType` enum + `offer_advisor_actions` staff audit table (`owner_outreach_logged` / `owner_nudged` / `note`), mirrored in Prisma migration `20260808170000_offer_advisor_actions`. Written only from the portal via Prisma (`recordAdvisorAction` in `packages/api/src/offers.ts`) — mobile never touches it. Deliberately separate from `offer_events`: the advisor chases the owner but never drives `respond_offer` (owner stays sole decider of terms), so these rows must not enter/reorder the tenant↔owner thread, and — being staff-only — a note may be free text without breaching the structured-only rule. RLS on, no policies (portal pooler role bypasses; mobile denied). |
| `2026-08-09-offer-thread-contact-broker.sql` | P0-B follow-up: makes `get_offer_thread` and `get_offer_contact` broker-aware — both previously keyed the non-tenant party on `listings.owner_id` only (missed by `2026-08-08-offer-broker-responder.sql`), so a managing broker got `forbidden` opening a thread or pulling contact, and the tenant was handed the OWNER's phone on a broker-managed listing. Now resolves `coalesce(local_broker_id, owner_id)` (same as `respond_offer`): the broker is authorized, the thread's `owner_id` is the resolved counterparty (real owner never exposed to the tenant), and direct contact routes tenant↔broker. High-value listings still route through the call center. Function bodies only, no schema change, no Prisma migration. |
| `2026-08-09-offer-realtime.sql` | Realtime for the offer thread: grants `SELECT` on `offers` + `offer_events` to `authenticated` and adds a **participant-scoped** `SELECT` RLS policy to each (viewer is the tenant, or the resolved non-tenant party `coalesce(local_broker_id, owner_id)` — same authorization as `get_offer_thread`, exposing no more), then adds both tables to the `supabase_realtime` publication. Lets the mobile detail screens subscribe to `postgres_changes` and refetch the thread live when the counterparty acts. Clients still refetch through `get_offer_thread` (RPC stays source of truth); the direct SELECT is only what Realtime needs to deliver the event. Policy/grant + publication only, no schema change, no Prisma migration. |
| `2026-08-09-offer-notify-broker-and-inapp-realtime.sql` | Two notification fixes. (1) `submit_offer` wrote the "new offer" `in_app_notification` to `owner_id` only, so on a broker-**managed** listing the managing broker never got it — now resolves `coalesce(local_broker_id, owner_id)` like every other offer RPC. (2) `in_app_notifications` had RLS-on/no-policies and wasn't in the realtime publication, so the notification center only updated on focus/reconnect/push — with no push in Expo Go a recipient never saw new notifications live. Adds a recipient-scoped `SELECT` policy (+ grant, exposing only the caller's own rows, same as `get_my_notifications`/`get_broker_notifications`) and adds the table to `supabase_realtime` so both apps subscribe and update the badge/list live. Paired with a `notify-offer` edge-function fix (broker-aware recipient/auth). Function body + policy/grant + publication only, no schema change, no Prisma migration. |
| `2026-08-16-two-tier-reserve.sql` | §6 two-tier reserve (Phase 3): supersedes `submit_offer` (accepts `active` OR `under_offer`), `respond_offer` (accept → Tier-1 `under_offer`, no auto-decline, one-accepted guard dropped), and `report_fall_through` (tier-aware reopen: `reserved`→`active`+revive backups, `under_offer`→`active` only if last accepted). Drops `offers_one_accepted_per_single_unit_idx`. Schema half in Prisma migration `20260815150000_two_tier_reserve`. |
| `2026-08-16-call-center-on-behalf.sql` | §11 call-center on-behalf (Phase 4): adds `_require_call_center_agent()` role gate + `respond_offer_on_behalf()` — a STRUCTURALLY SEPARATE responder (never a flag on `respond_offer`) for a call-center agent to accept/decline/counter FOR a party during ghost resolution. Reproduces `respond_offer`'s state machine keyed on the represented party, and writes a `call_center_on_behalf_actions` "call record" (agent, outcome, mandatory verbal consent) that the `offer_events` row references (`actor_type='call_center'`). Invoked from the portal via a session-bound client (`respondToOfferOnBehalf`). Schema half in Prisma migration `20260816120000_call_center_on_behalf`. APPLY after that migration. |
| `2026-08-17-on-behalf-widen-ghost.sql` | §4 ghost resolution (Phase 5): supersedes `respond_offer_on_behalf` — (1) WIDENED so below-threshold (no-advisor) offers are resolvable on-behalf by any active `call_center_agent` (advised offers stay advisor-scoped), and (2) GHOST-AWARE so it can resolve `ghost` offers (awaited direction derived from `last_actor_role`, status-write accepts `ghost`, clears `ghost_at`). Role gate + call-record audit unchanged. APPLY after Prisma `20260817120000_offer_sla_ghost_ladder`. |
| `f3-security-audit.sql` | F3: reusable security audit query — safe to re-run periodically or in CI against staging. |
