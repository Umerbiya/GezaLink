# Phase 4 Handoff — Call-Center On-Behalf Path (§11)

Scope: the audited on-behalf **mechanism** that Phase 5's ghost-resolution ladder
(decline-on-behalf / continue-on-behalf) will call into — the separate RPC + role
gate + call-record audit, and the retrofit of Phase 3's reservation-extension onto
that same mechanism. **The ghost ladder itself, tenant-confirmation SMS, and the
§10 variance gate are NOT in this phase** — Phase 5.

One phase, one commit. No offer state or commission logic changed; this adds a
parallel, structurally-separate write path and stamps audit fields.

## Confirmed spec read (before build, per instruction)

1. **§11 covers offer responses only** — accept / decline / counter (scenario index
   #24). It does **not** mention agreement-signing, showings, or **closing**
   on-behalf. The commission-bearing obligation is created at offer accept/counter
   (which §11 governs); the close is downstream and already premium-broker /
   subcity-admin-**attended** with an Agreement Code (§9). **Close-on-behalf and
   agreement-on-behalf were deliberately NOT built.** If ops later needs a
   call-center close, it's a separate, witnessed decision — flag it as new scope.
2. **No call-record / call-outcome entity existed** anywhere in the schema. The
   `call_outcome_id` and "verbal-consent against the call record" fields §11 asks
   for had no home, so this phase **creates** that record — it is not a duplicate.
3. **The `respondToOffer` precedent resolves the "RLS role gate" tension.** The
   call-center agent works in the portal, but the portal already invokes SECURITY
   DEFINER offer RPCs through a **session-bound Supabase client** (staff JWT →
   `auth.uid()` = the agent). So a SECURITY DEFINER RPC gated on the caller's role
   is directly reachable from a portal action, with no service-role bypass and no
   reproducing the offer state machine in TypeScript.

## Which mechanism was reused / built (the Objective-1 question)

**A separate SECURITY DEFINER RPC `respond_offer_on_behalf`, invoked by a thin
session-bound portal action `respondToOfferOnBehalf`.** Structurally distinct from
the self-serve path on **both** halves — no `actor_type` branch was added to
`respond_offer` or to `respondToOffer`, exactly as §11 demands.

- **Role gate:** new `_require_call_center_agent()` SQL helper (mirrors Phase 2's
  `_require_scheduler()`): accepts `call_center_agent` **or** `super_admin`, blocks
  `assignment_status='revoked'`. This reuses the **exact authorization the existing
  portal advisor path uses** (`resolveAdvisorOffer` in `offers.ts` — call-center
  agent scoped to their assigned offer, super_admin on any advised offer). Scoping
  is enforced inside the RPC: a `call_center_agent` may act only on offers where
  `assigned_advisor_id = auth.uid()`; below-threshold owner-direct offers (no
  advisor) raise `offer_not_managed`.
- **State machine:** `respond_offer_on_behalf` reproduces the current two-tier
  `respond_offer` (turn validation, counter cap = 10, Tier-1 `under_offer`
  transition on single-unit accept, recipient notification) but re-keyed on
  `p_on_behalf_of` (the represented party) instead of `auth.uid()`. The
  `offer_events` row records `actor_id =` the **represented party** (so the thread
  reads naturally) with `actor_type='call_center'`, `on_behalf_agent_id = auth.uid()`,
  `call_record_id =` the new call record.

## Audit fields (Objective 2)

- **`offer_events`** gained `actor_type OfferActorType @default(self)`,
  `on_behalf_agent_id`, `call_record_id` — every self-serve / pre-Phase-4 row keeps
  `actor_type='self'` and both FKs null (zero behavior change), so no thread row is
  ever ambiguous.
- **`call_center_on_behalf_actions`** (new) is the "call record": `agent_id`,
  `offer_id?` / `listing_id?` (exactly one set), `action_type`
  (`offer_accept|offer_decline|offer_counter|reservation_extend`), `on_behalf_of`
  (`tenant|owner|reserving_tenant`), `counter_amount?`, `call_outcome`
  (`reached_declined|reached_continuing|reached_extension|unreachable_documented`),
  **`verbal_consent_note` (required, NOT NULL)**, `call_reference?`. RLS on, no
  policies (portal-pooler / definer bypass only), matching `offer_advisor_actions`.
  This maps the four §11 fields exactly: `actor_type`→OfferEvent.actor_type,
  `agent_id`→agent_id, `call_outcome_id`→`call_record_id` (this row's id),
  verbal-consent→`verbal_consent_note`.

## Objective 3 — reservation-extension retrofit

Phase 3's `extendReservation` gated on a role list and wrote a bare `audit_logs`
row — a second, weaker on-behalf mechanism. It now:
- requires a `verbalConsent` note (rejects empty),
- writes a `call_center_on_behalf_actions` row (`action_type='reservation_extend'`,
  `on_behalf_of='reserving_tenant'`, `call_outcome='reached_extension'`) as the
  authoritative on-behalf record,
- **keeps** the `audit_logs` admin-stream row but now references the call record's
  id in `new_value.call_record_id`.

One mechanism, not two. Signature changed:
`extendReservation(listingId, verbalConsent, callReference?)`. **Any existing caller
must pass `verbalConsent`** — there is no portal UI wired to it today (extension was
infra-only in Phase 3), so no live call site breaks, but Phase 5's UI must supply it.
Role set is unchanged (call_center_agent + subcity/city/super — call-center is
included, admins are strictly higher authority).

## What was NOT built (deliberate — for Phase 5)

- **No UI.** The call-center-queue accept/decline/counter buttons and the
  ghost-resolution wiring are Phase 5 (this phase is "RPC + audit infrastructure…
  not the ghost ladder"). `respondToOfferOnBehalf` + `extendReservation` are the
  entry points Phase 5 calls.
- Close-on-behalf, agreement-on-behalf (out of §11 scope, see read #1).
- Tenant-confirmation SMS, variance gate (Phase 5 / §10).
- **No mobile-app surface.** Call-center agents are portal users today; the RPC
  lives in the shared DB and is reachable by any agent-session client, so a future
  mobile call-center tool needs no schema change.

## Discoveries affecting Phase 5

- **On-behalf scoping is advisor-bound.** `respond_offer_on_behalf` requires the
  offer to have an `assigned_advisor_id` and the agent to be it (or super_admin).
  Ghost resolution only reaches **managed (high-value)** offers this way. If Phase 5
  needs the call center to resolve ghosts on **below-threshold** offers (which have
  no advisor), the scoping must be widened — flagged here so it's a decision, not a
  surprise. The natural fix is to assign an advisor at ghost-time, or relax the
  gate to any active agent for un-advised offers.
- **`unreachable_documented` outcome exists** for ghost outcome-2 (party can't be
  reached but the decline is recorded against documented evidence). Phase 5 decides
  when that's permissible vs. requiring `reached_*`.
- **Two SQL copies of the offer state machine now exist** (`respond_offer` and
  `respond_offer_on_behalf`). If Phase 5/6 changes `respond_offer` again (e.g. the
  §5a auto-decline decision in §12), **both must move together** — the on-behalf
  copy is annotated to say so.
- **Migration backlog is now 6 Prisma migrations** (Phase 1 ×2, Phase 2 ×1,
  Objective 0 ×1, Phase 3 ×1, Phase 4 ×1) plus the mobile `db/*.sql` files. Apply
  order for Phase 4: the Prisma migration `20260816120000_call_center_on_behalf`
  must land **before** the mobile `2026-08-16-call-center-on-behalf.sql` (the RPC
  references `offer_events.actor_type` and the new table). You handle deploys out of
  band.

## Doc fix folded in
The Phase 3 `2026-08-16-two-tier-reserve.sql` line was **missing** from
`marketplace-app/db/README.md`'s index (a Phase 3 omission); backfilled alongside
the Phase 4 entry so the index is complete.

## Verification
- `pnpm db:generate` clean; `@Gezalink/api` + `@Gezalink/portal` `tsc --noEmit`
  pass (only the pre-existing, unrelated `cache-revalidation.ts` error remains).
- Migrations + mobile SQL written, **not applied** to any DB in this environment.
