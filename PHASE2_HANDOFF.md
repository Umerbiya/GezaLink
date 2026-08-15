# Phase 2 Handoff — Agreement Code System (§9)

Scope implemented: the Agreement Code control backbone (Objective 1), the signed-paper
Agreement lifecycle (Objective 2), and offline draft capture + anti-leakage boundary
logging (Objective 3). §6 (two-tier reserve), §10 (variance gate/tenant-confirmation SMS),
and §11 (call-center on-behalf) were not touched.

One phase, one commit. Ledger entries and PayoutRequest rows remain append-only and are
still created only at `verifyDeal` (Phase 1) — this phase only changes what it takes to
*reach* `verifyDeal`'s success path.

---

## Backfill worklist count (requested first, per instructions)

**Could not be queried meaningfully — Phase 1's migrations are not yet applied to the
connected dev/staging database.** Querying `deal_offer_backfill_required` failed with
`invalid input value for enum "AuditAction"` — the enum value doesn't exist on this DB,
and `listing_transactions.offer_id`/`accepted_offer_amount` aren't columns there either.
Cross-checking `_prisma_migrations` for `2026081%` returned zero rows.

This database has 1 total `listing_transactions` row (already `verified`), 0 currently
`accepted` offers — small dev scale, not representative of production. **Before Phase 3
(or anyone) relies on the backfill worklist count, someone needs to run
`prisma migrate deploy` against the target environment first**, then re-run:
```sql
SELECT entity_id FROM audit_logs WHERE action = 'deal_offer_backfill_required';
```
Phase 2 adds two more pending migrations on top of this same gap (see below) — the
undeployed-migration backlog is now three phases deep. Flagging this as the single most
operationally urgent item independent of anything code-level in this phase.

---

## What changed

### 1. Agreement Code entity (Objective 1)

New models `AgreementCodeBatch` / `AgreementCode` (migration
`20260815130000_agreement_code_system`), lifecycle `issued → allocated_to_actor →
consumed_on_deal | voided`:

- **Issuance**: `packages/api/src/agreement-codes.ts` `issueCodeBatch` — city-scoped,
  serial format `<PREFIX>-<YEAR>-<seq>`, city_admin/super_admin only.
- **Allocation**: `allocateCode` — restricted to a resolvable `subcity_admin` or
  **premium-tier** `local_broker` (checked against `LocalBrokerProfile.tier`, not just
  role). A standard/verified-tier broker can be handed a code by mistake in the UI's
  search picker only if they were somehow eligible — they aren't, the eligibility check
  is server-side in `allocateCode`, not just a client-side filter.
- **Void**: `voidCode` — blocked once `consumed_on_deal` (immutable evidence), tracked
  distinctly (`voided_at`, `voided_by_id`, `void_reason`) from consumption.
- **Consumption**: `packages/api/src/agreements.ts` `validateAndConsumeAgreementCode` —
  the single shared validation used by **both** close paths (portal `closeListingDeal`
  and mobile `close_broker_deal`), returning one of `unknown_code | code_voided |
  code_already_consumed | wrong_owner | no_agreement_for_actor | agreement_incomplete`.
  Runs inside the same `$transaction` as the `ListingTransaction` insert — code
  consumption and the transaction's existence commit or roll back together.
- **Inventory report**: `/admin/agreement-codes` (city_admin/super_admin) — batch-level
  issued/allocated/consumed/voided counts, so "issued 50, closed 31, 19 voided, 0
  unaccounted" is a direct read, not a manual audit.

### 2. Agreement lifecycle (Objective 2)

New models `Agreement` / `AgreementEvent` (append-only, mirrors `OfferEvent`), lifecycle
`draft → filled → tenant_signed → owner_signed → photo_uploaded → verified`:

- Anchored to `listing_id` (always known) + optional `showing_request_id` (the rep is
  physically there) + optional `lead_id` — mirrors Phase 1's optional-relation treatment
  of Offer/Lead.
- `filled_by_id`: a `subcity_admin` or **any-tier** `local_broker` may start/fill a
  draft — only a premium broker can ever be *allocated* a code, so only premium closes
  actually reach `verified`; the tier gate lives at allocation, not at fill time.
- `packages/api/src/agreements.ts`: `saveAgreementDraft` (idempotent upsert on
  `client_draft_id`), `markTenantSigned`, `markOwnerSigned`, `uploadAgreementPhoto`
  (new `LegalDocumentType.signed_agreement_photo`, reusing the existing generic
  `legal_documents` table rather than a parallel storage model).
- Mobile mirror: `partner-app/db/2026-08-15-agreement-code-system.sql` — SECURITY
  DEFINER RPCs (`save_agreement_draft`, `mark_agreement_tenant_signed`,
  `mark_agreement_owner_signed`, `register_agreement_photo`), gated by the existing
  `_require_scheduler()` helper (subcity_admin OR local_broker) rather than a new
  parallel actor-check function.

### 3. DealVerificationStatus ↔ Agreement.verified — merged, not parallel

**Decision (per your explicit ask to resolve this, not leave it ambiguous):**
`DealVerificationStatus` is **not retired**. `finance.ts` `verifyDeal` — already the
single site Phase 1 isolated commission materialization into — now has one added
precondition: the linked `Agreement` must be at `photo_uploaded`. On success, it flips
**both** `Agreement.status → verified` and `ListingTransaction.verification_status →
verified` **atomically in the same transaction**, before materializing commission.
City Finance's one "Verify" action now reviews the paper evidence *and* the payment
details together — not two clicks, not two independently-reachable states.

Why merge rather than split into two gates: three other files (`ledger.ts`, `reports.ts`,
`dashboard.ts`) read `verification_status` to mean "commission is real" for concerns
unrelated to the paper (SLA aging, a broker's own ledger view, city-wide reporting).
Splitting would force a synchronized rewrite of all of them for no behavioral gain, and
your instructions explicitly ruled out leaving two independently-reachable gates live.

**Consequence for Phase 5** (variance gate): slot the `>10%` check into this same
`verifyDeal` precondition chain, after the Agreement-evidence check, before
materialization — one choke point, not two, exactly as this phase established.

### 4. Offline capture + anti-leakage boundary (Objective 3)

- `partner-app/src/lib/agreement-draft-store.ts` — new, greenfield local-first draft
  store (no prior offline pattern existed in this app; `startShowing`'s GPS capture is
  best-effort but still online-only). Drafts write to `AsyncStorage` first, keyed by a
  client-generated `client_draft_id`; sync is idempotent (unique DB constraint), so a
  retried sync never duplicates.
- `device_filled_at` / `fill_lat` / `fill_lng` captured once, at the `filled` step,
  distinct from server `created_at`/`updated_at` (which reflect sync time).
- `AgreementEventType.contact_exchanged` — a discrete, timestamped event written
  alongside `filled` (both server RPC and portal action), giving a provable answer to
  "when did anti-leakage protection end for this deal," not an inference from
  `updated_at`.
- **Scoping decision** (not re-confirmed with you — a natural extension of the
  "signature/photo steps require connectivity" pattern already implicit in how the rest
  of the app treats state transitions, e.g. `startShowing`): only the **fill/draft
  step** gets the full offline-first treatment. `tenant_signed`/`owner_signed`/photo
  upload require a synced `serverId` and are online-only. If low-signal areas turn out
  to need offline signature capture too (not just the initial data entry), that's a
  follow-up, not something this phase silently assumed away — flagging it explicitly.

---

## Migrations (not applied — see backfill section above)

- `20260815130000_agreement_code_system` — 4 new enums, 4 new tables, FKs, indexes, RLS
  (enabled, no policies — written exclusively via server actions / SECURITY DEFINER
  RPCs, matching the existing `offers`/`offer_events` convention). Also adds
  `LegalDocumentType.signed_agreement_photo`.
- Mobile: `partner-app/db/2026-08-15-agreement-code-system.sql` — storage RLS policy for
  `media/agreements/{uid}/...`, the four new RPCs, and a `close_broker_deal` rewrite that
  **also preserves** the Phase 1 offer-linking logic (`offer_id`/`accepted_offer_amount`)
  that a naive `create or replace` would have silently dropped — caught and fixed during
  implementation, worth flagging since it's the kind of regression that's easy to miss
  when a function gets rewritten twice across phases.

---

## Discoveries affecting later phases

- **Phase 3 (two-tier reserve, §6)**: the acceptance-flow change you're about to make
  should also decide when an `Agreement` gets created relative to offer acceptance —
  right now nothing wires `Offer.status = 'accepted'` to auto-creating an `Agreement`
  draft; the rep starts one manually from the Showing screen. If §6's `under_offer`
  soft-reserve is meant to auto-provision the paper-agreement flow, that hook doesn't
  exist yet.
- **Phase 5 (variance gate, §10)**: `Agreement.agreed_amount` (the paper-agreed figure)
  is now a third money figure alongside `Offer.current_amount`/`accepted_offer_amount`
  (Phase 1) and `closing_price`. No reconciliation between the three exists yet — worth
  deciding in Phase 5 whether `agreed_amount` should also feed the variance calculation
  or stay a separate audit trail.
- **Migration backlog**: three phases of migrations (Phase 1's two + this phase's one,
  plus the mobile SQL files) are sitting undeployed on at least this environment. Confirm
  deployment status before Phase 3 assumes any of this is live.
