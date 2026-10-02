# Stage 4: Mobile (marketplace-app, partner-app)

**Status:** NOT STARTED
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

partner-app has no CI workflow today. Add `.github/workflows/partner-ci.yml`, mirroring `mobile-ci.yml` and path-filtered to `partner-app/**`. A rewrite of this size should not ship untested.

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
