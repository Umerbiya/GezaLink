# Stage 4: Mobile (marketplace-app, partner-app)

**Status:** IN PROGRESS. Phase 4.1 (marketplace-app) and Phase 4.2 (partner-app) code-complete 2026-10-07; manual device passes outstanding for both. 4.3 tooling ready 2026-10-07; store release, floor raise and the 7-day watch are operational and not done.
**Goal:** Both Expo apps use the Stage 2 RPC surface and the target vocabulary. A raised forced-update floor closes the compatibility window, so Stage 5 can delete the compat wrappers.

**Ground rules:**
- Each app is a standalone npm project; it is not a pnpm workspace member. Run commands from inside the app directory.
- Both apps call RPCs through `apiClient.call('<rpc>')` → `apps/api` (`/v1/*`). They do **not** import `@Gezalink/api` or `core-sdk`.
- Business rules duplicated on the client must be checked against the server (CLAUDE.md "Don't assume mobile and web share validation").
- Error codes are matched verbatim. Add the new codes from Stage 2 to each app's copy maps: `contact_required`, `customer_name_required`, `requirement_not_active`, `deal_exists`, `ambiguous_accepted_offers`, `not_a_customer`, `offer_draft_not_found`, `not_executor`, `executor_frozen`, `executor_not_eligible`, `not_agreement_capturer`, `offer_not_accepted`, `agreement_not_ready`, `code_mismatch`, `code_not_bound` (the full list is in Stage 2.10).
- Each app's own `CLAUDE.md` / `AGENTS.md` applies.

---

## Phase 4.1: marketplace-app

### Objective
Customers see their requirements and their advisor. They contact, request and offer through the converged entry points. They confirm advisor-drafted offers.

### Screens and services

| File | Change |
|---|---|
| `src/services/contact.ts` | `create_contact_attempt` → `create_inquiry(p_listing_id, p_device_id)`. Same channel payload; drop `p_contact`. |
| `src/services/find-me.ts`, `src/components/find-me-sheet.tsx` | Still `create_find_me_request` (signature unchanged). Read `request_id` (now a requirement id). Success copy: "Your request is with GezaLink — an advisor will contact you". The contact field is required client-side (server raises `contact_required`). |
| `src/services/api/offers-repo.ts`, `src/types/offer.ts` | Read `state` + `close_reason` instead of the legacy `status`. Add `confirmOfferDraft(id)` → `confirm_offer_draft`. Error map: add the new codes. Status → label/bucket mapping moves to the v2 values (`draft`, `submitted`, `countered`, `accepted`, `rejected`, `withdrawn`, `expired`, `fell_through`); "ghost" is derived from `ghost_at` (the "we're following up" message is unchanged). |
| `src/app/offers/index.tsx`, `src/app/offers/[id].tsx` | Draft banner + Confirm/Decline. The advisor card (`src/components/advisor-card.tsx`) reads the advisor from the requirement. Turn logic: `submitted` = waiting on owner, `countered` = your turn. |
| `src/app/owner/offers.tsx`, `src/app/owner/[id].tsx` (owner side) | `owner_list_offers` v2 fields. Never shows drafts (server already filters). |
| `src/services/api/appointments-repo.ts`, `src/types/appointment.ts`, `src/lib/appointment-status.ts`, `src/app/appointments/[id].tsx` | v2 showing statuses (`requested`, `confirmed`, `in_progress`, `completed`, `cancelled`, `no_show`) + `cancel_reason`; show the advisor. |
| `src/services/api/showings-repo.ts` | `cancel_showing` / `confirm_showing` unchanged names. Remove any `request_showing` reference if present (grep). |
| **New** `src/app/requests/index.tsx` + `src/services/api/requirements-repo.ts` | "My requests": `get_my_requirements` → cards with status, summary, advisor card, showing/offer counts. "Cancel request" → `cancel_my_requirement(p_requirement_id)` (added in Stage 2.10). |
| `src/app/(tabs)/account.tsx` | Add a "My requests" row. |
| `src/lib/deep-link.ts`, `src/app/notifications.tsx` | New templates: `requirement_assigned`, `offer_draft_ready`, `showing_outcome_recorded` → deep links `/requests`, `/offers/[id]`, `/appointments/[id]`. |
| `src/i18n/messages.ts` | Requirement / request / advisor strings (en + am). Remove "lead" strings. |
| `src/app/listing/[id].tsx` | No CTA change (managed: Talk to GezaLink + Send Offer; direct: Contact). Verify `gated` still keys on `is_high_value`. |
| `db/` | Dated SQL copies of every consumer RPC rewritten in Stage 2; `db/README.md` index updated (CLAUDE.md requirement). |

### Tests (`npm test`, jest, `src/**/*.test.ts`)
- `offers-repo` status mapping (v2 → bucket/label, ghost derivation);
- appointment status mapping;
- `friendlyOfferError` covers the new codes;
- requirements-repo shape.

### Acceptance criteria
- `npx tsc --noEmit`, `npx eslint .`, `npm test` green.
- `.github/workflows/mobile-ci.yml` green.
- Manual device/simulator pass of: contact → request appears → advisor visible → offer → counter → accept → appointment.

### Status (4.1): code-complete 2026-10-07

`npx tsc --noEmit`, `npx eslint .` (no errors; one warning from the generated
`.expo/types/router.d.ts`), `npm test` (19 suites, 156 tests) and an
`expo export --platform android` bundle are green. `apps/api` `registry.test.ts` and
`error-contract.test.ts` were updated (below) and the api-server suite is green (the 3
database-attached suites skip, as without `verify-phase3.sh`). **Not done:** the manual
device pass in the acceptance criteria, and a run of `mobile-ci.yml` itself.

New: `src/app/requests/index.tsx`, `services/api/requirements-repo.ts`, `types/requirement.ts`,
`lib/requirement.ts`, `lib/offer-status.ts`, `lib/appointment-state.ts`,
`db/2026-10-03-customer-requirements.sql` (+ README row). 11 new test files.

### Deviations and findings (recorded while implementing 4.1)

1. **`gated` does not key on `is_high_value`; the plan's "verify" came back negative, and it was
   left alone.** `listing/[id].tsx` computes `gated = listing.price >= appConfig.antiLeakageThresholdEtb`
   (a hard-coded 40,000). The `mobile_listings` view hard-codes the same 40,000 for the
   `owner_phone` reveal. The server decides a listing's tier from `listings.is_high_value`, frozen at
   publication from `system_configuration.anti_leakage_threshold_etb` (schema default **30,000**), and
   `create_inquiry` raises `not_high_value` from it. So the two agree only while the configured
   threshold is 40,000 and no listing was classified under another one. A listing priced 30,000-39,999
   that the server calls high-value is shown to the app as direct, with the owner's phone. Fixing it
   means exposing `is_high_value` on `mobile_listings` (a hand-run SQL change on the shared project)
   and reading it in the app: a cross-layer change, so not folded into 4.1. **Needs a decision:**
   what the production threshold actually is, and then that change.
2. **Turn logic is exact, not approximate.** "`countered` = your turn" is right only for the
   customer; the server (`_apply_offer_response`) fixes it as `submitted` → the property side,
   `countered` → the customer, so `lib/offer-status.ts` keys on the viewer. Declining an
   advisor's draft is `withdraw_offer` (it accepts `draft`), not a new RPC.
3. **One status module replaces three copies of the same `switch`** (offers list, thread, owner
   list). The old copies had no `ghost` case, so a ghosted offer returned the legacy `status = 'ghost'`
   and `statusMeta` returned `undefined`: a latent crash on `meta.className`. v2 derives ghost from
   `ghost_at`, and the unknown-state default can no longer throw.
4. **The legacy `status` is not read anywhere for offers.** For appointments `status_v2` is read and
   the legacy string is only a fallback for a row with no `status_v2` (a showing the backfill has not
   reached), folding `dispatched`/`scheduled` → `confirmed` and `bypassed` → `cancelled`.
5. **`no_show` is shown as "Missed" and filed under the Cancelled tab**, off the stepper. The stepper
   is now three milestones (requested → confirmed → completed). Pure showing logic moved to
   `lib/appointment-state.ts` because `appointment-status.ts` imports lucide icons, which jest's node
   environment cannot load.
6. **`create_contact_attempt` is no longer called**, but its route stays in `http-map.ts` for installed
   builds until 5.3. `registry.test.ts` now carries `KEPT_FOR_OLD_BUILDS = ['create_contact_attempt']`;
   `AHEAD_OF_APPS` shrank to `['close_broker_deal_v2']` (partner-app, 4.2) and `DROPPED_STILL_CALLED`
   is gone (nothing calls `request_showing` any more). The five-minute task for 4.2 is deleting
   `AHEAD_OF_APPS`.
7. **`error-contract.test.ts` pin 56 → 65.** The nine added copy-map keys are all codes live SQL raises
   (the test's own "every key is producible" and exact dead-key checks passed), so none is invented:
   `offer_draft_not_found`, `listing_not_available`, `customer_not_registered`, `not_a_customer`,
   `requirement_not_active`, `requirement_not_found`, `customer_name_required`,
   `showing_not_cancellable`, `sub_city_required`. The executor / agreement / deal codes in the plan's
   list (`not_executor`, `not_agreement_capturer`, `deal_exists`, …) are raised only by partner-app
   RPCs, so marketplace-app has no copy for them; `code_not_bound` and `offer_not_ghost` are raised
   by nothing (2.10 deviation 6).
8. **Notification templates.** The app is template-agnostic: the server writes `title`, `body` and
   `deep_link`, and the only client rule is the `isKnownRoute` allow-list. `/requests` is added;
   `/offers/<id>` and `/appointments/<id>` were already allowed. Of the plan's three templates only
   `offer_draft_ready` is customer-bound. `requirement_assigned` and `showing_outcome_recorded` go to
   the *advisor* with `/admin/...` links, which `isKnownRoute` correctly refuses. There is **no
   customer-facing "your advisor has been assigned" notification** on the server today; if one is
   wanted it needs a new template that deep-links to `/requests`.
9. **The advisor's phone is shown to the customer** (a "Call <name>" button on `AdvisorCard`), because
   `get_my_requirements`, `get_my_appointments` and the offer reads return it as the advisor card. That
   is a GezaLink employee, not the property side, so it does not weaken the anti-leakage rule, but it
   is a visible decision: drop `phone` from the card's props to remove the button.
10. **The find-me result key.** The RPC returns `requirement_id` and `request_id` (the same value)
    plus the old-build aliases; the app reads `requirement_id ?? request_id` and no longer exposes
    `merged` (always false now). The sheet already required a contact client-side.
11. **No mirror existed** for `get_my_requirements` / `cancel_my_requirement`, so
    `db/2026-10-03-customer-requirements.sql` was added (validated against the local replica in a
    rolled-back transaction). Every other consumer RPC the app calls already had a Stage 2 mirror.
    `src/app/owner/[id].tsx` has no offer code and was not changed.

### Open items

- Manual device pass (acceptance criteria), then `mobile-ci.yml`.
- The "Call your advisor" button on an accepted managed offer still dials the call-center number via
  `create_inquiry`, which now records an inquiry on every tap. Pointing it at the advisor's own number
  (the card already does) is a product call.
- Decide item 1 above before the forced-update floor is raised (4.3).

---

## Phase 4.2: partner-app

### Objective
Brokers keep property-side work only. Deals close against an explicit offer. Showing completion no longer touches customer workflow.

### Screens and services

| File | Change |
|---|---|
| `src/app/close-deal/[leadId].tsx` | **Rename** → `src/app/close-deal/[offerId].tsx`. Entry from the offer detail (accepted, non-backup) instead of a lead. `src/services/deals.ts`: `close_broker_deal` → `close_broker_deal_v2(p_offer_id, p_payload)`. Error map: `deal_exists`, `ambiguous_accepted_offers`. |
| `src/services/offers.ts`, `src/services/offers-map.ts`, `src/app/(tabs)/offers.tsx`, `src/app/offer/[id].tsx` | v2 `state`/`close_reason`. Show the customer's **advisor name + phone** for coordination (the broker never becomes the advisor). "Close deal" button on accepted offers → the new route. |
| `src/services/showings.ts`, `src/app/showing/*`, `src/app/schedule/*` | Showing RPCs now authorize by **assigned executor** (`not_executor` replaces `not_broker` for showing calls; map it to "This showing is assigned to someone else"). A broker sees and runs only showings where they are the executor; the server already filtered this through `assigned_rep_id`/`assigned_broker_id`, so there is no UX change. If an advisor or admin takes over a showing before start, it disappears from the broker's schedule. v2 showing statuses. `complete_broker_showing` keeps the same outcome strings (server maps). The "no-show" button sends `tenant_did_not_attend` (server → `no_show`). The showing detail shows the requirement summary + advisor contact from `get_broker_showing`. Remove any client-side lead references. |
| `src/services/agreements.ts`, `src/lib/agreement-draft-store.ts`, `src/app/agreement/*` | **Entry point:** "Fill Agreement" opens from an **accepted offer** (offer detail) or from a completed showing, never from a bare listing. The route becomes `src/app/agreement/[offerId].tsx`. `save_agreement_draft` payload: send `offer_id` **only** (no `lead_id`, no `requirement_id`, no trusted `listing_id`). Offline drafts already stored with `lead_id` are mapped by the server during the window; on upgrade, the local store migration rewrites the key name and the value is resolved server-side. **Photo step:** the broker types the serial printed on the form; `register_agreement_photo(…, p_code_serial)` binds it (D10). A broker is shown the agreement steps only when they are a capturer (`not_agreement_capturer` otherwise). Owner signature + photo stay available to the broker as designated closer on an agreement someone else (for example the advisor) captured. |
| `src/app/close-deal/*` (agreement part) | The code field now confirms the **bound** serial: show the bound agreement's photo thumbnail and capturer name, and ask the broker to re-enter the serial from the form (`code_mismatch` / `code_not_bound` / `agreement_not_ready` mapped). |
| `src/app/deal/*`, `src/app/(tabs)/deals.tsx` | `list_broker_deals` / `get_broker_deal` unchanged (they read `listing_transactions`). Copy: "Deal". |
| `src/lib/labels.ts`, `src/i18n/translations.ts` | v2 labels; remove lead wording. |
| `db/` | Dated SQL copies of every broker RPC rewritten in Stage 2; `db/README.md` updated. |

### Tests (`npm test` → `node --import tsx --test src/**/__tests__/*.test.ts`)
- status label mapping;
- the close-deal payload builder (offer id required);
- the agreement draft payload (`offer_id` only);
- the photo call includes the code serial.

### Acceptance criteria
- `npx tsc --noEmit`, `npx eslint .`, `npm test` green.
- Manual pass: accepted offer → start showing → OTP → complete interested → agreement (bind code at photo) → close deal v2 (re-enter serial) → deal appears pending verification.
- Manual pass (D10, AG1): an advisor captures in the portal at the showing; the broker records the owner signature in partner-app and closes with the same serial.

partner-app had no CI workflow. `.github/workflows/partner-ci.yml` (added in 4.2) mirrors `mobile-ci.yml`, path-filtered to `partner-app/**` and `packages/api-client/**` (which it links by `file:`). A rewrite of this size should not ship untested.

### Status (4.2): code-complete 2026-10-07

`npx tsc --noEmit`, `npx eslint .` and `npm test` (53 tests; 26 in four new files, 2 added to `offers.test.ts`) are green in `partner-app`, and an
`expo export --platform android` bundle builds. `@Gezalink/api` passes **3812 / 9 skipped** with the replica
attached (new `partner-offer-keyed.db.test.ts`, 6 cases; `deals.db.test.ts` and `showing-executor.db.test.ts`
unchanged and green), `@Gezalink/api-server` passes except `generated-freshness` (it diffs the generated files
against `HEAD`, so it stays red until they are committed; two consecutive `pnpm generate:api` runs are
byte-identical), and `@Gezalink/api-client` passes (22). **Not done:** the two manual passes in the
acceptance criteria, a run of `partner-ci.yml` itself, and applying the new migration anywhere but the replica.

New in `partner-app`: `lib/offer-state.ts`, `lib/showing-state.ts`, `lib/agreement-payload.ts`,
`lib/deal-payload.ts` (all pure, all tested), routes `agreement/[offerId]` and `close-deal/[offerId]` (renamed),
`db/2026-10-07-partner-offer-keyed.sql` (+ README rows). New in the repo: `.github/workflows/partner-ci.yml`.

### Deviations and findings (recorded while implementing 4.2)

1. **The plan assumed offer-keyed reads that Stage 2 did not build.** `close_broker_deal_v2` takes an offer, but the
   two reads the close-deal screen makes while the broker types, `list_deal_payment_accounts(p_lead_id)` and
   `get_deal_commission_preview(p_lead_id, …)`, were still lead-keyed, and nothing mapped a completed showing to its
   accepted offer. A screen routed by `[offerId]` cannot call either. Added migration
   `20261007100000_workflow_partner_offer_keyed` (+ the `partner-app/db` mirror): `list_deal_payment_accounts_v2`,
   `get_deal_commission_preview_v2`, `get_offer_agreement(p_offer_id)` and `get_broker_showing.accepted_offer_id`.
   Three new routes, so `RPC_NAMES` is 88 → 91 (pins updated in `registry`, `route-surface`, `api-client`). The v1
   lead-keyed pair stay, in `KEPT_FOR_OLD_BUILDS` with `close_broker_deal`, until 5.3. `AHEAD_OF_APPS` is gone.
   `infra/postgres/extracted/` was **spliced by hand** (the three new functions, the two changed bodies, their index
   and grant lines): a full re-extract against the replica rewrites ~18k lines of `live-schema.sql` that are replica
   drift, not this phase. Re-extract after the production apply.
2. **`get_offer_agreement` never returns the bound serial.** The closer re-enters the serial from the form and the
   server compares it (`code_mismatch`); echoing it back would turn that check into "copy what the screen shows". It
   returns `code_bound`, who captured it (`filled_by_name`, `filled_by_me`), the steps done and `closed`.
3. **`list_broker_slots` was missed by 2.6 and leaked the customer's phone before the OTP.** `get_broker_showing`
   withholds the phone until `code_verified_at`; `list_broker_slots` still returned `coalesce(lead.prospect_contact,
   profile.phone_number)` for any scheduled slot, and the day view put Call / WhatsApp buttons on it. It also joined
   `leads`, which 5.3 drops. Rewritten: first name only, phone only after the OTP, no `lead_ref`, v2 status and
   outcome added. **Installed older builds lose the pre-OTP Call / WhatsApp buttons**, which is the intended behaviour.
4. **The document presign route refused the designated closer.** D10 rule 3 lets `filled_by_id` **or** the designated
   closer register the agreement photo (`_require_agreement_capturer(…, 'photo')`), but
   `/v1/documents/presign` admitted only `filled_by_id`, so a closer photographing an advisor-captured agreement
   got no upload URL. It now also admits `_designated_closer(listing)`; `mayPresignAgreementPhoto` is unit-tested.
5. **`code_mismatch` now means two things.** In the shared copy map it is the showing's SMS code; in
   `close_broker_deal_v2` it is the agreement serial. `rpc()` takes an optional per-call `overrides` map and
   `closeDeal` passes deal-specific copy, rather than rewording the shared one (a code is API, copy is not).
   `wrong_owner` is overridden the same way. Eight keys were added to the map (65 → 73 in `error-contract`):
   `not_executor`, `already_started`, `offer_not_accepted`, `not_agreement_capturer`, `agreement_frozen_field`,
   `agreement_not_ready`, `deal_exists`, `ambiguous_accepted_offers`. **Not added:** `code_not_bound` and
   `offer_not_ghost` (raised by nothing, 2.8 deviation 1, and an unproducible key fails the contract test) and
   `executor_frozen` / `executor_not_eligible` (raised only by portal reassignment).
6. **The "bound agreement's photo thumbnail" is not built.** The close-deal screen shows the capturer's name and
   whether the agreement is signed and photographed, then asks for the serial. A thumbnail needs a presigned **GET**
   for a private-bucket agreement photo, authorized to the capturer and the closer; no such route exists
   (`/documents/presign` only signs PUTs). Small, but a new authorization surface, so it is left for a decision.
7. **"Interested" no longer implies "close the deal".** The old screen offered Close Deal from any interested
   showing via its lead. Agreement and deal now start from an **accepted** offer, so after an interested outcome the
   app re-reads the showing and offers Fill Agreement only when `accepted_offer_id` is set; otherwise it says the
   next step is the tenant's accepted offer. Close Deal appears for a Premium Broker only.
8. **Offline drafts from older builds are not rewritten into offers.** The device cannot resolve a lead to an offer.
   `normalizeStoredDraft` renames `leadId` / `listingId` to `legacyLeadId` / `legacyListingId` so nothing new is
   written with them; such a draft is sent in its legacy shape (`lead_id` + `listing_id`) and the server maps it
   through `legacy_record_map` during the window. A new draft sends `offer_id` only; the draft payload builder
   refuses a draft with neither.
9. **Executor gating needed no UX change, but the audience is narrower than the plan implies.** `not_executor`
   has copy and the screens already only list showings the server returns. The advisors and admins who can be
   executors mostly use the portal; `list_broker_slots` and the calendar writes are `_require_broker` (partner-app
   brokers). `accepted_offer_id` is returned to any executor so a SubCity Admin who captured an agreement
   from the app is not stranded without an offer id (`owner_list_offers` only serves the property side).
10. **`listings.active_leads` still counts the `leads` table.** `list_broker_listings` / `get_broker_listing`
    return it and the listing card shows "N active leads". Dropping `leads` in 5.3 breaks both functions. Not folded
    in: a listing-level SQL rewrite outside the offer / showing / deal scope. **Add to the 5.3 checklist**, and decide
    what the card should count (open offers? upcoming showings?). `deal_document` presign still takes `lead_id`
    but the app never calls that purpose, so it was left.
11. **The legacy offer `status` is not read anywhere.** `state` + `close_reason` + `ghost` only. Ghost is a
    flag on an open state, so a quiet `submitted` offer keeps the broker's turn (the old screen derived the turn
    from `last_actor_role`). A backup offer is `accepted` + `backup_queued_at` and is never deal-ready.
12. **Onboarding copy said "leads"** ("Receive property leads", badge "New Lead"); the English strings now say
    offers. The Amharic strings already said "request". Internal keys and the `AnimatedLeadScene` file name keep
    their names.

### Open items

- Both manual passes (accepted offer → showing → OTP → interested → agreement with the code bound at the photo
  step → close deal v2 re-entering the serial → deal pending verification; and the advisor-captures /
  broker-closes pass), then `partner-ci.yml`.
- Apply `20261007100000_workflow_partner_offer_keyed` to production with the Stage 2 migrations it depends on.
  Applied to the replica only (`psql --single-transaction`, then `prisma migrate resolve --applied`).
- Decide item 6 (agreement photo thumbnail) and item 10 (`active_leads`).

---

## Phase 4.3: Compatibility window and forced update

### Objective
Bound the period in which old builds call `create_contact_attempt` / `close_broker_deal(p_lead_id)` and read legacy `status` strings.

### Tasks
1. Ship both apps' Stage 4 builds to the stores.
2. Once they are approved and live, raise `min_version` for `marketplace` and `partner` in the config behind `GET /v1/config/min-version` (`apps/api`, `phase8-routes.test.ts`). The existing `update-required.tsx` gates in both apps block older builds.
3. Watch `apps/api` logs for calls to `create_contact_attempt` and `close_broker_deal`. Once there are zero calls for 7 consecutive days after the floor is raised, Stage 5.3 may drop them along with the legacy `status`/`actor_role` output fields.

### Removal (executed in Stage 5.3, gated here)
- `create_contact_attempt` and `close_broker_deal(uuid, jsonb)` (SQL + `http-map.ts` entries);
- legacy `status`/`actor_role` fields in `get_my_offers`, `get_offer_thread` and `owner_list_offers` output.

### Acceptance criteria
- The floor is raised.
- 7 days of zero legacy calls are recorded in `runbook.md`.

### Status (4.3): tooling ready 2026-10-07; window not open

Done in code: both apps bumped to `1.1.0` (they were `1.0.0`, which a floor cannot separate from an old
build); `apps/api` logs `legacy_rpc_call` for the four old-build RPCs (`rpc/legacy.ts`, pinned to
`registry.test.ts`); the env vars are in both `.env.example` files; the per-app floor override is tested.
**Not done, and cannot be done from the repo:** shipping to the stores (task 1), raising
`MOBILE_MIN_VERSION_*` (task 2; the default stays `1.0.0` on purpose, so a deploy of this code blocks nobody),
and the 7 silent days (task 3). The procedure and the evidence table are in `runbook.md` Phase 4.3.
Acceptance criteria stay open until that table is filled in.

Item 1 of 4.1 (`gated` vs `is_high_value`) is still undecided and the plan says to settle it **before the
floor is raised**.

