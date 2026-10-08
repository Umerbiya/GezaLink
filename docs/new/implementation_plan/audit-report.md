# Stage 6 audit report: final quality gate (Phase 6.5)

**Status:** DRAFT 2026-10-08. Evidence gathered; sign-off not given. Three gates need the owner (1, 10, 11); the open items below decide whether the README and the stages can be marked `COMPLETE`.

**Reading the gate scripts:** `verify-phase3.sh` and `verify-schema-drift.sh` print `Gate OPEN` when every check **passes** and `Gate CLOSED` when one fails. Earlier notes that call `verify-phase3.sh` "open" mean it passed.

Detailed evidence lives in the per-phase reports; this page answers the gate's 14 questions and links to them.

| Phase | Result | Record |
|---|---|---|
| 6.1 automated tests | green on the replica; `verify-phase3.sh` passes (re-run 2026-10-08, all sections A–E, 303 api-server and 350 database tests); `verify-schema-drift.sh` passed against the post-Stage-5 restore at the production apply | `runbook.md` § Phase 6.1, § Production apply |
| 6.2 authorization | 65 actions × 11 principals; F1, F3 fixed, F2 accepted | `authz-audit-report.md`, § Phase 6.2 |
| 6.3 data integrity | 70/70 | `integrity-audit-report.md`, § Phase 6.3 |
| 6.4 end-to-end | 90/90, run twice; F4 accepted | `e2e-audit-report.md`, § Phase 6.4 |

## The gate

| # | Question | Answer | Evidence | State |
|---|---|---|---|---|
| 1 | Can a new employee understand the workflow? | Not assessable by the author. | `docs/architecture/workflow.md` | **Needs the owner's review** |
| 2 | One customer, many independent requirements? | Yes. One phone is one customer under 20 parallel callers, 6 parallel find-mes and 2 intake agents; a customer with an apartment and an office brief has two requirements with two advisors, separate activities, follow-ups and offers. | 6.3 (`UNIQUE (kind, value)` index proven by a real `23505`); 6.4 D, C, edge 1 and 6 | Met |
| 3 | Exactly one current advisor per active requirement? | Yes. No live requirement without an advisor, no advisor who is revoked or not an advisor, `ck_req_owner_when_live` validated, history's last event equals the current advisor. A simultaneous double reassignment yields one winner and one `assignment_conflict`. | 6.3 section A and B; 6.4 E, edge 7 | Met |
| 4 | Property side separate? | Yes. An advisor cannot respond for the property side (`advisor_cannot_act_for_property_side`), cannot close a deal (`forbidden`), and the matrix has no advisor write path to listings. | 6.2 matrix; 6.4 G step 4, AG step 6 | Met |
| 5 | Showing executable by the advisor and delegable without ownership transfer? | Yes. The advisor, the SubCity Admin and the Premium Broker each executed a showing; `executed_by_id` equals the executor, `current_advisor_id` and requirement status never moved (including through a no-show); executor change before start is audited, after start is `executor_frozen`; `super_admin` and unassigned same-role users are `not_executor`. | 6.4 F1–F3; 6.2 task 6 | Met (the F1 phone-width browser was not driven) |
| 6 | Offer = customer + requirement + property? | Yes. NOT NULLs and composite FKs `(requirement_id, customer_id)` on offers and showings exist and are validated; no offer points at another customer's requirement. | 6.3 section B | Met |
| 7 | Accepted offer becomes a deal? | Yes. In A, B, AG, H each deal carries `offer_id`, the code goes `bound_to_agreement` to `consumed_on_deal`, and finance verification fulfils the requirement. A second close of the same offer is `deal_exists`. | 6.4 A, B, AG, H; `deals.db.test.ts` | Met (verification emulated; see below) |
| 8 | Finance separated? | Unchanged finance suite; boundary documented at the top of `packages/api/src/finance.ts`. Finance verification fulfils the requirement in its own transaction; closing does not. | 6.1 suite; `finance.ts` header | Met |
| 9 | One workflow implementation? | Status changes only through `_transition_*`; a raw `UPDATE` and the function are both refused from a terminal state with `illegal_transition`. `verify-legacy-sweep.sh` exits 0. | 6.3 B (guard triggers); 6.4 H step 3; 5.4 sweep | Met |
| 10 | UI reflects the business concepts? | Route map is the Stage 3.1 set, and the legacy `/admin/leads/:id` rule maps to a requirement. No browser walk of the screens was done. | 6.4 edge 11; Stage 3 | **Open: browser walk not done** |
| 11 | Mobile on the same model? | The apps use the offer-keyed surface and their suites are green (marketplace 156, partner 53). No device walk was done, and the Stage 4.3 forced-update record is blank (waived 2026-10-08, zero live users). | 6.1; `runbook.md` § Phase 4.3, § Production apply | **Open: device walk, 4.3 record** |
| 12 | RBAC consistent? | Yes. Matrix allow/deny verified as each role, revoked and blocked principals included; the matrix parity test passes (633). F2 and F4 are documented exceptions. | 6.2; `workflow.md` § 5.3 | Met |
| 13 | Legacy removed? | The eight legacy tables and enums are dropped, `call_center_agent` and `direct_owner` are gone from `UserRole`, `_require_scheduler` is gone. `legacy_record_map` and `legacy_crm_archive` remain on purpose. | 5.4 sweep, 6.2 task 7, 6.3 B | Met |
| 14 | Anything removable left? | Yes, four items (below). Each needs a follow-up rather than silence. | this page | Recorded |

## Removable or stale items (follow-ups, none blocks the model)

1. **Compatibility response keys.** `create_inquiry` still returns `contact_attempt_id`, and `create_find_me_request` still returns `property_request_id` and `merged` (`functions.sql`, with comments saying they are for installed builds). The marketplace tests still assert them. Remove after the forced update is adopted; the 4.3 gate that would justify it was waived, so this is blocked on the owner's call and a client release.
2. **Stale comment** in `domain/listing-availability.ts` (`reportListingUnavailable` header): says the cascade is not run; it is (6.4 edge 2).
3. **Stale status headers.** `README.md` still says "nothing is applied to production" and lists Stage 5.1 as not done, although Stage 5 was applied to production on 2026-10-08; `stage-2.md` still says IN PROGRESS. Update when the closing step is approved.
4. **Deprecated `AuditAction` values** stay in the enum by design (`audit_logs` is never rewritten). Not a defect; listed so it is not "found" later.

## Open items that block `COMPLETE`

| Item | Why it matters | Who |
|---|---|---|
| `verify-schema-drift.sh` on the live replica `gezalink` stays closed until `extract-live-sql.sh` is re-run against production (its snapshots are the pre-Stage-5 ones); it passed against the post-Stage-5 restore | Run the extract against production after the code deploy, then the gate | Owner (needs production access) |
| Browser and device walks (Stage 3 and 4) | Questions 10 and 11 | Owner |
| Portal and `apps/api` deploy from this branch, `~/gezalink-cutover/*.csv` shredding | Production still runs the old code against the new schema until the deploy | Owner (recorded under § Production apply of Stage 5) |

## Limits of the end-to-end evidence

See `e2e-audit-report.md`: no browser or device, finance verification emulated as its two key writes, back-dated clock, small data volume.

## On completion (not done)

- README status to `COMPLETE` with the date; each stage `COMPLETE`.
- Update the memory index with the outcome.
