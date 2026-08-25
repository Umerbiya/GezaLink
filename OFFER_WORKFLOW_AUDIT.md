# GezaLink Offer / Showing / Closing Workflow — Implementation Gap Report

**Audit-only.** Scope: `apps/portal/src/app/[locale]/admin/`, `marketplace-app/`, `partner-app/`, plus the shared `packages/api` + `packages/database` that back the portal. Compared against `pr-new.md` §1–§13.

**Headline:** The offer *negotiation* engine (submit/counter/accept/decline, single-unit locking, advisor queue, anti-leakage contact reveal, fall-through) is real and reasonably solid. But roughly the entire **back half of the finalized spec is absent**: the two-tier reserve (§6), the agreement-code control backbone (§9), premium-broker commission integrity (§10), the structurally-separate call-center on-behalf path (§11), the ghost/SLA ladder (§4), and the closing-vs-offer amount split (§8). What *is* built around reserve/close (`ListingStatus.reserved`, commission-at-close) implements the **old single-tier design the spec explicitly says to replace**.

---

## §1 — Core Entities

**CORRECTLY IMPLEMENTED**
- **Listing** with `is_high_value` (`schema.prisma:917`) and a lifecycle status enum (`schema.prisma:46`). Set at publish; a super-admin bulk `reclassifyAllListings` override exists (`listings.ts:1486`), so "frozen at publication" is *mostly* honored.
- **Offer** as commercial record + append-only `OfferEvent` thread (`schema.prisma:1319`, `:1377`) — amount, occupants, move-in, negotiation history. Solid.
- **Contact Attempt** (`schema.prisma:1277`, `ContactAttemptStatus` `:265`) — raw "Call GezaLink" tap, auto-expires in 2h.
- **Lead** (`schema.prisma:1201`, `LeadStatus` `:189`) owns showing scheduling.

**INCORRECTLY IMPLEMENTED**
- **Governing rule violated:** "every closed deal must terminate with **both** a Lead and an Offer." Both close paths make the Lead *optional* and the Offer entirely absent: portal `closeListingDeal` writes `lead_id` only `...(input.leadId ? … )` (`transactions.ts:285`); mobile `close_broker_deal` takes a `p_lead_id` but never requires or reads any Offer (`close-broker-deal-full-split.sql:19,55`). Nothing links a `ListingTransaction` to an `Offer`. A deal can close with neither.

**MISSING**
- **Agreement Code** entity (pre-issued serial, allocation inventory). No table, enum, or column anywhere (grep for `agreement_code|allocated_to|consumed_on_deal|voided` → nothing).
- **Agreement** entity (the paper lease progressing `draft→…→verified`). Only a generated **legal document** exists (`AgreementDocument.tsx`, `legal_documents` table) — a PDF artifact, not the stateful signed-agreement lifecycle §9 requires.
- **Lister Verification Task** as a distinct entity/queue. The closest thing is `OfferAdvisorAction.owner_outreach_logged` (offer-scoped) and the lead `availability_confirmed` status — neither is a separate lister-chasing queue with its own SLA/outcome codes.

---

## §2 — Anti-Leakage Split

**CORRECTLY IMPLEMENTED**
- The high-value vs below-threshold split at acceptance is real and correct in `get_offer_contact` (`2026-08-01-offers.sql` §9 / `2026-08-02-offer-advisor.sql:288`): high-value → `{mode:'call_center', advisor_name}` (numbers withheld); below-threshold → `{mode:'direct', name, phone}`. Guarded on `status='accepted'`.
- `is_high_value` frozen at publish drives the split (`schema.prisma:917`).

**MISSING**
- The split's *downstream* consequences (§5–§10 "in full" for high-value) are the parts that don't exist — see §6/§7/§9/§10 below. So §2's routing decision is honored at the contact-reveal moment but the managed pipeline it's supposed to gate into is largely unbuilt.
- "Paper agreement / code system required for high-value" — not implemented (see §9).

---

## §3 — Entry Paths

**CORRECTLY IMPLEMENTED**
- **Path A** Contact Attempt → connected → qualify → Lead: `ContactAttempt` model, `matchContactAttemptByPhone` (`contact-attempts.ts:235`), `qualifyLead` (`:364`), `convertContactAttemptToLead` (`:416`). Availability check to lister exists as `LeadStatus.availability_confirmed` (`schema.prisma`).
- **Path B** offer submit → SLA-ish loop → accept/decline (`submit_offer`/`respond_offer`).
- **Ghost-dials-≠-leads** partially: advisor outreach on offers is logged in `offer_advisor_actions` (staff-only), kept out of the negotiation thread — the *intent* of §3's separation is present for offers.

**INCORRECTLY IMPLEMENTED**
- **Path A "must produce an Offer before it can close"** — not enforced. A Path-A Lead closes via `close_broker_deal(p_lead_id,…)` with no offer requirement (`close-broker-deal-full-split.sql`). No post-showing offer-creation prompt (SMS/push) and no agent-side offer-creation-on-behalf exist (scenario 21 unimplemented).

**MISSING**
- **Path B acceptance auto-creating a Lead** (`source=offer`, high priority, skip qualification). `respond_offer`'s accept branch flips the listing to `reserved` and auto-declines rivals but **never creates a Lead** (`2026-08-08-offer-broker-responder.sql:97-140`). The Offer→Lead bridge does not exist. This is the single biggest structural break in the "unified pipeline."
- **Dedup Rule** (both directions). `convertContactAttemptToLead` does no lookup for an existing live Offer on the tenant/listing pair — it just `tx.lead.create(...)` (`contact-attempts.ts:455`). No "attach offer to existing Lead" logic. The only dedup that exists is the `offers_one_active_per_tenant_listing_idx` partial index (offer↔offer only).
- **Lister Verification Task** queue (scenario 23) — no separate queue/SLA/outcome codes.

---

## §4 — Offer Send & SLA Escalation Ladder

**CORRECTLY IMPLEMENTED**
- **Per-turn direction** is modeled: `OfferStatus.awaiting_owner|awaiting_tenant` + `last_actor_role`, and a counter flips direction and resets `updated_at` (`respond_offer` counter branch). Functionally equivalent to `awaiting_party` + clock reset.
- **Minimum-threshold spam guard:** `offer_too_low` at `< 50% × price` and a `> 5× price` fat-finger guard (`submit_offer`, `2026-08-08-offer-accept-locking.sql:87-88`).
- **Advisor work-queue with SLA buckets** for high-value offers: `getAdvisorOfferQueue` with breached/overdue/fresh/buyer_turn (`offers.ts:150-233`, 8h overdue / 24h breached).

**INCORRECTLY IMPLEMENTED**
- **The ladder timings are wrong.** Spec: 0h push → 12h SMS → 48h `ghost`. Actual `offer-expiry` cron uses **3-day reminder / 7-day hard expiry** (`cron/offer-expiry.ts:37-38`), in-app only, **no SMS leg at all**. The advisor queue uses yet a *third* set of thresholds (8h/24h, `offers.ts:150-151`). Three inconsistent clocks, none matching §4.

**MISSING**
- **`ghost` state.** `OfferStatus` has no `ghost` (`schema.prisma:387`). Offers go straight to terminal `expired`. Therefore the entire **Ghost Resolution** table (outcomes 1a organic / 1b matched-leakage-flag / 2 decline-on-behalf / 3 continue-on-behalf) is unimplemented (scenarios 1, 15, 16, 24).
- **Tenant-facing "we're following up with [lister]" message** at the 48h mark — no such notification; the only messages are `offer_reminder` (to the waiting party) and `offer_expired`.
- **`closed_off_platform_organic` per-lister soft signal** and **stale-inventory penalty** — no tracking field or report.
- **Terminal ghost exit: max 3 call attempts over 5 days → auto-expire + re-verify listing** — none of this cadence exists; expiry is a blind 7-day idle sweep with no attempt counter and no listing re-verification flag.

**SHOULD BE REMOVED / RECONCILED**
- The 3d/7d `offer-expiry` cron and the 8h/24h advisor buckets both need to be reconciled to the single §4 ladder — right now they are competing, spec-noncompliant timers.

---

## §5 — The Three Offer Responses

**CORRECTLY IMPLEMENTED**
- **5a Accept, below-threshold:** direct phone reveal, exits managed flow (`get_offer_contact` direct branch).
- **5b Decline:** counterpart gets `offer_decline` notification (`respond_offer`). Marketplace/partner offer screens show "Send new offer" recovery (`marketplace-app/src/app/offers/[id].tsx`, `partner-app/src/app/offer/[id].tsx`).
- **5c Counter:** new pending turn, direction flip, clock reset, unlimited rounds (a separate `2026-08-08-offer-counter-cap.sql` adds a per-thread cap — a mild divergence from "unlimited," worth noting).
- **5a Single-unit auto-decline of other pending offers:** implemented — loops all other `awaiting_*` offers → `auto_declined` + notify (`2026-08-08-offer-broker-responder.sql:123-140`).
- **5a Multi-unit: others left pending** — the auto-decline loop is gated on `if v_single` (`:118`), so multi-unit leaves rivals intact. Correct.

**INCORRECTLY IMPLEMENTED**
- **5a High-value accept → `under_offer` (soft).** Actual code flips single-unit listings to **`reserved` (hard)** on accept and blocks new offers (`:118-121`). This is the old single-tier design §6 says to replace — see §6/§12. It also does *not* enter any `under_offer`/"Showings in progress" state.

**MISSING**
- **5a High-value accept → auto-create Lead + begin showing scheduling.** No Lead created on accept (see §3). Showing scheduling is not triggered by acceptance at all.

---

## §6 — Two-Tier Reserve

**SHOULD BE REMOVED / REPLACED** *(this is the crux)*
- `ListingStatus.reserved` as it exists today **is** the "original single reserved tag" the spec says to replace. It's set at **offer acceptance** for single-unit listings (`2026-08-08-offer-broker-responder.sql:118-121`; schema comment `schema.prisma:57`), hard-locks the listing out of new offers, and the only way back is `report_fall_through` (`2026-08-08-offer-fall-through.sql`). That is Tier-1 timing with Tier-2 hardness — exactly the conflated model §6 dismantles.

**MISSING**
- **Tier 1 `under_offer` (soft):** no such status. No "Showings in progress" badge, no keep-listing-discoverable-after-acceptance, no parallel multi-tenant showings. (Scenario 8 unimplemented.)
- **Tier 2 `reserved` triggered by code-consumption + tenant-signature:** no agreement code, no signature state, so the real Tier-2 trigger cannot fire. Current `reserved` fires on verbal-ish *offer acceptance* — precisely the unreliable lock point §6/§9 warn against.
- **72h TTL to `verified`, one call-center extension** — none.
- **Backup-offer queue** (read-only, SLA suspended, "queued as backup" tenant view, consolidated re-notification on break) — none. (Scenarios 9, 10 unimplemented.)
- **Tie-break** for two tenant-signatures same day → first wins, second → supervisor conflict (scenario 11) — none.
- **Fall-through** as one lumped outcome **is** implemented (`OfferStatus.fell_through`, `report_fall_through`), and "owner reneging handled with same rigor as tenant withdrawal" holds (either party may report, `:79-82`). ✔ for the fall-through mechanic itself.
- **Reopen-clean (single-unit):** implemented correctly — reserved→active, previously `auto_declined` tenants **not** revived/notified (`2026-08-08-offer-fall-through.sql:97-105`). ✔ (scenario 14). *(Note: this correct behavior is built on the wrong `reserved` semantics.)*

---

## §7 — Showing Process

**CORRECTLY IMPLEMENTED**
- **Scheduling by call center** across entry paths: `ShowingRequest` (`schema.prisma:1467`), calendar-slot booking, assignment cascade Premium Broker → SubCity Admin → City Admin (`assignment.ts:77-92`, `scheduling.ts`). ✔
- **Monitoring roles exist:** premium broker vs subcity admin conduct showings; premium is the privilege tier in the cascade (`assignment.ts:79`). Revocability infra exists via `AssignmentStatus` blocked/revoked.
- **Showing execution:** Start-Showing GPS capture + soft geofence `is_suspicious_location` (`schema.prisma:1520-1533`), OTP verification handshake `verification_code`/`code_verified_at` (`:1497-1505`), `bypassed` status → dispute.

**INCORRECTLY IMPLEMENTED**
- **Pipeline stages don't match.** Spec wants `accepted_pending_showing` (4-business-hour SLA) → `showing_scheduled` (offer timers suspended) → `showing_completed` (24h decision). Actual `ShowingStatus` is `requested/dispatched/scheduled/confirmed/in_progress/completed/cancelled/bypassed` (`schema.prisma:93`) — a Lead-driven Stage-6 pipeline, **not** wired to offer acceptance, with none of the three specified SLAs. Offer SLA timers are **not** suspended during a scheduled showing (the `offer-expiry` cron ignores showings entirely).

**MISSING**
- **Renegotiation written back into the same offer thread** post-showing, flagged `post_showing_final` / `post_showing_revision`. Does not exist — `OfferEventType` has no such values (`schema.prisma:409`), and the post-showing number is captured only as `ListingTransaction.closing_price` at close, a disconnected field. Full "offered→countered→accepted→closed" lineage is therefore **not** reconstructable through the showing/close. (Scenarios 12, 2b of §7 unimplemented.)
- **Showing outcomes → offer thread transitions** (revise-down re-enters accept/decline/counter) — no path from a showing outcome back into an offer round.

---

## §8 — Closing Amount vs. Offer Amount

**INCORRECTLY IMPLEMENTED**
- Only **one** number survives to close: `ListingTransaction.closing_price` (`schema.prisma:1690`), which becomes the commission basis. There is **no `accepted_offer_amount`** carried onto the transaction and **no variance computation** between accepted-offer and closing. The Offer's `current_amount` at acceptance is never snapshotted onto the deal. So the two fields are not "distinct, never overwritten" — the offer figure is simply dropped at the close boundary.

**MISSING**
- The variance-as-control-signal (feeds §10) — nonexistent because both inputs aren't co-located on any record.

---

## §9 — Agreement Code System

**MISSING (essentially the whole section)**
- **Code lifecycle** `issued → allocated_to_actor → consumed_on_deal → voided` — no table, enum, allocation inventory, or partner-app validation ("wrong owner / already-consumed / unknown → reject"). Grep across all three apps returns nothing.
- **Agreement lifecycle** `draft → filled → tenant_signed → owner_signed → photo_uploaded → verified` — none. No `filled` party-detail capture, no tenant/owner signature states, no signed-agreement photo upload as evidentiary artifact.
- **Void tracking** ("issued 50, closed 31, 19 unexplained") — no data to support this audit question.
- **Reserved-at-`tenant_signed` trigger** — impossible without the states (see §6).
- **Offline draft-locally-sync-later + device timestamp/GPS at fill time** — the partner-app close form is online-only; only *showing-start* GPS is captured, not agreement-fill GPS.
- **Anti-leakage boundary logging** as a discrete timestamped contact-exchange event — not implemented. `get_offer_contact` reveals numbers for below-threshold but logs no event; high-value paper exchange point doesn't exist.

**SHOULD BE REMOVED / REPLACED**
- `DealVerificationStatus` (`pending_financial_verification → verified → rejected`, `schema.prisma:291`) is a **City-Finance financial** verification, **not** the agreement-photo `verified` §9 defines. It's easy to mistake for the §9 gate; it is not. Commission is computed *before* it (see §10).

---

## §10 — Premium Broker Commission Integrity

**MISSING (whole section)**
- **Tenant confirmation SMS/push** ("Confirm the agreed monthly rent is X ETB") — does not exist; consequently the "one message that both confirms rent and triggers the `reserved` hard-lock" (§6/§9) doesn't exist either.
- **Mandatory-for-premium / optional-for-subcity** distinction — no such branch.
- **Variance band** (`closing_amount` >~10% below `accepted_offer_amount` → supervisor approval before commission) — not implemented; there is no accepted-offer figure to compare against (§8), and commission is computed unconditionally at close.
- **Revocable premium status tracked on variance/mismatch/dispute rates** — `AssignmentStatus` can block/revoke a broker administratively, but no metric-driven premium-integrity tracking exists.

**INCORRECTLY IMPLEMENTED (commission timing)**
- **Commission fires at close, not at `verified`.** Both `close_broker_deal` (`close-broker-deal-full-split.sql:90-153`) and portal `closeListingDeal` (`transactions.ts:315-417`) compute the split and insert **ledger entries + `PayoutRequest(status='pending')` for broker/subcity/city/company at close time**, while `verification_status='pending_financial_verification'`. §9 requires commission become payable **only at agreement `verified`**. There *is* a downstream City-Finance verify gate before invoice/payout release, but the commission obligation is materialized pre-verification, and there is no agreement-`verified` state gating it at all.

**CORRECTLY IMPLEMENTED (adjacent)**
- Premium-only close authorization on the mobile path (`if v_tier <> 'premium' then raise 'not_premium'`, `close-broker-deal-full-split.sql:45`) and versioned-rule freezing on the txn — good, but these are commission *correctness*, not the §10 integrity controls.

---

## §11 — Call-Center-on-Behalf Actions

**MISSING (whole section)**
- **On-behalf accept/decline/counter does not exist.** The advisor can only **nudge**: `recordAdvisorAction` types are `owner_outreach_logged | owner_nudged | note` and the function explicitly "never mutates the offer's status or the negotiation thread" (`offers.ts:438-445`). There is no RPC by which a call-center agent submits a terms-bearing action for a party. Scenario 24 is unimplemented.
- **Audit fields** `actor_type: self|call_center`, `agent_id`, `call_outcome_id`, verbal-consent capture — none. `OfferEvent.actor_role` is `tenant|owner` only (`schema.prisma:438`); there is **no `call_center` actor discriminator anywhere in the offer thread**.

**Structural-separation check (explicitly requested):**
- The spec's hard requirement — "the on-behalf path must be a **separate SECURITY DEFINER RPC** gated by an RLS/role check, not a shared function with an actor-type flag." Current state: `respond_offer` is a **single shared SECURITY DEFINER RPC** (`2026-08-08-offer-broker-responder.sql:29`) authorizing only `auth.uid() ∈ {tenant, coalesce(broker,owner)}`. A call-center agent is **`forbidden`** by it. So today there is *no* on-behalf path at all (not even a non-compliant flagged one) — meaning §11's structural separation is moot because the capability is absent. When built, it must **not** be added as an `actor_type` branch inside `respond_offer`.

**RLS/RPC actor-separation note:** All offer writes are SECURITY DEFINER RPCs scoped to `auth.uid()` with RLS-deny-all tables — clean for self-serve. No call-center-role RLS policy exists because no on-behalf RPC exists.

---

## §12 — Open Decision (direct answer, "what the code does today")

**Decision #1 — single-unit auto-decline vs. `under_offer`:** **The code resolves it in the direction that conflicts with §6.**

Concretely, on a **single-unit** listing, `respond_offer`'s accept branch (`2026-08-08-offer-broker-responder.sql:118-140`):
1. flips the listing to `ListingStatus.reserved`, and
2. `submit_offer` only accepts `status='active'` listings (`2026-08-08-offer-accept-locking.sql:82`), so **new offers arriving after acceptance are hard-blocked**, and
3. all pre-existing `awaiting_*` offers are `auto_declined`.

So single-unit auto-decline applies to **both** pre-existing *and* future offers — the listing is fully closed to new parallel offers/showings the instant one offer is accepted. This is the **old single-tier hard-reserve** behavior and is **incompatible** with §6's `under_offer` parallel-showings design. **Multi-unit** listings take the opposite branch: no reserve, rivals left pending, new offers still accepted (`if v_single` gate). There is no `under_offer` soft state for either.

The other three §12 decisions (48h message copy, supervisor-approval UX, premium auto-revoke threshold) are moot — none of their governing features (§4 ghost, §6 tie-break, §10 variance) are built.

---

## Scenario Index (§13) — per-scenario verdict

| # | Scenario | Status |
|---|---|---|
| 1 | offer→silent→SMS→ghost→resolve | **Partial/Incorrect** — expiry exists (3d/7d, no SMS, no ghost, no resolution) |
| 2 | lister→tenant reverse offer | ✔ symmetric (`respond_offer` role-agnostic) |
| 3 | counter mid-ladder, reset+flip | ✔ |
| 4 | decline + similar-listings recovery | ✔ (notify + "send new offer" UI) |
| 5 | accept below-threshold, phone reveal | ✔ (`get_offer_contact` direct) |
| 6 | accept high-value single-unit, auto-decline | **Incorrect** — hard `reserved` not `under_offer`; blocks new offers (§12) |
| 7 | accept high-value multi-unit, leave pending | ✔ others left; but no `under_offer` state |
| 8 | parallel showings pre-commitment (Tier 1) | **Missing** |
| 9 | paper signing → hard reserve + backup queue | **Missing** (no code/agreement/backup) |
| 10 | reserve breaks → consolidated re-notify | **Missing** (fall-through reopens but no backup queue/consolidated notify) |
| 11 | two signatures same day → tie-break | **Missing** |
| 12 | showing renegotiation down | **Missing** (no post_showing thread write-back) |
| 13 | no-show/decline → fell-through bucket | **Partial** — `fell_through` exists; not fed by showing outcomes |
| 14 | single-unit clean reopen, no revival | ✔ |
| 15 | off-platform organic, no flag | **Missing** (no ghost-resolution) |
| 16 | off-platform matched → leakage flag | **Missing** |
| 17 | subcity-admin monitored close | **Partial** — close+commission exist; no agreement/verify-gate |
| 18 | premium unmonitored close | **Partial** — premium close exists; no §10 integrity controls |
| 19 | owner absent, signs later (trailing state) | **Missing** (no owner_signed state) |
| 20 | code lost/misused/voided | **Missing** (no codes) |
| 21 | Path-A showing with no offer → mandatory offer | **Missing** |
| 22 | same tenant contact + offer → dedup/merge | **Missing** (no offer↔lead dedup) |
| 23 | chasing unresponsive lister → Verification Task | **Missing** (no distinct queue) |
| 24 | agent acts on behalf → audited path | **Missing** (nudge-only; no on-behalf RPC/audit fields) |

---

## Prioritized Top-10 Highest-Risk Gaps

Ranked by commission-integrity / anti-leakage / audit exposure first.

1. **Commission materializes at close, not at agreement-`verified` (§9/§10).** Ledger entries + payout requests are created the instant a broker closes, before any signed-agreement evidence exists. On the *unmonitored premium path* this is the exact under-reporting failure mode §10 exists to stop. `transactions.ts:315-417`, `close-broker-deal-full-split.sql:90-153`.
2. **No Agreement Code control backbone (§9).** Nothing prevents fabricated/under-reported closings; no void tracking, no allocation inventory, no "validate code against allocation" at close. The entire anti-fabrication mechanism is absent.
3. **No call-center on-behalf path + no `actor_type` audit trail (§11).** On-behalf accept/decline/counter can't be done at all, and the offer thread has no `call_center` actor discriminator, `agent_id`, or consent capture — so any future on-behalf action would be unauditable. Must be a *separate* SECURITY DEFINER RPC, not a flag on `respond_offer`.
4. **No tenant-confirmation / variance gate for premium brokers (§10).** No independent check on the self-reported closing number; `>10%` reductions flow to payout without supervisor gating.
5. **`closing_amount` vs `accepted_offer_amount` not co-located (§8).** The accepted-offer figure is dropped at close, so variance detection (the input to #4) is structurally impossible.
6. **Ghost state + resolution (leakage-flag branch 1b) missing (§4).** Off-platform-matched closings can't be flagged for leakage review; organic-close soft signal and stale-inventory penalty untracked.
7. **Two-tier reserve missing; current `reserved` is the deprecated single-tier hard-lock (§6/§12).** Blocks the parallel-showings model on single-unit listings and represents old design to be replaced, not extended.
8. **Offer→Lead bridge missing on acceptance (§3/§5a).** Breaks the "every close has both a Lead and an Offer" invariant and the unified pipeline; Path-A "must produce an offer" also unenforced.
9. **Close requires neither Offer nor (reliably) Lead (§1).** `leadId` optional, offer never referenced — deals can close with no negotiation basis and no audit lineage.
10. **Post-showing renegotiation not written back to the offer thread (§7/§8).** Final/revised amounts live only as a standalone `closing_price`; full offered→countered→accepted→closed lineage is not reconstructable — an audit-trail gap on every high-value deal.

*(Lower-priority, below the cut: SLA ladder timing mismatch/no-SMS (§4), Lister Verification Task queue (§3), showing-stage SLAs + offer-timer suspension (§7), offline agreement draft + fill-time GPS (§9), notification-copy items in §12.)*

---

**Caveat on method:** the mobile SQL files are a hand-applied log (per `marketplace-app/db/README.md`); this audit reviewed the latest `create or replace` definition of each RPC and the mirrored Prisma migrations, but the *live* database could diverge from these files. Every "MISSING" above is also absent from the Prisma schema and portal API layer, so those are high-confidence. The uncommitted working-tree changes on this branch are unrelated (listing "deals"/price-drops).
