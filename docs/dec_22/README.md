# GezaLink system audit: 2026-12-22

**Scope:** branch `v2/overnight-20261130` at `9e16a89` plus the uncommitted working tree. No application code, schema or infrastructure was changed. The only files written are in `docs/dec_22/`.

This builds on the [dec-13 audit](../dec_13/audit_report.md) (35 findings, 30 of 37 phases done). Findings it already tracks are marked **(carried)** and are not planned a second time.

## Executive summary

**Overall health: the v2 core is sound, but one v1 door was left open and it undoes several v2 rules.** All database-backed tests pass, which dec-13 had not run. The problems found are in what the tests do not cover: old write paths that are still live, and journeys that are incomplete on one of the two clients.

| Severity | New | Carried |
|---|---|---|
| P0 | 1 | 0 |
| P1 | 2 | 0 |
| P2 | 5 | 1 |
| P3 | 4 | 0 |
| P4 | 1 | 1 |

**Features** ([inventory](audit/02-feature-inventory.md)): 15 complete, 8 partial, 0 missing outright, 2 broken, 5 need verification, plus one group not applicable (v1 brokerage, removed by design).

**Most serious**

1. **Security and business logic (SEC-01, P0).** Any signed-in member can rewrite their own live listing through `PATCH /v1/owner/listings/:id`: title, description, price, type and rent/sale, with no review and no text policy. `renew` through the same v1 surface gives the paid "Refresh" boost free, without limit. Reproduced on a throwaway database.
2. **No self-serve way to publish in production (BIZ-01, P1).** The web wizard flag is off while the dashboard still shows "Create listing", and the app is not in any store. This rests on the deploy log and `site-config.ts`, not on a live check.
3. **The web cannot verify a phone number on an existing account (WEB-01, P1).** Submitting a listing requires one, so this must be fixed before the wizard is switched on.

**Cross-application gaps:** phone verification and identity/licence submission exist only on mobile; there is no "my orders" list on either client.

**Unnecessary implementation:** the v1 RPC surface (50 routes, of which 21 answer 410 and 9 are live write paths the app no longer calls).

**Recommended order:** Stage 1 (close the v1 writes) → Stage 2 (baseline: push, CI, alerting) → Stage 3 (publishing journey) → Stage 4 (orders, before billing is switched on). See the [plan](implementation_plan/README.md).

**Could not be verified:** anything on production, real devices, browser end-to-end flows, builds, portal lint (broken local install), external services (R2, email, SMS, push, Google). Details in [10](audit/10-test-coverage-and-verification.md).

## Documents

| | |
|---|---|
| [01 Architecture](audit/01-system-architecture.md) | [07 UX and functionality](audit/07-ux-and-functionality-audit.md) |
| [02 Feature inventory](audit/02-feature-inventory.md) | [08 Performance and reliability](audit/08-performance-and-reliability.md) |
| [03 Cross-application](audit/03-cross-application-consistency.md) | [09 Removal](audit/09-removal-and-simplification.md) |
| [04 Business logic](audit/04-business-logic-audit.md) | [10 Tests](audit/10-test-coverage-and-verification.md) |
| [05 API and database](audit/05-api-and-database-audit.md) ([inventory](audit/05a-api-inventory.md)) | [11 Issue register](audit/11-master-issue-register.md) |
| [06 Security](audit/06-security-audit.md) | [12 Roadmap](audit/12-remediation-roadmap.md) |
