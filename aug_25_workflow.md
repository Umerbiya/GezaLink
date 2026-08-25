# partner-app — End-to-End Transaction Workflow **As Implemented Today**

**Date:** 2026-08-25 · **Branch:** `portal-audit-fixes` · **Scope:** `partner-app/` (repo root, not `apps/`)

This is a description of the **code that exists right now**, not the spec. Where the spec calls
for something partner-app doesn't do, the step says **NOT IMPLEMENTED IN PARTNER-APP** and
names where it actually lives. Defect references (`→ A1`, `→ B3`, …) point at
`aug_25_correction_audit.md`.

**Actors who use this app:** approved `local_broker` (tiers `standard` / `verified` /
`premium`) and `subcity_admin`. Both resolve through the same
`get_broker_context` RPC (`providers/auth-provider.tsx`) and `_require_scheduler()` server-side.
Tier gating is done in `src/app/(tabs)/_layout.tsx`:

| Role / tier | Tab bar |
|---|---|
| `subcity_admin` | Schedule + Account only (everything else `href: null`) |
| `premium` broker | Dashboard · Listings · Deals · **Schedule** · Account — **Offers is pushed off the bar** into the Account menu (`(tabs)/account.tsx:171`) → **A11** |
| `standard` / `verified` broker | Dashboard · Listings · Deals · **Offers** · Account — no Schedule (they never get showings assigned) |

---

## 1. Broker/owner creates a listing

**Screen:** `src/app/listing/new.tsx` (755 lines — the largest screen in the app)
**Service:** `src/services/listings.ts` → `upsertBrokerListing(id, values)`
**RPC:** `upsert_broker_listing(p_id, p_payload)` — current body in
`db/2026-08-07-broker-listing-parity.sql:100-186`

**Resulting status:** `_broker_tier(b)` decides — a `standard` broker's listing lands in
`pending_verification` (admin approval required); `verified` / `premium` go straight to `active`
with `is_public = true` and `activated_at = now()`.

**Fields written:** title, property_type, purpose (`rent`/`sale`), price, `is_negotiable`,
sub-city, woreda, description, bedrooms, bathrooms, kitchens, area_sqm, floor_count,
`nearby_schools` / `nearby_hospitals` / `nearby_markets` (comma-split to text[] by
`splitNames()` in `services/listings.ts:5-11`), amenities → the individual `has_*` /
`is_furnished` booleans, `construction_status`, lat/lng (picked on
`components/map-picker.tsx`), and the optional time-limited `deal_price` / `deal_expires_at`
(≤30 days, guarded server-side at `2026-08-07-broker-listing-parity.sql:83`).

**Photos:** `components/listing-photo-manager.tsx` → `processImage()` (WebP compress) →
`WatermarkStamper.stamp()` (on-device "GezaLink" overlay via `react-native-view-shot`) →
`uploadProcessedImage(base64, 'listings')` → **presigned direct PUT to Cloudflare R2**
(`services/storage.ts:20-53`, edge function `presign-video-upload` action `presign_photo`).
The object key is minted server-side. Rows are inserted as `media_type = 'image'`,
`is_primary` on index 0, `sort_order = 0..n`.
⚠️ `watermarked_url` / `watermark_status` are **never written** → **B7**.

**Video (spec item 1 — implemented correctly):**
- **Screen:** `components/video-slot.tsx` (in `listing/new.tsx:36`), playback via
  `components/video-player.tsx`.
- **Flow:** `services/video-upload.ts` → `validateVideoFile()` (magic-byte container sniff +
  50 MB cap, `lib/video-validation.ts`, unit-tested) → `broker_request_video_upload` RPC
  (creates the placeholder `listing_media` row and reserves the slot) → `presign-video-upload`
  edge fn `action: 'presign'` → binary PUT direct to R2 → `action: 'confirm'` (→ `status:
  'ready'`) → best-effort poster frame via `expo-video-thumbnails` +
  `action: 'presign_poster'`.
- **One video max:** enforced server-side — `broker_request_video_upload` raises
  `video_already_exists`; a failed upload calls `broker_delete_listing_video` to release the
  slot (`video-upload.ts:37-44`).
- **First in gallery:** the video row is written with `sort_order = -1`, so it sorts ahead of
  every photo in every existing `ORDER BY sort_order` query with no reader changes
  (`db/2026-07-24-listing-video-upload.sql:18-19`).
- **Media wipe is scoped:** `upsert_broker_listing` deletes only `media_type = 'image'`, so
  editing a listing never destroys its video (`2026-08-07-broker-listing-parity.sql:176`).

**Other listing lifecycle actions on `listing/[id].tsx`:**
`renewBrokerListing` (30/60-day renewal clock, banner from `lib/renewal.ts` +
`components/renewal-banner.tsx`) · `clearBrokerDeal` (end a deal price early) ·
`setListingStatus` (`reactivate` / `*_outside_platform` / `temporarily_closed`) ·
`deleteBrokerListing` (soft-delete) · boost purchase → `listing/boost.tsx` +
`services/boost.ts` (bank-transfer, admin-approved).

---

## 2. Tenant sends an offer

**Where it originates:** `marketplace-app` → `submit_offer` RPC
(`marketplace-app/db/2026-08-16-two-tier-reserve.sql:35-126`). **NOT IMPLEMENTED IN
PARTNER-APP** — brokers never create offers.

**How it reaches the broker:**
1. `submit_offer` writes an `in_app_notifications` row to
   `v_recipient = coalesce(l.local_broker_id, l.owner_id)` — i.e. the managing broker — with
   `template_id = 'offer_received'`, body `"<Tenant> offered N ETB"`, and
   `deep_link = '/offers/' || offer_id`.
2. `marketplace-app` then fires the `notify-offer` edge function
   (`marketplace-app/src/services/supabase/offers-repo.ts:49`), which sends the **Expo push** to
   the broker's registered device token.

**Where it becomes visible in partner-app:**
- **Push tap:** `providers/push-provider.tsx:44-56` reads `data.deepLink`, **normalizes**
  `/offers/{id}` → `/offer/{id}` (the singular route this app uses), then `router.push`.
- **In-app notification centre:** `src/app/notifications.tsx` (realtime-subscribed to
  `in_app_notifications`). Tapping calls `router.push(n.deep_link)` **without the
  normalization** → navigates to a route that doesn't exist → **A12**.
- **Offers list:** `src/app/(tabs)/offers.tsx` → `fetchOwnerOffers(bucket, cursor)` →
  `owner_list_offers(p_limit, p_cursor_updated_at, p_cursor_id, p_bucket)`
  (`marketplace-app/db/2026-08-21-offer-owner-list-bucket-filter.sql`). Keyset pagination,
  20/page, server-side buckets All/Pending/Accepted/Declined. Broker authorization is
  `where coalesce(l.local_broker_id, l.owner_id) = auth.uid()`.
- **Dashboard:** **NOT IMPLEMENTED** — `(tabs)/index.tsx` has no offers tile and
  `get_broker_dashboard` computes no offer counters → **A11**.

**Thread detail:** `src/app/offer/[id].tsx` → `get_offer_thread(p_offer_id)`. Shows current
amount, asking price, tenant name, occupant count + type, move-in window, lease duration, pets,
and the full `offer_events` timeline. Live-updating via a Supabase Realtime channel on
`offer_events` INSERT + `offers` UPDATE, debounced 400 ms, signal-then-refetch through the RPC
(`offer/[id].tsx:137-166`).

---

## 3. Broker responds: accept / decline / counter

**Screen:** `src/app/offer/[id].tsx` — the `StickyFormFooter` action bar (`:398-478`).
**Gate:** `const isMyTurn = thread.status === 'awaiting_owner' && thread.viewerRole === 'owner'` (`:200`).
**Service:** `services/offers.ts:76-88` → `respondToOffer(offerId, action, counterAmount?)`
**RPC:** `respond_offer(p_offer_id, p_action, p_counter_amount)` — current body
`marketplace-app/db/2026-08-18-offer-lead-bridge.sql:87-214`

| Action | UI | Server effect |
|---|---|---|
| **Accept** | `Accept ETB N` button + confirm dialog | `offers.status → 'accepted'`, `is_single_unit` snapshotted, `accept` event. **Single-unit listing → `listings.status = 'under_offer'`** (Tier 1, soft — see step 6). Then `_attach_or_create_offer_lead()` bridges a warm Lead (Path B, Phase 6). |
| **Decline** | Danger button + "This ends the negotiation" confirm | `status → 'declined'`, `decline` event |
| **Counter** | Inline `Input` (digits only, thousands-grouped), min = 50% of asking (client pre-gate at `:202`, server re-validates 0.5×–5× band), 10-round cap surfaced as "Counter round N of 10" | `current_amount` updated, `status` flips to `awaiting_tenant`, `counter` event. Server raises `counter_limit_reached` past 10 rounds. |

**Money handling:** the counter amount stays a **raw digit string** all the way to PostgREST
(`offers.ts:82` — `p_counter_amount: counterAmount ?? null`), correctly honouring the no-float
rule. (The deal-closure path does **not** — see step 9 and **B1**.)

**After every mutating call** `notifyOffer(offerId)` fires the `notify-offer` edge function
best-effort, so the tenant gets a push; the in-app row was already committed by the RPC.

**Error surfacing:** `services/rpc.ts` maps server RAISE codes to human copy —
`not_your_turn`, `offer_closed`, `offer_too_low`, `counter_limit_reached`, `invalid_amount`,
plus network-failure detection.

---

## 4. No response in 12h → auto-SMS

**NOT IMPLEMENTED IN PARTNER-APP — backend cron only.**

`packages/api/src/cron/offer-expiry.ts` (`SMS_AFTER_H = 12`), run hourly, driven by
`offers.updated_at`. It sends an SMS to whichever party's turn it is — for a broker-managed
listing that is the broker, resolved as `coalesce(local_broker_id, owner_id)`, the same rule
`respond_offer` uses. Idempotency marker `reminder_sent_at` is written via raw SQL so it does
not bump the idle clock it measures; any fresh round re-arms it.

**partner-app's role: none.** It neither triggers, displays, nor acknowledges the 12h stage. The
offer card shows only `Updated {date}` (`(tabs)/offers.tsx:71`) — no countdown, no "respond
within Xh" badge.

---

## 5. No response in 48h → `ghost` → call-center queue

**Ghost transition:** `packages/api/src/cron/offer-expiry.ts` (`GHOST_AFTER_H = 48`) sets
`offers.status = 'ghost'` and stamps `ghost_at`. Non-terminal; the awaiting direction is frozen.
**Call-center queue:** `packages/api/src/ghost-offers.ts` (`getGhostOfferQueue`,
`logGhostCallAttempt`) — **portal-only**.
**Exit:** ≥3 logged call attempts **or** ≥5 days in ghost → terminal `expired`.

**partner-app's role — visibility only, and it is broken:**
- ✅ `OfferStatus` includes `'ghost'` with a correct doc comment (`types/index.ts:333-336`).
- ✅ Both status chips render it as a soft **"Following up"** warning badge
  (`(tabs)/offers.tsx:35`, `offer/[id].tsx:64`) — never silence, matching the spec's intent.
- ✅ `owner_list_offers`'s `pending` bucket includes `ghost`, so it stays in the broker's
  Pending tab.
- ❌ **The broker cannot act on it.** `isMyTurn` is false for `ghost`, so the entire action bar
  disappears — and even if it didn't, `respond_offer` guards
  `if v_status not in ('awaiting_owner','awaiting_tenant') then raise 'offer_closed'`. Only
  `respond_offer_on_behalf` was widened for ghost
  (`marketplace-app/db/2026-08-17-on-behalf-widen-ghost.sql`). → **A1, BLOCKER**

Net: at T+48h the broker is locked out of their own negotiation and can only wait for a
call-center agent or for the 5-day expiry.

---

## 6. On accept → `under_offer` (Tier 1) → later `reserved` (Tier 2) + backup queue

### 6a. Tier 1 — soft, at acceptance
`respond_offer`'s accept branch (`2026-08-18-offer-lead-bridge.sql:168-176`):
`update listings set status = 'under_offer' where id = … and status = 'active'` — single-unit
only. Deliberately: **no** auto-decline of rivals, **no** hard lock, listing stays discoverable
and `submit_offer` still accepts new offers on it. Multiple offers may sit `accepted` in
parallel.

**partner-app's reflection of Tier 1: none.** → **C1**
- `ListingStatus` (`types/index.ts`) has no `under_offer` member.
- `LISTING_STATUS_LABEL` (`lib/labels.ts:23`) has no key → `listing-card.tsx:73` and
  `listing/[id].tsx:176` render the literal string **`under_offer`** in the badge.
- `listingStatusTone()` falls through to `'neutral'`.
- `listing/[id].tsx:76` — `editable` excludes `reserved` but **not** `under_offer`, so the
  broker can still edit price and photos under live accepted offers.
- `(tabs)/listings.tsx` FILTERS has no pill for it; it vanishes from **Active** and is
  reachable only under **All**. → **C3**

### 6b. Tier 2 — hard, at the tenant's signature (partner-app **is** the trigger)
`_mark_agreement_signed(…, 'tenant', …)` —
`partner-app/db/2026-08-16-two-tier-reserve-agreement.sql:29-98`, called by
`mark_agreement_tenant_signed`, called by `services/agreements.ts:66` from
`app/agreement/[listingId].tsx:148`:

1. `select … from listings where id = … **for update**` — serializes concurrent signatures.
2. If `is_single_unit` and status **is not already** `reserved`:
   `status = 'reserved'`, `reserved_at`, `reserved_deadline_at = signature + 72h`,
   `reservation_extension_used = false`.
3. Rival suppression: every other offer on the listing in
   `('accepted','awaiting_owner','awaiting_tenant')` with `backup_queued_at is null` gets
   `backup_queued_at = signature` — **SLA suspended**. The winner's own offer is excluded
   best-effort by matching the Agreement's captured `tenant_phone` against `profiles.phone_number`.
4. If the listing was **already** `reserved`, a second signature does **not** overwrite — it
   inserts a `reservation_conflicts (listing_id, winning_agreement_id, losing_agreement_id)` row
   for admin tie-break.

**partner-app's reflection of Tier 2: essentially none.**
- No screen shows `reserved_deadline_at`, the 72h countdown, or `reservation_extension_used`
  (grep-confirmed: zero hits in `src/`). → **A9**
- The one-time extension (`extendReservation`, `packages/api/src/listings.ts`) is
  **call-center/portal-only** — **NOT IMPLEMENTED IN PARTNER-APP** (correct by design, but the
  broker isn't told it exists).
- `reserved` *is* handled: `editable` excludes it (`listing/[id].tsx:76`) and it has a label
  and warning tone — but the label reads **"Reserved (Offer Accepted)"**, which describes the
  retired single-tier design, not "tenant has signed, 72h clock running". → **C2**
- `reservation_conflicts` are invisible to the broker.

### 6c. Backup-offer queue
`backup_queued_at` is **not returned by any RPC partner-app calls** — not in
`owner_list_offers`'s SELECT list, not in `get_offer_thread`'s. So:
- A backup-queued offer renders as an ordinary green **"Accepted"** card with a live
  "Call tenant" contact block. → **A10**
- Worse, it still shows the **"The arrangement fell through"** link, and tapping it on a backup
  offer runs `report_fall_through`'s Tier-2 collapse branch — reopening the listing to `active`,
  **nulling the winner's `reserved_deadline_at`**, and reviving the whole backup queue.
  → **B3, BLOCKER**

**Backup revival (correct, server-side):** happens either at
`packages/api/src/cron/reserve-expiry.ts` (72h lapse) or in `report_fall_through`'s reserved
branch — each backup tenant gets one consolidated `reservation_lapsed` notification and their
`backup_queued_at` cleared. partner-app plays no part.

---

## 7. Showing scheduled — monitored vs. premium unmonitored

**Booking:** `packages/api/src/scheduling.ts` `confirmShowing()` — **portal / call-center only**.
**NOT IMPLEMENTED IN PARTNER-APP** (brokers cannot book their own showings).

**Who conducts it** — decided by `resolveAssignmentChain()`
(`packages/api/src/assignment.ts:49-130`), in strict order:
1. The listing's **premium** `local_broker`, if `assignment_status` is active →
   `assigned_broker_id` + `assigned_rep_id` = broker. **This is the unmonitored path.**
2. Otherwise the sub-city's earliest active **`subcity_admin`** → `assigned_subcity_admin_id` +
   `assigned_rep_id` = admin. **This is the monitored path** — the sub-city admin physically
   conducts the showing for standard/verified brokers.
3. Otherwise City Admin fallback; otherwise `escalate` → call-center queue.

**How partner-app enforces it — by data scoping, not by client checks:** every showing RPC is
`where sr.assigned_rep_id = b or sr.assigned_broker_id = b`
(`db/2026-07-16-partner-scheduler-subcity-admin.sql:276,291,322,356`). A standard/verified
broker's queries simply return nothing, and `(tabs)/_layout.tsx:70` additionally hides the
Schedule tab from them. **No bypass path was found** — spec item 5 is satisfied.

**Schedule surface:**
- `src/app/(tabs)/schedule.tsx` — week strip, 4 fixed daily slots.
- `src/app/schedule/[date].tsx` (552 lines) → `list_broker_slots(p_from, p_to)`. Per-slot:
  `blockSlot` (personal_time / company_activity), `unblockSlot`, `rescheduleShowing`
  (gated server-side by `_can_reschedule()` — sub-city admins always, brokers only at premium).
- Overdue detection: when today's schedule loads and a past slot has an unstarted showing,
  the client calls `notifyOverdueShowings()` (`schedule/[date].tsx:110`), which fans out to the
  rep, the city admins, and the city's call-center agents, deduped server-side on an 8-hour
  window (`db/2026-07-18-overdue-showing-notifications.sql`). *(That 8h is a notification dedup
  window, not an SLA.)*
- ⚠️ The slot card exposes the tenant's raw phone with one-tap **Call** and **WhatsApp**
  (`schedule/[date].tsx:333-355`), bypassing `get_offer_contact`'s call-center routing for
  high-value listings and preceding the Agreement's `contact_exchanged` boundary event. → **B6**

**Showing execution:** `src/app/showing/[id].tsx` → `services/showings.ts`
1. `getShowing` → `get_broker_showing`.
2. **Start** → `startShowing()` captures GPS best-effort (`expo-location`) and calls
   `start_broker_showing(p_showing_id, p_lat, p_lng)` (geofence check in
   `db/2026-07-16-showing-geofence-noshow.sql`), then invokes the `notify-showing-started`
   edge function → SMS + push + in-app 6-digit code to the tenant.
3. **Verify** → `verify_broker_showing_code(p_showing_id, p_code)` — the tenant reads their
   6-digit SMS code aloud; wrong code → `code_mismatch`. "Resend code to tenant" re-invokes
   start.
4. **No-show** → free-text reason required, then `complete_broker_showing(…,
   'tenant_did_not_attend', note)`. Copy states the Call Center is notified to re-engage.
5. **Complete** → `complete_broker_showing(p_showing_id, p_outcome, p_note)` with outcome ∈
   `interested` · `not_interested` · `needs_follow_up` · `owner_cancelled` ·
   `tenant_did_not_attend`.

---

## 8. Negotiation at the showing, final amount entry

**There is no in-app negotiation step.** On outcome `interested`, `showing/[id].tsx:86-96`
raises an alert whose copy is explicit: *"Once you agree on the price and terms with both
parties, close the deal…"* — i.e. price agreement happens **off-platform, verbally**, and the
lead moves to `negotiating` server-side.

The final agreed amount is captured in exactly **two** places, and they are **not linked to each
other**:

| Where | Field | Reaches |
|---|---|---|
| `app/agreement/[listingId].tsx:216` | **Agreed Amount (ETB)** — kept as a string, sent as `agreed_amount` | `agreements.agreed_amount` |
| `app/close-deal/[leadId].tsx:157` | **Closing Price (ETB)** — `Number()`-cast at `services/deals.ts:31` | `listing_transactions.closing_price` |

Nothing in partner-app cross-checks the two against each other, and neither is checked against
the accepted offer's `current_amount` → **A7, A8**.

**Forward routing from a completed showing** (`showing/[id].tsx:130-156`) — both buttons are
offered as peers:
- **"Fill Agreement"** → `/agreement/[listingId]?showingRequestId=…&leadId=…` — **the only
  entry point to the Agreement screen in the entire app** (grep-confirmed). → **A3**
- **"Close Deal"** → `/close-deal/[leadId]` — will hard-fail with `no_agreement_for_actor`
  unless the Agreement was completed first. → **B8**

---

## 9. `close_broker_deal` — what it does and doesn't do

**Screen:** `src/app/close-deal/[leadId].tsx` (295 lines)
**Service:** `services/deals.ts:29-45` → `closeDeal(leadId, values)`
**RPC (live version):** `db/2026-08-17-close-broker-deal-tenant-confirm.sql`

**Client-side gate:** `if (broker?.tier !== 'premium')` (`close-deal/[leadId].tsx:124`) renders
*"Only Premium brokers can close deals."* Server re-checks — `if v_tier <> 'premium' then raise
'not_premium'`. Every mobile close is therefore, by construction, the **unmonitored
self-reported premium close** that §10 targets.

**Form sections:** Deal Terms (closing price, contract type) · Parties (buyer/tenant +
seller/owner name & phone) · **Commission** (read-only, debounced 400 ms live preview via
`get_deal_commission_preview` — never editable, with "Collect from: Tenant/Seller") · Payment
(method → cascading company bank/wallet account picker via `list_deal_payment_accounts` →
transaction reference) · **Agreement Code** (free-text serial, upper-cased) · Supporting
documents (`PhotoStrip`, ≤5) · Remarks.

### What the RPC **does** (all confirmed present in the live version)

1. **Premium gate** — `not_premium` otherwise.
2. **Required-field validation** including `agreement_code` (`invalid_input`).
3. **Ownership** — the lead's listing must have `local_broker_id = b` (`forbidden`); one
   transaction per listing (`duplicate_application`).
4. **Agreement Code validation + consumption (§9, Phase 2 — SURVIVED):** unknown → `unknown_code`;
   `voided` → `code_voided`; `consumed_on_deal` → `code_already_consumed`;
   `allocated_to_id <> b` → `wrong_owner`. Then it requires an Agreement for this listing,
   `filled_by_id = b`, `status = 'photo_uploaded'`, `transaction_id is null` — else
   `no_agreement_for_actor`. On success: `agreement_codes.status = 'consumed_on_deal'` +
   `consumed_at`, `agreements.transaction_id = v_txn`, and a `code_consumed` agreement event.
5. **Commission rule resolution + freeze:** city-scoped rule first, platform default
   (`city_id is null`) as fallback, else `no_commission_rule`. Computes
   `v_total = round(price × total_commission_pct, 2)` and stores it as the immutable basis.
6. **Offer linkage (§1/§8, Phase 1 — SURVIVED, and §6-corrected):**
   counts offers `where status = 'accepted' **and backup_queued_at is null**`. Exactly one →
   link `offer_id` + snapshot `accepted_offer_amount`. Zero → `closed_without_offer_reason =
   'no_accepted_offer'`. More than one → `'ambiguous_accepted_offers'`. **Never fabricates a
   link.** The `backup_queued_at is null` filter is what makes this work under Tier 1's
   multiple-accepted-offers world.
7. **Transaction insert** with `verification_status = 'pending_financial_verification'` and
   **`tenant_confirmation_status = 'pending'`** (§10, Phase 5).
8. **Listing → `rented` / `sold`** (by `purpose`), `is_public = true`; **lead → `converted`**.
9. **Legal documents:** each uploaded key inserted as `title_deed` (sale) or `lease_agreement`
   (rent).
10. **Notifications:** a `tenant_confirm_amount` in-app notification to
    `coalesce(lead.authenticated_prospect_id, offers.tenant_id)`; a `deal_pending_verification`
    notification to every active `city_finance_profile` in the city.
11. **Audit log:** `listing_closeout_committed` capturing listing/lead/price/rule/total,
    `agreement_id`, `agreement_code`, `offer_id`, `accepted_offer_amount`,
    `closed_without_offer` + reason.

### What the RPC **deliberately does NOT do** (2026-08-15 defer-commission — SURVIVED)

- ❌ No `transaction_ledger_entries`.
- ❌ No `payout_requests`.
- ❌ No `performance_rating` bump (that moved to `packages/api/src/finance.ts:619-630`, at verify).

Commission is a **frozen basis only**. Nothing is owed, split, or payable at close.

### What is silently lost

`payment_account_id` — the client sends it (`services/deals.ts:38`) and the form has a full
cascading picker for it, but no `close_broker_deal` version since 2026-08-15 declares, validates,
or inserts it. Regression traced across all 8 versions. → **B2**

### Money handling at close
`closing_price: Number(values.closing_price)` and `getDealCommissionPreview(…, price: number, …)`
put ETB through JS doubles; `commissionPreview.total_commission.toLocaleString()` renders it.
→ **B1**

### After submit
`Alert.alert('Deal submitted', 'City Finance will verify and activate your commission.')` then
`router.replace('/(tabs)/deals?bucket=pending')` — which lands on an **empty list**, because
`list_broker_deals` inner-joins `payout_requests` that no longer exist at this stage. → **A2**

---

## 10. Agreement filling → signatures → photo

**Screen:** `src/app/agreement/[listingId].tsx` (293 lines) — reachable **only** from a completed
`interested` showing. → **A3**
**Local store:** `src/lib/agreement-draft-store.ts` (AsyncStorage, key `gzp_agreement_drafts`)
**Service:** `src/services/agreements.ts`
**RPCs:** `db/2026-08-15-agreement-code-system.sql` + `db/2026-08-16-two-tier-reserve-agreement.sql`

### 10a. Offline-first draft (`draft` → `filled`)
Fields: owner name/phone, tenant name/phone, **agreed amount** (string, no float cast),
lease period months, other terms. GPS captured best-effort at save.

**Order of operations (correct):** `saveLocalDraft()` writes to AsyncStorage **first** with
`pendingSync: true`, *then* `syncAgreementDraft()` attempts the push. A failed sync is explicitly
**not** treated as an error — the UI shows *"Saved on this device — will sync automatically when
online."*

**Idempotent sync:** `save_agreement_draft(p_client_draft_id, p_payload)` upserts on the
client-minted `client_draft_id`, so any number of retries collapse to one row. It also
**never regresses status** — `status = case when v_filled and status = 'draft' then 'filled'
else status end`, so a late sync of an early edit cannot undo a recorded signature.

**Status derivation:** `v_filled` is true once owner name+phone, tenant name+phone and
`agreed_amount` are all non-null → `draft` becomes `filled`, and **three** events are written:
`drafted`, `filled`, and the discrete **`contact_exchanged`** anti-leakage boundary marker.

**Sync trigger:** `syncAllPendingAgreementDrafts()` + an `AppState → 'active'` listener,
registered **inside this screen only** (`agreement/[listingId].tsx:90-96`). Not app-level. → **A5**

### 10b. Signatures (online-only, sequential)
`markTenantSigned` → `mark_agreement_tenant_signed(id, occurredAt)`, then `markOwnerSigned` →
`mark_agreement_owner_signed`. Both wrap `_mark_agreement_signed`, which enforces the ladder
(`filled` → `tenant_signed` → `owner_signed`, else `invalid_state`) and writes an
`agreement_events` row with the actor's role and the **device-reported** `occurred_at`.

Both buttons require `draft.serverId` — i.e. the draft must have synced at least once. The form
fields lock at `tenant_signed` (`fieldsLocked`, `:98`). The UI copy correctly anticipates the
real-world gap: *"Tenant signs at the showing; the owner's signature frequently follows hours or
days later."*

**⚠ The tenant-signature call is the Tier-2 reserve trigger** — see step 6b. The screen says
nothing about the 72h clock it starts. → **A9**

### 10c. Photo of the signed paper (`owner_signed` → `photo_uploaded`)
`takePhoto()` / `pickImage()` → `processImage()` (WebP) →
`uploadProcessedImage(base64, 'agreements/{uid}')` → Supabase Storage under the actor's own
folder (RLS policy `mobile_agreement_photo_upload` restricts
`(storage.foldername(name))[1] = 'agreements' and [2] = auth.uid()`) →
`register_agreement_photo(p_agreement_id, p_storage_path, p_file_hash)`.

That RPC requires `status = 'owner_signed'`, inserts a `legal_documents` row of type
`signed_agreement_photo`, flips the Agreement to `photo_uploaded` with `photo_document_id`, and
writes a `photo_uploaded` event. Online-only by design.

⚠️ `p_file_hash` is passed as **`null`** by `services/agreements.ts:99` — the tamper-evidence
hash column is never populated from mobile.

On success: *"Agreement photo saved — the Agreement is now ready to close — enter its code at
Deal Closure"*, and a **"Continue to Close Deal"** button appears (only if a `leadId` param was
carried through from the showing).

### 10d. `verified` — NOT SET BY PARTNER-APP
`STAGE_ORDER` (`agreement/[listingId].tsx:45`) lists `verified` as the terminal stage, but no
mobile RPC ever writes it. It is set by the portal at verification.

### 10e. Draft-store caveats
`getLocalDraftForListing()` returns the **most recent** local draft for a listing. After a
fall-through and a second attempt on the same listing, the screen resumes the *old* draft —
whose `serverId` points at an already-consumed Agreement — and renders it as complete.

---

## 11. verifyDeal → verification gate → commission materialization → payout

**ENTIRELY NOT IMPLEMENTED IN PARTNER-APP.** Owner: `packages/api/src/finance.ts`
(City Finance role, portal only).

The chain:
1. City Finance opens the pending deal in the portal.
2. **`integrityHoldReason()`** (`finance.ts:34-55`) blocks materialization if **any** of:
   - `tenant_confirmation_status = 'mismatch'` → *"tenant reported a mismatch"*
   - `tenant_confirmation_status = 'pending'` → *"awaiting the tenant's confirmation"*
   - `closing_price < accepted_offer_amount × 0.9` (`VARIANCE_MIN_RATIO`) → *"more than 10%
     below the accepted offer"*
   A City-Admin-or-above **variance approval** (`variance_approved_at` / `_by` / `_reason`) is
   the only clearance.
3. Once clear, `verifyDeal` recomputes the split from the **frozen** `commission_rule_id` +
   `total_commission`, creates the `transaction_ledger_entries` and the `payout_requests`
   (including the broker's), and bumps the broker's `performance_rating` by 0.1, capped at 5.00
   (`finance.ts:619-630`).
4. Payout progresses `pending → approved → payment_submitted → settled`
   (`packages/api/src/payouts.ts`).

**What partner-app shows of all this (spec item 8 — commission must not read as final before
verification):**

| Surface | Behaviour |
|---|---|
| `(tabs)/deals.tsx` DealCard | `bucket === 'pending'` renders a clock icon + **"Pending Financial Verification"** in warning colour. `active` renders a `Commission {status}` badge where `pending`/`approved` both map to the label **"Unpaid"** (`lib/labels.ts:52-58`). `paid` renders "Paid — {date}". ✅ **Correct — commission never reads as paid before settlement.** |
| `deal/[id].tsx` Commission section | Shows the broker's amount + a status badge + *"Commission amounts are calculated by the system and are read-only."* The **Commission Payment** block (method/reference/date/"Paid By: Finance Team") is gated on `commission_status === 'settled'`. ✅ Correct. |
| **The gap** | ⚠️ Every one of those rows is served by an RPC that **inner-joins `payout_requests`** — which don't exist until step 3. So a just-closed deal is invisible in all four buckets and in the dashboard's `deals_pending` counter. The correct "not yet paid" copy exists but has nothing to render. → **A2** |
| Tenant-confirmation / variance state | **Not surfaced at all** — `BrokerDeal` has no such field. The broker cannot distinguish "finance is busy" from "the tenant hasn't confirmed". → **A6** |

**`confirm_closing_amount`** — the tenant's side of §10
(`marketplace-app/db/2026-08-17-confirm-closing-amount.sql`). **NOT IMPLEMENTED IN
PARTNER-APP — and correctly so:** the broker is the reported party; a broker-side confirm
surface would defeat the control. The only thing partner-app should add is *read* visibility
(A6), not a confirm action.

---

## 12. Fall-through / decline / no-show handling

| Path | partner-app surface | RPC / effect |
|---|---|---|
| **Decline an offer** | `offer/[id].tsx` Decline button + "This ends the negotiation" confirm | `respond_offer(…, 'decline')` → `status = 'declined'`, `decline` event, tenant notified |
| **Fall-through after acceptance** | `offer/[id].tsx:305-322` — an underlined "The arrangement fell through" link inside the green accepted card, with deliberately non-blaming copy: *"This isn't a rejection of anyone's terms."* Terminal state gets its own explanatory card at `:327-337` | `report_fall_through(p_offer_id)` → offer `fell_through`; **tier-aware reopen**: `reserved` → `active` + clear the 72h fields + revive & notify the whole backup queue; `under_offer` → `active` **only if this was the last accepted offer**. High-value listings additionally route the notification via the assigned advisor. |
| ⚠️ **Fall-through on a backup offer** | Same link, rendered because partner-app can't see `backup_queued_at` | Runs the **`reserved` branch** and voids the *winning* tenant's live 72h reserve. → **B3, BLOCKER** |
| **Tenant withdraws** | Read-only — `withdrawn` chip + *"The tenant withdrew this offer."* | tenant-side RPC |
| **Offer expired** (ghost backstop) | `expired` chip + *"It closed automatically after going without a response. No terms were rejected."* | `packages/api/src/cron/offer-expiry.ts` |
| **Auto-declined** | `auto_declined` chip + *"another offer on the listing was accepted."* — ⚠️ describes behavior **retired** by the two-tier model; rivals are now `backup_queued`, not auto-declined. Historical rows only. → **B10** | — |
| **Showing no-show** | `showing/[id].tsx` — "Tenant did not attend", mandatory free-text reason, copy states the Call Center is notified to re-engage | `complete_broker_showing(…, 'tenant_did_not_attend', note)` |
| **Owner cancelled / not interested / needs follow-up** | Outcome buttons on the same screen | `complete_broker_showing(…, outcome)` |
| **Overdue showing** | Auto-fired from `schedule/[date].tsx:110` when a past slot has an unstarted showing | `notify_overdue_showings()` → rep + city admins + call-center agents, 8h dedup |

---

## 13. Edge cases

### 13a. Single-unit auto-decline — **RETIRED, and partner-app still describes it**
Pre-two-tier, accepting on a single-unit listing auto-declined every rival
(`marketplace-app/db/2026-08-08-offer-counter-cap.sql:142`). `2026-08-16-two-tier-reserve.sql`
removed it, along with the `offers_one_accepted_per_single_unit_idx` unique index. Nothing writes
`auto_declined` today. partner-app's explanatory copy still asserts it. → **B10**

### 13b. Reserved-listing hidden-offer resurfacing — **NOT IMPLEMENTED IN PARTNER-APP**
Suspended backup offers are revived by `packages/api/src/cron/reserve-expiry.ts` (72h lapse) or
by `report_fall_through`'s reserved branch. Each backup tenant gets one consolidated
`reservation_lapsed` notification. The **broker** is not notified, and no partner-app screen
ever showed those offers as suspended in the first place. → **A10**

### 13c. Variance-approval hold — **NOT IMPLEMENTED IN PARTNER-APP**
The `>10% below accepted offer` hold and its City-Admin clearance live entirely in
`packages/api/src/finance.ts`. partner-app neither warns before submit (**A7**) nor reports the
hold after (**A6**).

### 13d. Manual override — **CORRECTLY ABSENT from partner-app** ✅
`verifyDealManualOverride()` (`packages/api/src/finance.ts:447-478`) is the manual override.
It is restricted to `super_admin` (the one role `verifyDeal` deliberately locks *out*), requires
a mandatory written justification plus a recent re-auth, is logged under a distinct
`deal_verified_manual_override` audit action, and stamps `verified_via = 'manual_override'` so
Phase-5 integrity/variance reporting can never mistake it for an agreement-verified close
(`packages/api/src/broker-integrity.ts:59-63` filters on exactly that). It bypasses
`integrityHoldReason` entirely by going straight to `materializeVerifiedTransaction`.

Confirmed by grep: no override or manual-verify path exists anywhere in `partner-app/src` or
`partner-app/db`. **Correct — spec satisfied.**

### 13e. Reservation conflict (double signature) — **NOT SURFACED**
A second tenant signature while the listing is already `reserved` inserts a
`reservation_conflicts` row for admin tie-break. `mark_agreement_tenant_signed` still returns
`{status: 'tenant_signed'}`, so the broker's UI shows a normal green tick and **no indication
that they just lost the race**. The Agreement will later fail at close (or belong to the losing
party) with no warning. → related to **A9/A4**

### 13f. Blocked / restricted broker
`broker.is_blocked` (from `get_broker_context`) renders a banner on the Dashboard
(`(tabs)/index.tsx:95-103`) and on the Schedule tab, and `_require_scheduler` + `blocked_by_admin`
stop new showing assignments. `resolveAssignmentChain` skips a blocked premium broker and falls
through to the sub-city admin — i.e. a blocked broker's showings silently become monitored.

### 13g. Listing deletion under a live reserve
`delete_broker_listing` guards only for an existing `listing_transactions` row; the UI gates only
on `status !== 'closed'`. A `reserved` or `under_offer` listing with a signed Agreement can be
soft-deleted from the app. → **B4**

### 13h. Broker-tier gates, summarized
| Capability | standard | verified | premium | subcity_admin |
|---|---|---|---|---|
| Create listing | ✅ (→ `pending_verification`) | ✅ (→ `active`) | ✅ (→ `active`) | — |
| See / respond to offers | ✅ | ✅ | ✅ (tab hidden → Account menu) | — |
| Schedule tab | ❌ | ❌ | ✅ | ✅ |
| Conduct showings | ❌ (sub-city admin monitors) | ❌ (monitored) | ✅ (unmonitored) | ✅ |
| Reschedule a showing | — | — | ✅ (`_can_reschedule`) | ✅ |
| Fill an Agreement | ✅ (`_require_scheduler`) | ✅ | ✅ | ✅ |
| **Close a deal** | ❌ `not_premium` | ❌ `not_premium` | ✅ | ❌ |
| Be allocated an Agreement Code | ❌ | ❌ | ✅ | ❌ |

---

## The workflow in one line

```
listing (upsert_broker_listing, video sort_order −1)
  → tenant offer (submit_offer, marketplace)  → push + in-app → partner-app Offers tab
  → respond_offer accept/decline/counter      → accept flips single-unit listing to under_offer (Tier 1)
  → [12h SMS · 48h ghost — backend cron; broker is LOCKED OUT at ghost]
  → showing booked by portal → conducted in partner-app (premium = unmonitored, else sub-city admin)
  → outcome `interested`
  → Agreement: offline draft → filled (+contact_exchanged) → tenant_signed  ⇒ TIER-2 RESERVE, 72h, rivals → backup queue
                                                          → owner_signed → photo_uploaded
  → close_broker_deal (premium only): consumes the Agreement Code, links the non-backup accepted offer,
                                       FREEZES total_commission, sets tenant_confirmation_status='pending'
                                       — creates NO ledger, NO payout, NO rating bump
  → [tenant confirm_closing_amount — marketplace-app]
  → [City Finance verifyDeal — portal: integrity hold → split → payout → rating +0.1]
  → partner-app Deals tab shows "Pending Financial Verification" … except the row is invisible until
    the payout exists (A2), and the tenant-confirmation hold is never shown (A6).
```
