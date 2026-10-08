> **SUPERSEDED (2026-10-08).** This document describes the system *before* the brokerage workflow rewrite (leads, contact attempts, call-center roles, per-listing ownership). It is kept as history and is no longer accurate.
> The current model is in [`docs/architecture/workflow.md`](architecture/workflow.md); how the rewrite was carried out is in `docs/new/implementation_plan/`.

# Managed Offer P0-A — offer accept concurrency handoff

**Date:** 2026-08-08 · **Branch:** `portal-audit-fixes`

P0-A from [`managed-offer-todo.md`](./managed-offer-todo.md): close the double-accept /
duplicate-offer races in the offer RPCs and lock a single-unit listing on accept. Shipped
as its own session/commit per the to-do's "ship each P0 path independently" rule. P0-B
(broker responder resolution) and P0-C (`getListingOffers` PII scoping) are **not** in this
change.

---

## Pre-implementation audit (ran against prod `axsprpztosatvolqnyvm` before writing SQL)

Both checks the to-do required came back clean, so no data cleanup was needed before the
new indexes:

- **Single-unit listings with >1 accepted offer:** none. (Whole DB has 1 offer, status
  `awaiting_owner`.)
- **Duplicate active negotiations (tenant × listing):** none.
- **"Unavailable" status decision:** `ListingStatus` had no `reserved`/`under_offer` value;
  the two existing candidates (`unavailable`, `temporarily_closed`) are both semantically
  loaded (call-center availability flow in `packages/api/src/availability.ts:58-64`; and
  partner-app treats `temporarily_closed` as an owner-toggleable state that a broker could
  flip back to `active`). Decision (with owner sign-off): **add a dedicated `reserved`
  value** rather than overload an existing one.

## What changed

### DB — `marketplace-app/db/2026-08-08-offer-accept-locking.sql` (RPC logic lives here)
1. **`ALTER TYPE "ListingStatus" ADD VALUE 'reserved'`** — run outside the file's main
   transaction (Postgres forbids using a new enum value in the tx that adds it).
2. **`offers.is_single_unit`** denormalized column (backfilled), so the accepted-offer
   partial index is expressible (a filtered index on `offers` can't join to `listings`).
   Snapshotted at submit, refreshed on accept.
3. **Two partial unique indexes** — `offers_one_accepted_per_single_unit_idx`
   (≤1 accepted per single-unit listing) and `offers_one_active_per_tenant_listing_idx`
   (≤1 active negotiation per tenant × listing).
4. **`respond_offer`** — `SELECT … FOR UPDATE` on the offer **and** its listing (so
   concurrent accepts on the same single-unit listing serialize on the listing row);
   explicit "already has an accepted offer" refusal; accept `UPDATE` guarded with
   `status IN ('awaiting_owner','awaiting_tenant')` + `IF NOT FOUND`; single-unit accept
   flips the listing to `reserved` before the auto-decline cascade.
5. **`submit_offer`** — snapshots `is_single_unit`; maps a duplicate-index
   `unique_violation` to the friendly `offer_exists` error. (It already rejected offers on
   non-`active` listings, so `reserved` listings are closed to new offers for free.)

### Prisma (schema half only — RPCs stay in the mobile SQL, per existing convention)
- `schema.prisma`: `ListingStatus.reserved`; `Offer.is_single_unit`.
- Migration `20260808120000_listing_reserved_status` — the `ADD VALUE` (its own migration,
  since the value can't be used in the same tx it's added).
- Migration `20260808120100_offers_accept_locking` — `is_single_unit` column + the two
  partial unique indexes (raw SQL; Prisma schema syntax can't express partial indexes).

### App UIs (a `reserved` status now reaches owner/broker surfaces)
- **partner-app:** `types/index.ts` union; `lib/labels.ts` label + `warning` tone;
  `listing/[id].tsx` — added `reserved` to the `editable` denylist (a spoken-for listing
  can't be edited, and the manual status toggles already exclude it via their allowlists).
- **marketplace-app:** `types/listing-management.ts` union; `owner.status.reserved` i18n
  (en + am); both `STATUS_STYLE` maps (`owner/index.tsx`, `owner/[id].tsx`) — required, as
  a missing key would crash the badge; grouped `reserved` under the "active" owner filter.
- **portal:** no change needed — every visibility/eligibility gate matches `status ===
  'active'` positively, so a `reserved` listing drops out of search/boost/showings/leads
  automatically; no `ListingStatus` label map exists in `apps/portal`/`ui-web`.

## ⚠️ Dependency: the way OUT of `reserved` is P1

This change only writes the flip **into** `reserved`. The reopen path (`reserved → active`)
is the **P1 fall-through** work. Until P1 ships, a single-unit listing whose accepted offer
falls through stays `reserved` with no automated way back — it needs manual intervention.
**Ship P0-A and P1 close together**, and don't add a manual broker/owner "reactivate"
button for `reserved` (that's P1's job, routed correctly for high-value listings).

## To deploy
- Apply `marketplace-app/db/2026-08-08-offer-accept-locking.sql` to the shared Supabase
  project (idempotent; the `ADD VALUE` autocommits before the main transaction).
- Prisma `migrate deploy` remains blocked on the pre-existing baseline reconciliation noted
  in `marketplace-app/db/README.md` — the two new migrations are written to match the SQL
  already applied by hand.

## Verification
- `marketplace-app` `tsc` exit 0. `partner-app` `tsc` clean except the pre-existing
  `video-validation.test.ts` node-types noise (unrelated).
- Prisma client regenerated (`pnpm db:generate`).
