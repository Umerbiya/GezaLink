# `db/` — hand-applied SQL history

These files are the SQL that was run **directly against the shared Supabase project** as each
partner-app phase landed. They are **not** Prisma migrations and are not applied by any
build/deploy step — they are a chronological record of what was run by hand, kept for
audit/replay purposes. Schema (tables, columns, enums) is owned by
`packages/database/prisma/schema.prisma` and its migrations; this folder is almost entirely
`create or replace function` bodies on top of that schema.

## The one rule: append-only

**Never edit a file here in place.** To change an RPC, re-emit its *complete* body in a new
dated file and add a row to the index below saying what it supersedes.

This is not bureaucracy — it is the direct fix for a real regression. `close_broker_deal` was
rebuilt from scratch eight times, each time from whichever earlier file the author happened to
open. The 2026-08-15 rewrite started from `2026-07-18-close-broker-deal-seller-fields.sql`,
which predates the payment-account work, and silently dropped `payment_account_id`'s
declaration, validation and INSERT column. Nobody noticed for ten days because the client kept
sending the key in a JSONB payload, where an unread key is simply ignored — so every mobile
close in that window wrote NULL and City Finance reconciled bank references against an unknown
destination account (`aug_25_correction_audit.md` **B2**). An index recording what each version
added is what makes the next re-emit a diff instead of a re-derivation.

## Drift: this folder was ~15 files ahead of the live database until 2026-08-25

A read-only sweep on 2026-08-25 found that **all Prisma schema was applied but the hand-run
function bodies from 2026-08-07 onward were not**. Live `close_broker_deal` was still the
2026-07-19 body — it created `transaction_ledger_entries`, `payout_requests` and the
`performance_rating` bump that Phase 1 had deliberately removed — `respond_offer` still
auto-declined rivals, and `save_agreement_draft`, `_mark_agreement_signed`,
`register_agreement_photo`, `respond_offer_on_behalf`, `_attach_or_create_offer_lead` and
`confirm_closing_amount` did not exist at all. The whole backlog (this folder plus
`marketplace-app/db/` from `2026-08-16-two-tier-reserve.sql` onward) was applied in dependency
order on 2026-08-25; see `PHASE9_HANDOFF.md` for the order and the verification read-backs.

**Applying a file here is a separate step from committing it.** Verify with
`pg_get_functiondef()` rather than trusting a silent success.

## Workflow rewrite (2026-10): which files are historical

The brokerage workflow rewrite (`docs/new/implementation_plan/`, described in
`docs/architecture/workflow.md`) dropped `leads`, `contact_attempts`, `property_requests`,
`callbacks`, `customer_identities`, `customer_contact_points`, `offer_advisor_actions` and
`lead_submission_log`, removed the `call_center_agent` / `direct_owner` roles, and re-keyed
offers, showings, agreements and deals to customer + requirement + offer. Authoritative
definitions are the Prisma migrations `20261002*` – `20261008*` and the `2026-10-03`
through `2026-10-08` files in this folder and in `marketplace-app/db/`.

**Every file dated before `2026-10-03` is historical where it touches those objects.** Do not
replay them against a current database and do not use them as a starting point for a new
function body: re-emit from the current definition in `infra/postgres/extracted/functions.sql`
(the `2026-08-15` `close_broker_deal` regression described above is exactly this mistake).
They stay here as the record of what ran. These files reference removed tables, columns,
roles or functions:

- `2026-07-09-partner-broker-backend.sql`
- `2026-07-11-close-broker-deal-full-split.sql`
- `2026-07-11-showing-execution-parity.sql`
- `2026-07-16-partner-scheduler-subcity-admin.sql`
- `2026-07-16-showing-geofence-noshow.sql`
- `2026-07-18-close-broker-deal-seller-fields.sql`
- `2026-07-18-overdue-showing-notifications.sql`
- `2026-07-19-company-payment-accounts.sql`
- `2026-07-19-deal-commission-preview.sql`
- `2026-07-24-listing-video-upload.sql`
- `2026-08-07-broker-listing-parity.sql`
- `2026-08-07-broker-listing-renew-boost.sql`
- `2026-08-15-agreement-code-system.sql`
- `2026-08-15-close-broker-deal-defer-commission.sql`
- `2026-08-16-two-tier-reserve-agreement.sql`
- `2026-08-17-close-broker-deal-tenant-confirm.sql`
- `2026-08-25-close-broker-deal-payment-account.sql`
- `2026-09-24-lead-closure-reason.sql`

## Index (chronological)

| File | What it did |
|---|---|
| `2026-07-09-partner-broker-backend.sql` | The original partner (broker) RPC surface — all `SECURITY DEFINER`, gated to the caller via `auth.uid()`. Defines `_require_broker`, `_broker_tier`, `get_broker_context`, `get_broker_dashboard`, the listing CRUD, showings, deals and `set_broker_listing_status`. |
| `2026-07-11-broker-deals-total-commission.sql` | Stage 10: expose `total_commission` on `list_broker_deals` / `get_broker_deal` so the app can show both the deal total and the broker's own share. |
| `2026-07-11-close-broker-deal-full-split.sql` | Stage 9 correction: the previous `close_broker_deal` treated `company_commission_percentage` as the TOTAL rate and created only a broker payout. Rewritten to the portal's four-way split (broker / subcity / city / company). **Superseded.** |
| `2026-07-11-showing-execution-parity.sql` | Stage 7: bring `start_broker_showing` / `verify_broker_showing_code` / `complete_broker_showing` to parity with the portal field flow. **Superseded** by the `assigned_rep_id` versions in `2026-07-16-partner-scheduler-subcity-admin.sql` — these are still keyed on the legacy `assigned_broker_id` only. |
| `2026-07-16-partner-scheduler-subcity-admin.sql` | Opens the Schedule surface to SubCity Admins as well as Premium brokers. Adds `_require_scheduler` / `_can_reschedule` and re-keys every showing RPC to `assigned_rep_id or assigned_broker_id` — the scoping that makes the monitored/unmonitored split unbypassable from the client. |
| `2026-07-16-showing-geofence-noshow.sql` | Stage 7 hardening: soft geofence on Start Showing (`is_suspicious_location` beyond ~300 m; the showing still starts), and a mandatory reason on `tenant_did_not_attend`. |
| `2026-07-18-close-broker-deal-seller-fields.sql` | Deal Closure records the seller/owner name + phone. Also the origin of `get_broker_deal`'s body. **Superseded** for `close_broker_deal`; this is the file the 2026-08-15 rewrite was (wrongly) rebuilt from — see B2 above. |
| `2026-07-18-overdue-showing-notifications.sql` | `notify_overdue_showings()` — when a scheduled slot's end time passes with the showing unstarted, notify the rep, the city admins and the city's call-center agents. Deduped on an 8-hour window (a notification dedup window, **not** an SLA). |
| `2026-07-18-showing-started-tenant-notify.sql` | Tenant gets an in-app notification (and the 6-digit code) when the rep starts the showing; SMS + push come from the `notify-showing-started` Edge Function. |
| `2026-07-19-broker-deals-all-bucket.sql` | Adds the `all` bucket to `list_broker_deals` (All / Pending / Active / Paid). **Superseded** by `2026-08-25-broker-deals-left-join-payouts.sql`. |
| `2026-07-19-broker-delete-listing.sql` | `delete_broker_listing` — soft-delete via `deleted_at`. Guards only against an existing `listing_transactions` row; admin-suspended (`closed`) listings can't be self-removed. *(Audit **B4**: it does not guard `reserved` / `under_offer`.)* |
| `2026-07-19-broker-profile-photo.sql` | Persist the broker profile photo (falling back to the latest application photo, so existing brokers need no backfill) and let brokers replace it via `update_partner_profile`. |
| `2026-07-19-company-payment-accounts.sql` | `list_deal_payment_accounts` (active bank/wallet accounts for the lead's listing's city) and `close_broker_deal` gaining `payment_account_id` declaration + validation (active, city match, kind match) + INSERT column. **Superseded** for `close_broker_deal` — and the payment-account half was lost in the process; restored by `2026-08-25-close-broker-deal-payment-account.sql`. |
| `2026-07-19-deal-commission-preview.sql` | `get_deal_commission_preview` — the rep needs the commission figure *before* asking anyone to transfer. Computed exactly the way `close_broker_deal` computes it, so preview and charge can't diverge. **Superseded** by `2026-08-25-close-broker-deal-payment-account.sql` (return shape only). |
| `2026-07-19-notification-preferences.sql` | Per-user JSON of notification booleans on the profile. A missing key means "enabled"; the in-app row is always written (source of truth) and these gate only the Expo push courtesy layer. |
| `2026-07-19-reapply-prefill.sql` | Returns the caller's most recent broker application so a rejected broker's Reapply flow can pre-fill Steps 1–3. |
| `2026-07-19-showing-reminder.sql` | Idempotency marker on `showing_requests` that the 1-hour-before reminder cron stamps once, so a re-run never double-fires. |
| `2026-07-19-showing-started-resend-fix.sql` | Fix: re-tapping "Start Showing" on an already `in_progress` showing skipped the tenant notification (the insert lived only in the fresh-start branch), permanently stranding any showing that started before the 07-18 fix. |
| `2026-07-24-listing-video-upload.sql` | Video on broker listings (R2, direct-to-storage): `broker_request_video_upload` (one-video cap via `video_already_exists`), `broker_delete_listing_video`, and the fixes to the two RPCs that assumed every `listing_media` row was a photo. Video rows are written `sort_order = -1` so they sort first in every existing `ORDER BY sort_order` with no reader changes. |
| `2026-08-07-broker-listing-parity.sql` | Listing-form parity with marketplace-app's owner self-listing: kitchens, nearby schools/hospitals/markets, and the limited-time price-drop deal (`deal_price` / `deal_expires_at`, ≤30 days). Also scopes `upsert_broker_listing`'s media wipe to `media_type = 'image'` so editing a listing never destroys its video. |
| `2026-08-07-broker-listing-renew-boost.sql` | `renew_broker_listing` (reset the 30/60-day clock, clear demotion) and the boost purchase RPCs. Brokers manage listings exclusively via partner-app since marketplace-app's `2026-08-06-restrict-broker-owner-listing.sql`, which had left them with no in-app renew/boost path. |
| `2026-08-15-close-broker-deal-defer-commission.sql` | **Phase 1.** Commission DEFERRED to financial verification: no `transaction_ledger_entries`, no `payout_requests`, no `performance_rating` bump. The rule and `total_commission` are still resolved and FROZEN on the transaction as the immutable basis `verifyDeal` recomputes from. Also links the transaction to the accepted Offer and snapshots `accepted_offer_amount`. **Superseded** — and where `payment_account_id` was lost (B2). |
| `2026-08-15-agreement-code-system.sql` | **Phase 2.** The whole mobile Agreement surface: `save_agreement_draft` (idempotent on the client-minted `client_draft_id`, never regresses status, emits `drafted` / `filled` / `contact_exchanged`), `_mark_agreement_signed` + `mark_agreement_tenant_signed` / `mark_agreement_owner_signed`, `register_agreement_photo`, and the Agreement-Code gate in `close_broker_deal` (`unknown_code` / `code_voided` / `code_already_consumed` / `wrong_owner` / `no_agreement_for_actor`, then `consumed_on_deal` + a `code_consumed` event). **Superseded** for `close_broker_deal` and `_mark_agreement_signed`; the other four RPCs are current. |
| `2026-08-16-two-tier-reserve-agreement.sql` | **Phase 3.** Supersedes `_mark_agreement_signed`: the tenant signature now takes the Tier-2 hard `reserved` lock (`FOR UPDATE` on the listing so simultaneous signatures serialize; `reserved_deadline_at` = signature + 72 h; every other live offer flagged `backup_queued_at`, SLA suspended, best-effort excluding the winner's own). A second signature on an already-`reserved` listing inserts a `reservation_conflicts` row instead of overwriting. This replaces the retired lock-at-offer-acceptance. |
| `2026-08-17-close-broker-deal-tenant-confirm.sql` | **Phase 5, §10.** `tenant_confirmation_status = 'pending'` on the new transaction plus a tenant-facing "confirm the agreed amount" notification. `verifyDeal` holds commission while it is `pending` or `mismatch`. **Superseded.** |
| `2026-08-25-broker-deals-left-join-payouts.sql` | **Phase 8 / audit A2 (BLOCKER).** Supersedes `list_broker_deals`, `get_broker_deal` and `get_broker_dashboard`'s `deals_pending`. All three INNER JOINed `payout_requests`, which Phase 1 stopped creating at close — so the `pending` bucket (by definition the window before any payout exists) could never return a row and a broker landed on "No deals here." right after closing. Now a LEFT JOIN driven from `listing_transactions`, with the payee predicates moved **into** the join condition (in the `WHERE` they would re-filter the outer join back to an inner one); pre-payout rows scope on `t.executed_by_id = b`. `get_broker_deal` accepts a payout id **or** a transaction id. |
| `2026-08-25-close-broker-deal-payment-account.sql` | **Phase 9 / audit B2 + B1.** Supersedes `close_broker_deal` (from `2026-08-17-close-broker-deal-tenant-confirm.sql`) and `get_deal_commission_preview` (from `2026-07-19-deal-commission-preview.sql`). Restores `payment_account_id`'s declaration, its active/city/kind validation and its INSERT column, lost in the 2026-08-15 rewrite — see B2 above; also records it in the close audit log. B1: money extraction moved out of the DECLARE block behind a format check so a decimal **string** payload is read cleanly (`invalid_input`, never a raw 22P02) and >2 fraction digits is rejected rather than silently rounded into `Decimal(15,2)`; `get_deal_commission_preview` returns `total_commission` as `::text`. Everything else carried through verbatim — premium gate, Agreement Code gate, backup-excluded offer resolution, frozen commission basis, `tenant_confirmation_status`, notifications, audit log. **The commission deferral still holds: no ledger, no payout, no rating bump.** |
| `2026-09-24-lead-closure-reason.sql` | **Phase 5** (`doc/crm_domain_architecture_third_order_review_sep23.md` §17). Adds the portal-owned `LeadClosureReason` enum + `leads.closure_reason/closure_note/closed_at/closed_by_id` idempotently (mirrors Prisma migration `20260924160000_lead_closure_reason`, FK carrying `on update cascade` so the mirror cannot drift), and supersedes `complete_broker_showing` from `2026-07-16-showing-geofence-noshow.sql` so a `not_interested` outcome stamps `closure_reason = 'not_interested'` + the rep's note and files a `lead_closed` audit row alongside `showing_completed`. Everything else in that body is carried through verbatim. Before this, the partner app was the one place a case could still be archived with no reason on file. |
| `2026-10-03-showing-executor-assignment.sql` | Execution is an assignment, not a role (**Phase 2.6** of `docs/new/implementation_plan/stage-2.md`; mirrors Prisma migration `20261003140000_workflow_showings`). `start_broker_showing`, `verify_broker_showing_code`, `complete_broker_showing`, `reschedule_broker_showing` and `get_broker_showing` — **signatures unchanged** — authorize through `_require_showing_executor`: the caller must BE the showing's executor, whatever their role (an advisor, premium broker, SubCity Admin or City Admin), instead of `_require_scheduler()` plus an `assigned_rep_id = b OR assigned_broker_id = b` predicate; `super_admin` is no longer an implicit executor (`not_executor`). `complete_broker_showing` keeps its outcome strings and error strings, writes no requirement status and no lead, sets the shortlist verdict, creates a 24-hour follow-up for `needs_follow_up`, and notifies the requirement's current advisor rather than every call-center agent in the city. `reschedule_broker_showing` is open to any executor and `_can_reschedule` (`not_premium`) is dropped. `get_broker_showing` adds the customer's first name, the advisor and the requirement summary and withholds the customer's phone until the OTP is verified. `notify_overdue_showings` serves any executing role; `list_broker_slots` / `block_broker_slot` / `unblock_broker_slot` move to `_require_broker`. **The PARTNER-CALLABLE half only:** apply the Prisma migration first — these call `_cancel_showing` / `_reschedule_showing` (service_role-only). Idempotent, no backfill. |
| `2026-10-03-offers.sql` | Offers and negotiation, broker side (**Phase 2.7** of `docs/new/implementation_plan/stage-2.md`; mirrors Prisma migration `20261003150000_workflow_offers`). `respond_offer`, `report_fall_through`, `get_offer_thread`, `get_offer_contact` and `owner_list_offers` — **signatures unchanged**, the same functions marketplace-app mirrors (one database). A premium broker is the property side of an offer on their listing; the turn comes from `status_v2`; reads keep the legacy `status` and add `state`, `close_reason`, `ghost`, `requirement_id` and `advisor_phone`; the property side never sees a draft. **The PARTNER-CALLABLE half only:** apply the Prisma migration first — these call `_apply_offer_response` and `_offer_party` (`service_role`-only). Idempotent, no backfill. |
| `2026-10-03-deals.sql` | Deals and the agreement-code boundary, broker side (**Phase 2.8** of `docs/new/implementation_plan/stage-2.md`; mirrors Prisma migration `20261003160000_workflow_deals`). `save_agreement_draft` (signature unchanged; the payload names the **offer**, a legacy `lead_id` + `listing_id` is mapped; someone else's `client_draft_id` is `not_agreement_capturer`), `register_agreement_photo` (**new 4-arg form binds the form's code serial**; the 3-arg form stays as a compat overload that leaves the code unbound), **`close_broker_deal_v2(p_offer_id, p_payload)`** (the offer is explicit; the agreement is the one for that offer at `photo_uploaded`; the entered serial must be its bound code — `code_mismatch`; `filled_by_id` no longer has to be the closer; one deal per offer — `deal_exists`) and `close_broker_deal(p_lead_id, …)` as a compat wrapper over it (`deal_exists` → `duplicate_application`, `agreement_not_ready` → `no_agreement_for_actor`; removed in 5.3). **The PARTNER-CALLABLE half only:** apply the Prisma migration first — it alters `listing_transactions`, creates `_resolve_lead_offer` / `_register_agreement_photo` and re-signs `_mark_agreement_signed` (`service_role`-only), and drops `_require_scheduler`. Idempotent, no backfill. |
| `2026-10-07-partner-offer-keyed.sql` | Deal, agreement and schedule reads keyed by OFFER, not lead (**Phase 4.2** of `docs/new/implementation_plan/stage-4.md`; mirrors Prisma migration `20261007100000_workflow_partner_offer_keyed`). New `list_deal_payment_accounts_v2(p_offer_id)`, `get_deal_commission_preview_v2(p_offer_id, …)` (the two reads the close-deal screen makes while the broker types; the lead-keyed v1s stay for installed builds until 5.3) and `get_offer_agreement(p_offer_id)` (who captured the agreement, whether a code is bound — **never the serial**: the closer re-enters it from the form). `get_broker_showing` adds `accepted_offer_id`. `list_broker_slots` drops its `leads` join: the customer is the **first name**, the phone is withheld until the OTP is verified (the rule `get_broker_showing` had since 2.6 — this list was missed), `lead_ref` is gone, and `showing_status_v2` / `showing_outcome_v2` are added. **The PARTNER-CALLABLE half only:** apply `20261003160000_workflow_deals` and `20261003140000_workflow_showings` first. Idempotent, no backfill. |
| _(see `marketplace-app/db/2026-10-08-workflow-v2-contract.sql`)_ | **Phase 5.3 contract migration.** Drops `close_broker_deal`, `list_deal_payment_accounts`, `get_deal_commission_preview` and the 3-arg `register_agreement_photo` (the `_v2` / 4-arg forms stay), makes `close_broker_deal_v2` answer `code_not_bound` for a photographed agreement with no bound code, and replaces the listing card's `active_leads` with `open_offers`. |
| `2026-10-19-deal-close-single-sql.sql` | **One deal-close implementation** (`docs/oct_19/implementation_plan.md` P1.3; mirrors Prisma migration `20261019120000_deal_close_single_sql`). `close_broker_deal_v2` is now also what the portal calls (the TS `closeListingDeal` is a thin wrapper). Admits the listing's designated closer of any role (Premium Broker → SubCity Admin → City Admin) or a super_admin for support; checks the listing is closeable (`listing_not_closeable`); sets the FOMO `expires_at`; optional `closed_at`, `showing_request_id` (`showing_not_found`) and, for rentals, `lease_start`/`lease_end` (creates the lease); refuses a commission rule whose split does not sum to 1 (`commission_split_invalid`); tenant confirmation only for a premium-broker close. Returns `{ transaction_id, tenant_confirmation_required }`. Same signature, grants kept. |
| _(see `marketplace-app/db/2026-10-19-drop-mobile-1-1-compat.sql`)_ | **Drop the 1.1.0 compatibility layer** (P1.5). Broker-side effects: `list_broker_slots` emits one `showing_status` / `showing_outcome` (no `_v2` copies); `save_agreement_draft` requires `offer_id`; offer reads report actor roles as `customer` / `property`. |
| `2026-10-20-agreement-one-per-offer.sql` | **One Agreement per offer** (`docs/oct_19/implementation_plan.md` P2.2; mirrors Prisma migration `20261020100000_agreement_one_per_offer`). `save_agreement_draft` raises the new `agreement_exists` when a second capturer creates a draft for an offer that already has one (agreement id in DETAIL), after the capturer gate; no longer writes `showing_request_id`. Supersedes the `save_agreement_draft` in `marketplace-app/db/2026-10-19-drop-mobile-1-1-compat.sql`. |
| `2026-10-20-listing-transition-guard.sql` | **Listing status through `_transition_listing`** (`docs/oct_19/implementation_plan.md` P2.1; mirrors Prisma migration `20261020110000_listing_transition_guard`). Re-emits `upsert_broker_listing`, `set_broker_listing_status`, `close_broker_deal_v2`, `report_fall_through`; each now moves `listings.status` via `_transition_listing` instead of an inline UPDATE. `upsert_broker_listing` no longer flips a reserved/under_offer/rented/sold/closed listing back to active when edited. Supersedes the same-named bodies in earlier files (and `close_broker_deal_v2` in `2026-10-19-deal-close-single-sql.sql`). Apply the Prisma migration first. |
| `2026-10-20-agreement-transition-guard.sql` | **Agreement and code status through `_transition_agreement` / `_transition_agreement_code`** (P2.1 part 3; mirrors Prisma migration `20261020130000_agreement_transition_guard`). Re-emits `save_agreement_draft` and `close_broker_deal_v2` (supersedes `2026-10-20-agreement-one-per-offer.sql`'s `save_agreement_draft` and `2026-10-20-listing-transition-guard.sql`'s `close_broker_deal_v2`). No behaviour change. |
| `2026-10-20-staff-assignments.sql` | **Staff status from `staff_assignments`** (P2.4; mirrors Prisma migration `20261020140000_staff_assignments`). Re-emits `close_broker_deal_v2` (supersedes `2026-10-20-agreement-transition-guard.sql`'s copy); finance recipients are picked with `_staff_active`. No behaviour change. |
| `2026-10-20-listing-reservations-promotions.sql` | **Reservation and promotion state out of `listings`** (P2.5; mirrors Prisma migration `20261020160000_listing_reservations_promotions`). Re-emits `upsert_broker_listing`, `clear_broker_deal`, `get_broker_listing`, `list_broker_listings`, `report_fall_through`: the owner price drop is a `listing_promotions` row, the reserve a `listing_reservations` row; the RPC/view output (`deal_price`, `deal_expires_at`) is unchanged. Apply the Prisma migration first. |
| `2026-10-21-deal-correction.sql` | **Deal correction loop** (P3.1 + P3.4; mirrors Prisma migrations `20261021100000`..`20261021130000`). New `resubmit_broker_deal`, `abandon_deal`; `get_broker_deal` / `list_broker_deals` gain buckets `correction` and `abandoned` plus `correction_reason` / `abandon_reason`; `get_broker_dashboard` gains `deals_needing_correction`; `close_broker_deal_v2` records the lease against the deal and customer. Run the four sections as separate transactions. |
| `2026-10-21-listing-withdrawal.sql` | **Listing withdrawal closes the demand side** (P3.2; mirrors Prisma migration `20261021140000_listing_withdrawal`). Re-emits `delete_broker_listing`; new error `listing_has_live_deal`. |

## Superseded bodies still present in this folder

The folder is a chronological log, so older versions **stay**. This is the current-version map —
re-running an old file out of order silently reverts live behaviour.

| Function | Current version | Obsolete copies |
|---|---|---|
| `close_broker_deal_v2` | `2026-10-19-deal-close-single-sql.sql` | `2026-07-09`, `2026-07-11-full-split`, `2026-07-18-seller-fields`, `2026-07-19-company-payment-accounts`, `2026-08-15-defer-commission`, `2026-08-15-agreement-code-system`, `2026-08-16-two-tier-reserve-agreement`, `2026-08-17-tenant-confirm` (8 obsolete), `2026-08-25-close-broker-deal-payment-account` |
| `get_deal_commission_preview` | `2026-08-25-close-broker-deal-payment-account.sql` | `2026-07-19-deal-commission-preview` |
| `list_broker_deals` / `get_broker_deal` / `get_broker_dashboard` | `2026-08-25-broker-deals-left-join-payouts.sql` | `2026-07-09`, `2026-07-11-broker-deals-total-commission`, `2026-07-18-seller-fields`, `2026-07-19-broker-deals-all-bucket` |
| `_mark_agreement_signed` | the Prisma migration `20261003160000_workflow_deals` (not mirrored here: `service_role`-only) | `2026-08-15-agreement-code-system`, `2026-08-16-two-tier-reserve-agreement` |
| `save_agreement_draft` / `register_agreement_photo` | `marketplace-app/db/2026-10-19-drop-mobile-1-1-compat.sql` (save_agreement_draft), `2026-10-03-deals.sql` (register_agreement_photo) | `2026-08-15-agreement-code-system` |
| `complete_broker_showing` | `2026-10-03-showing-executor-assignment.sql` | `2026-07-09`, `2026-07-11-showing-execution-parity`, `2026-07-16-partner-scheduler-subcity-admin`, `2026-07-16-showing-geofence-noshow`, `2026-09-24-lead-closure-reason` |
| `get_broker_showing` / `list_broker_slots` | `2026-10-07-partner-offer-keyed.sql` | `2026-10-03-showing-executor-assignment.sql` (and the older bodies it superseded) |
| `start_broker_showing` / `verify_broker_showing_code` | `2026-10-03-showing-executor-assignment.sql` | `2026-07-09`, `2026-07-11-showing-execution-parity`, `2026-07-16-partner-scheduler-subcity-admin`, `2026-07-16-showing-geofence-noshow`, `2026-07-19-showing-started-resend-fix` |
| `upsert_broker_listing` / `list_broker_listings` / `get_broker_listing` | `2026-08-07-broker-listing-parity.sql` (+ `2026-08-07-broker-listing-renew-boost` for the renew/boost fields) | `2026-07-09`, `2026-07-24-listing-video-upload` |

`notify_overdue_showings` (Stage 5.2) is re-created by `marketplace-app/db/2026-10-07-workflow-cutover.sql` only to follow the `call_center_assignments` → `intake_city_assignments` rename; its behaviour is unchanged.

## RPCs partner-app calls that are **not** defined here

Defined in `marketplace-app/db/` or in the Prisma migrations, and changed there:
`respond_offer`, `respond_offer_on_behalf`, `get_offer_thread`, `owner_list_offers`,
`report_fall_through`, `get_offer_contact`, `get_boost_options`, `get_my_boost_requests`,
`register_push_token`.

Internal `SECURITY DEFINER` helpers with no client call site — expected, not dead code:
`_broker_tier`, `_mark_agreement_signed`, `_require_broker`,
`_slot_bounds`, `_slot_index`. (`_require_scheduler` was dropped by `2026-10-03-deals.sql`'s Prisma migration, Phase 2.8.)

| `2026-10-23-phase4.sql` | **Phase 4** (mirrors Prisma migrations `20261023100000`..`20261023130000`). New `capture_signed_agreement` (whole paper capture in one call) and `raise_dispute`; `close_broker_deal_v2` accepts a missing `agreement_code` only for the capturer-closer (new error `code_not_entered`); `_cfg(key)` settings helper and the deal's `agreed_amount_variance_pct`; disputes gain `subject_type`/`subject_id` and a payout under an open dispute is held (`payout_on_hold`, `dispute_exists`, `payout_not_disputable`). Run the four sections as separate transactions. |
