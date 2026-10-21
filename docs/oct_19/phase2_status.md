# Phase 2 status (2026-10-20)

All of it is applied to the **self-hosted replica only**; nothing has touched production. Branch `chore/phase-2-partial-progress`, uncommitted since the last commit.

| Task | State |
|---|---|
| P2.1 transition guards | Done in **log mode** for listing, deal, payout, agreement, agreement code. Enforcing needs 7 clean days on production (`infra/scripts/check-transition-violations.sh`), then `UPDATE workflow_guard_mode SET mode='enforce' WHERE entity=...`. Listing edges were read from code; re-run the plan's observed-pairs query on prod `audit_logs` first. |
| P2.2 one agreement per offer | Done (`20261020100000`). Aborts if prod has duplicates: resolve by hand first. |
| P2.3 permission matrix | Step 1 (`write-guard.ts`) and step 2 done for 20 of the 22 modules; of the 18 that were left, 16 are fully on the matrix and `reservations.ts` has one open function. `documents.ts` and `leases.ts` stay on the allowlist (all their writers are open decisions, below). `admin-authorization.test.ts` scans it all. |
| P2.4 staff_assignments | Done through step 4 (`20261020140000`, `20261020150000`): per-role `assignment_status` / `blocked_*` / `blocked_from_showings` dropped, all readers and writers moved. `profiles.assignment_status` stays as the auth-gate projection. Per-role `is_active` stays (see below). |
| P2.5 reservations and promotions | Done (`20261020160000`): `listing_reservations`, `listing_promotions`; the 7 columns dropped from `listings`; mobile RPC and `mobile_listings` output unchanged. |
| P2.6 baseline + CI | Done: `00000000000000_baseline`, `infra/postgres/ci/roles.sql`, `generate-baseline.sh`, `api-ci.yml`, fixed `portal-ci.yml`. A fresh `postgres:17` builds from the repo (13 migrations after the baseline) and passes packages/api (5502 tests) and apps/api (304, 0 skipped). |

## Decisions (resolved 2026-10-20 in P5.5, except 5)
P2.3 left these on a documented list rather than guess. The code and `docs/architecture/permission-matrix.md` have since settled 1–4. The decision is recorded in the matrix and the code, not in a named approval; if the business disagrees, change the matrix row and its test.
1. `leases.ts#renewLease`: **resolved**. Matrix row `lease.renew`: designated closer, subcity admin, city admin, owner or broker of the listing.
2. `documents.ts#uploadDocument`: **resolved**. Matrix row `document.upload`: staff with listing scope and the owner of the listing.
3. `documents.ts#uploadDealDocument`: **resolved**. It authorizes with `deal.close`, so a standard-tier broker is refused and only the closer qualifies.
4. `reservations.ts#extendReservation`: **resolved, code was right**. Matrix row `reservation.extend` now lists City Admin ("added 2026-10-20: the code always allowed it").
5. Per-role `is_active`: **resolved in P5.6, kept as a documented product flag.** It is availability (broker Active/Inactive toggle, pickers, `get_broker_context`), not authority; the schema says so on each profile model and a test fails if the permission layer reads it.

## Production actions, in order
1. Resolve duplicate agreements per offer, if any (none on 2026-10-20).
2. `DIRECT_URL=<prod> prisma migrate resolve --applied 00000000000000_baseline` (before any `migrate deploy`).
3. `prisma migrate deploy` (applies the 9 pending migrations), then re-extract `infra/postgres/extracted/`.
4. Watch `check-transition-violations.sh` for 7 days, then enforce per entity.

## Findings
- `upsert_broker_listing` flipped reserved / under_offer / rented / sold / closed listings to active+public on any edit. Fixed.
- The replica has `trg_audit_legacy_actions` disabled; production has it enabled. The test now accepts both.
- Schema-only baselines lose migration-seeded reference data and function REVOKEs; both are reproduced (`baseline-reference-data.sql`, ACL fixups).
- `city_admin` could issue/allocate/void codes for any city; now limited to their own, and can manage sub-cities only in their own city.
- `listings.fomo_expires_at` was never read or written; dropped. The FOMO window is `expires_at`.
- A deleted-broker archive now revokes through `staff_assignments`, so the `profiles` mirror follows (it did not before).
