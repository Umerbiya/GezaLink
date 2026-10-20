# Phase 2 status (2026-10-20)

Everything below is applied to the **self-hosted replica only**, uncommitted, on branch `workflow-rewrite`. Nothing touched production.

| Task | State |
|---|---|
| P2.1 transition guards | Done in **log mode** for listing, deal, payout, agreement, agreement code. Not enforced: that needs 7 clean days on production (`infra/scripts/check-transition-violations.sh`), then `UPDATE workflow_guard_mode SET mode='enforce' WHERE entity=...`. Listing edges were read from code; re-run the plan's observed-pairs query on prod `audit_logs` first. |
| P2.2 one agreement per offer | Done (`20261020100000`). Aborts if prod has duplicates: resolve by hand first. |
| P2.3 step 1 | Done earlier (`write-guard.ts`). |
| P2.3 step 2 | Partly: finance, payouts, agreement-codes, users are on the matrix (§2.7 + `authorizeRole`). 18 modules remain on `NOT_YET_MIGRATED` in `admin-authorization.test.ts` (list is pinned, may only shrink). |
| P2.4 staff_assignments | Steps 1-3 done (`20261020140000`). Step 4 (drop legacy columns) deferred: ~30 TS readers still select per-role `assignment_status` (dashboard, subcity-field, oversight, assignment, users, brokers, finance). |
| P2.5 | Skipped (plan marks it optional). |
| P2.6 baseline + CI | Done: `00000000000000_baseline`, `infra/postgres/ci/roles.sql`, `generate-baseline.sh`, `api-ci.yml`, fixed `portal-ci.yml`. A fresh `postgres:17` builds from the repo and passes all of packages/api (4262) and apps/api (304, 0 skipped). |

## Production actions, in order
1. Resolve duplicate agreements per offer, if any.
2. `DIRECT_URL=<prod> prisma migrate resolve --applied 00000000000000_baseline` (before any `migrate deploy`).
3. `prisma migrate deploy` (applies the 7 pending migrations), then re-extract `infra/postgres/extracted/`.
4. Watch `check-transition-violations.sh` for 7 days, then enforce per entity.

## Findings
- `upsert_broker_listing` flipped reserved / under_offer / rented / sold / closed listings to active+public on any edit. Fixed.
- The replica has `trg_audit_legacy_actions` disabled; production has it enabled. The test now accepts both.
- Schema-only baselines lose migration-seeded reference data and function REVOKEs; both are reproduced (`baseline-reference-data.sql`, ACL fixups).
- `city_admin` could issue/allocate/void codes for any city; now limited to their own.
