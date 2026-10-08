# Stage 6: Final Audit and End-to-End Verification

**Status:** IN PROGRESS. 6.1 done 2026-10-08 (`runbook.md` § Phase 6.1); 6.2 done 2026-10-08 (`runbook.md` § Phase 6.2; F1, F3 fixed, F2 accepted); 6.3 done 2026-10-08 (`runbook.md` § Phase 6.3, `integrity-audit-report.md`); 6.4 done 2026-10-08 on the replica, 90/90 steps, F4 accepted by the owner (`runbook.md` § Phase 6.4, `e2e-audit-report.md`); 6.5 not started. Blocked on the post-Stage-5 production dump for the real-stack phases.
**Gate:** Stage 5 complete.
**Goal:** Prove the README §5 acceptance criteria against the real stack. "TypeScript compiles" and "pages return 200" are explicitly not evidence (target §35).

**Environment:** the self-hosted stack, consisting of:
- `infra/docker-compose.selfhost.yml` Postgres restored from a post-Stage-5 production dump;
- `apps/api` (`tsx --conditions=react-server`);
- portal;
- `apps/scheduler`;
- both apps on simulator or device.

Record every result, with command output or a screenshot reference, in `docs/new/implementation_plan/audit-report.md`.

---

## Phase 6.1: Automated test completion

**Status:** DONE 2026-10-08 on the replica, except `verify-schema-drift.sh`, which stays closed until `extract-live-sql.sh` is re-run against production (see `runbook.md`). Suite-to-file map and the four defects it found are recorded there.

### Required suites (all green)

| Area | Suite | Location |
|---|---|---|
| Domain transitions (unit) | requirement / offer / showing / customer transition tables, preconditions, cascade planners | `packages/api/src/__tests__/transitions.test.ts` |
| Guard triggers (DB) | every allowed edge via `_transition_*`, every illegal edge, raw `UPDATE` rejected, terminal immutability | `transition-guards.db.test.ts` |
| SQL core (DB) | customer dedup (20 parallel callers; phone vs WhatsApp; ambiguity → review row), verified-only profile linking, D5 attach rule, `assignment_conflict` | `sql-core.db.test.ts` |
| Permissions | full matrix allow/deny incl. scope mismatch and terminal status | `permissions.test.ts` |
| Action gate lint | every `actions/*.ts` export calls `assertCan` | `actions-gated.test.ts` |
| Requirement ownership | one current advisor; reassignment moves follow-ups; old advisor denied; revoke → auto-reassign / pause | `assignment.db.test.ts` |
| Offer inheritance | offer's advisor = requirement's current advisor before and after reassignment; on-behalf side rules (advisor ↛ property side) | `offers.db.test.ts` |
| Showing execution and delegation (D6) | advisor books + executes their own showing (start / OTP / complete / no-show / outcome); advisor delegates to SubCity Admin / Premium Broker / cover advisor; only the assigned executor can execute (non-executor advisor and super_admin → `not_executor`); executor change frozen after start; `executed_by_id` stamped and equal to executor; **no** showing path changes `current_advisor_id` or requirement status; `_executor_candidates` default matches `resolveAssignmentChain` (parity) | `showings.db.test.ts`, `showing-executor.db.test.ts` |
| Deal completion | close requires accepted offer; verify → fulfilled + cascade; customer stays active; re-let listing closes twice | `deals.db.test.ts` |
| Agreement authority (D10) | capturer set per relationship; `filled_by` frozen; draft hijack via `client_draft_id` rejected; bind requires the custodian = `filled_by`; close by the designated closer with the bound serial (`code_mismatch`, `code_not_bound`, `agreement_not_ready`); capture ≠ closer succeeds (advisor, SubCity Admin on a broker listing, City Admin fallback); winner offer = `agreements.offer_id` (no phone match); two-tier reserve and tie-break unchanged | `agreement-authority.db.test.ts`, `deals.db.test.ts` |
| Cascades | requirement fulfilled / cancelled / expired children table; listing-unavailable cascade; in-progress showing blocks close | `cascades.db.test.ts` |
| Crons | `inquiry-expiry`, `requirement-expiry`, `offer-expiry` (ghost flag, exits), session-pinned advisory locks | `apps/api/src/__tests__/cron-*.test.ts` |
| Migration | backfill idempotency; **no orphans** (every legacy row has a `legacy_record_map` entry or a reasoned `archived_only`, plus an archive snapshot); every contact attempt → one inquiry; advisor history rebuilt from `lead_advisor_reassigned`; `audit_logs` / `offer_events` / finance checksums unchanged; on a fixture copy of the pre-Stage-1 dump | `scripts/__tests__/backfill-workflow-v2.test.ts` |
| API surface | registry staleness, route surface, bind, realtime authorize | existing `apps/api` tests, updated |
| Regression | search, listing detail, favorites, saved searches, owner listings, broker listings, boosts, finance verify/payout, agreements, media | existing suites + `verify-phase3.sh`, `verify-phase4.sh` |
| Mobile | marketplace jest + partner node:test suites; both type-checks | per app |

**Command set:**
```bash
pnpm type-check && pnpm lint && pnpm test
infra/scripts/verify-phase3.sh
infra/scripts/verify-schema-drift.sh
(cd marketplace-app && npx tsc --noEmit && npx eslint . && npm test)
(cd partner-app && npx tsc --noEmit && npx eslint . && npm test)
```

---

## Phase 6.2: Authorization audit

### Tasks

1. **Server-side only.** For every action in the Stage 2.1 matrix, call the Server Action / RPC directly, without going through the UI, as each role, and confirm allow/deny matches. Scripted in `scripts/audit/authz-matrix.ts` against the self-hosted stack, producing a table in the report.
2. **SQL definer functions.** For every `SECURITY DEFINER` function created or rewritten in this project, confirm an explicit actor check exists in its body (grep `auth.uid()` / `_require_staff` / `_actor_customer` / `_require_scheduler` / `_require_broker`), and that `EXECUTE` on `_*` functions is **not** granted to `anon`/`authenticated` (`infra/postgres/extracted/grants-routine.sql`).
3. **Silent over-breadth.** Run every `apps/api` route as two different customers. Confirm neither sees the other's offers, appointments or requirements (CLAUDE.md: broken auth here returns over-broad results, not errors).
4. **Guest → authenticated.**
   - (a) A guest contacts by phone X; a user signs up with phone X **verified** → linked.
   - (b) A user signs up with email only and types phone X in profile, unverified → **not** linked.
5. **Anti-leakage.**
   - Neither `get_broker_showing` nor the partner offer screens expose customer phone before OTP.
   - Activity/follow-up `body`/`notes` never appear in any consumer or partner RPC output (grep the RPC JSON builders).
6. **Showing execution authorization (D6).** For each executor role (advisor, SubCity Admin, City Admin, Premium Broker), call start / verify / complete as (a) the assigned executor → allowed; (b) the same role, not assigned → `not_executor`; (c) `super_admin` → `not_executor`. Confirm no remaining code gates showing execution by role: `rg "SHOWING_WRITE_ROLES|CALENDAR_ROLES|_can_reschedule|ensureCallCenter|resolveShowingAssignee"` returns nothing, and `_require_scheduler` no longer exists (`select count(*) from pg_proc where proname='_require_scheduler'` = 0).
6b. **Agreement authority (D10).** For each step (create, edit, tenant signature, owner signature, photo + bind) and each relationship (requirement advisor, completed-showing executor, designated closer, unrelated broker, unrelated SubCity Admin, intake agent, super_admin), the allow/deny result matches D10 rule 3. `close_broker_deal_v2` / `closeListingDeal` succeed only for the designated closer (advisor → `forbidden`). `allocateCode` accepts advisor / SubCity Admin / City Admin / premium broker and rejects others. `rg "applyTierTwoReserveOnTenantSigned|requireAgreementActor|tenant_phone = |phone_number = v_agreement"` returns nothing.
7. **Stale role access.** No code path admits `call_center_agent`. The enum value no longer exists; confirm via `select enum_range(null::"UserRole")`.

### Acceptance criteria
Every matrix row matches. Zero findings left open, or each is accepted in writing by the user.

---

## Phase 6.3: Data-integrity audit

**Status:** DONE 2026-10-08, 70/70 on the post-Stage-5 restore. `scripts/audit/data-integrity.ts`; record and limits in `runbook.md` § Phase 6.3.

### SQL checks (each must return 0 rows)

```sql
-- duplicate person by phone (should be impossible by constraint — prove it)
select value, count(distinct customer_id) from customer_contacts where kind='phone' group by value having count(distinct customer_id) > 1;
-- live requirement without advisor
select id from property_requirements where status in ('active','paused') and current_advisor_id is null;
-- current advisor who is not an active advisor
select r.id from property_requirements r join profiles p on p.id=r.current_advisor_id
 where r.status in ('active','paused') and (p.role <> 'advisor' or p.assignment_status = 'revoked');
-- offer whose requirement belongs to a different customer (composite FK makes this impossible — prove it)
select o.id from offers o join property_requirements r on r.id=o.requirement_id where r.customer_id <> o.customer_id;
-- showing same
select s.id from showing_requests s join property_requirements r on r.id=s.requirement_id where r.customer_id <> s.customer_id;
-- deal whose offer is not accepted / not on the listing
select t.id from listing_transactions t join offers o on o.id=t.offer_id where o.status <> 'accepted' or o.listing_id <> t.listing_id;
-- fulfilled requirement without verified deal
select r.id from property_requirements r left join listing_transactions t on t.id=r.fulfilled_deal_id
 where r.status='fulfilled' and (t.id is null or t.verification_status <> 'verified');
-- customer deactivated by a workflow (must only be via set_customer_status audit)
select c.id from customers c where c.status <> 'active'
 and not exists (select 1 from audit_logs a where a.entity_id=c.id and a.action in ('customer_updated','customer_merged'));
-- open children under a terminal requirement
select o.id from offers o join property_requirements r on r.id=o.requirement_id
 where r.status in ('fulfilled','cancelled','expired') and o.status in ('draft','submitted','countered');
select s.id from showing_requests s join property_requirements r on r.id=s.requirement_id
 where r.status in ('fulfilled','cancelled','expired') and s.status in ('requested','confirmed','in_progress');
-- D10: agreement keyed to an offer on the same listing; a bound/consumed code points at an agreement whose filled_by was its custodian
select a.id from agreements a join offers o on o.id=a.offer_id where o.listing_id <> a.listing_id;
select a.id from agreements a where a.offer_id is null and a.created_at >= '<STAGE_2_DEPLOY_TS>';
select c.id from agreement_codes c join agreements a on a.id=c.agreement_id where c.allocated_to_id is distinct from a.filled_by_id;
select c.id from agreement_codes c where c.status='consumed_on_deal'
 and not exists (select 1 from listing_transactions t join agreements a on a.transaction_id=t.id where a.id=c.agreement_id);
-- migration traceability (diagnosis §8): every archived legacy row has a map entry
select x.source_table, x.source_id from legacy_crm_archive x
 where not exists (select 1 from legacy_record_map m where m.source_table=x.source_table and m.source_id=x.source_id);
-- legacy audit values never written after Stage 2
select id from audit_logs where action::text ~ '^(lead_|contact_attempt_|property_request_|callback_)' and created_at >= '<STAGE_2_DEPLOY_TS>';
-- reassignment history consistency: latest event's to_advisor = current advisor
select r.id from property_requirements r
 join lateral (select to_advisor_id from requirement_advisor_events e where e.requirement_id=r.id order by created_at desc limit 1) e on true
 where e.to_advisor_id is distinct from r.current_advisor_id;
```

Also:
- report reconciliation, comparing the Stage 3.6 report figures against direct counts;
- `pg_stat_user_tables` shows no writes to any dropped table name. The tables don't exist, so the check is that nothing errors in the logs referencing them.

### Acceptance criteria
All checks return 0 rows; results are pasted into the report.

---

## Phase 6.4: End-to-end scenarios A–H (target §31)

**Status:** DONE 2026-10-08, 90/90 steps on the replica, run twice. `scripts/audit/e2e-scenarios.ts`; record, limits and the accepted finding F4 in `runbook.md` § Phase 6.4. Screens, devices and the HTTP redirect are not covered by it.

Run each on the real stack. Record each step's actor, screen/RPC, and resulting DB state (one query per step).

| # | Scenario | Must verify |
|---|---|---|
| A | Contact Property: guest web/mobile contact → inquiry → intake identifies, creates customer + requirement → phone verified (contact `verified_at` after OTP sign-up) → qualified → advisor assigned → advisor logs a call → confirms listing available → books showing → executor completes `interested` → advisor submits offer on behalf (consent) or customer submits → broker counters → customer accepts → agreement → deal closed against that offer → finance verifies | one customer; one requirement; `current_advisor_id` unchanged by the showing; deal `offer_id` set; requirement `fulfilled`; customer `active` |
| B | Find Me: customer submits find-me → requirement `new` → intake qualifies → advisor → advisor suggests 3 listings → customer interested in one → showing → offer → negotiation → deal | not duplicated: a second find-me from the same phone attaches to the **same customer** (new requirement only if intended) |
| C | Existing customer contacts another listing | same customer; same requirement when the purpose matches (D5); new requirement when intake decides it differs; advisor continuity |
| D | Two requirements: apartment rent with Advisor A, office rent with Advisor B | each advisor sees only theirs; activities, follow-ups and offers separated; the 360 shows both |
| E | Reassignment A → B (admin, with note) | A loses access; B gains; event row; follow-ups moved; existing offers show B; new notifications go to B |
| F1 | Advisor executes: advisor books "I'll attend" on their own calendar → starts with GPS → OTP → completes `interested` (from a phone-width browser) | `executed_by_id` = advisor; `current_advisor_id` and requirement status unchanged; shortlist `interested` |
| F2 | Delegated: advisor books with SubCity Admin as executor (portal), and a second showing with the Premium Broker (partner-app); the second ends no-show | each `executed_by_id` = its executor; no ownership change; requirement active through no-show; advisor notified of both outcomes |
| F3 | Executor change: advisor → cover advisor before start, then an attempt to change after start | slot moved; `showing_executor_changed` audit row; post-start change → `executor_frozen`; requirement untouched |
| AG | Agreement captured by the advisor-executor (D10): F1's showing ends `interested`, the offer is accepted, the advisor fills the agreement, records the tenant signature, photographs and binds a code allocated to them; the Premium Broker (designated closer) records the owner signature and closes with the same serial; finance verifies | listing `reserved` at the tenant signature; code `bound` → `consumed_on_deal`; `filled_by` = advisor, deal `executed_by` = broker; tenant confirmation `pending`; `current_advisor_id` unchanged; advisor cannot close (`forbidden`) |
| G | Negotiation: customer offer → broker counter → advisor counters on behalf → broker accepts; a rival offer on the same single-unit listing also accepted (Tier-1) → first tenant signature → rival backup-queued | existing two-tier rules intact; advisor blocked from property-side on-behalf; ghost path: property idle 48h → ghost flag → intake on-behalf resolution |
| H | Requirement completion then return: deal verified → requirement fulfilled → months later the customer contacts again | same customer reused; **new** requirement created; old one stays fulfilled (no reopen) |

**Edge cases:**

| Edge case | Expected result |
|---|---|
| Duplicate submissions within seconds | single customer |
| Property becomes unavailable mid-flow | shortlist `unavailable`, offers rejected, showings cancelled, requirement live |
| Advisor revoked | auto-reassign |
| Offer expiry | requirement active |
| Showing cancellation by customer | offers unaffected |
| Concurrent intake agents on one phone | one customer |
| Two admins reassigning simultaneously | one `assignment_conflict` |
| Two near-simultaneous offer responses | one `not_your_turn` / `offer_closed` |
| Two tenants sign near-simultaneously on one single-unit listing (one advisor-captured, one broker-captured) | first wins the reserve; second → `reservation_conflicts` row; neither silently lost |
| Closer enters a serial different from the bound one | `code_mismatch`; nothing consumed |
| Legacy URL `/admin/leads/<old id>` | redirects to the mapped requirement |

### Acceptance criteria
All scenarios (A–E, F1–F3, AG, G, H) and all edge cases pass, with evidence in the report.

---

## Phase 6.5: Sign-off

### Final quality gate (answer each in the report with evidence links)

| Question | Evidence |
|---|---|
| Can a new employee understand the workflow? | `docs/architecture/workflow.md` reviewed by the user |
| One customer, many independent requirements? | Scenario D |
| Exactly one current advisor per active requirement? | 6.3 queries + CHECK |
| Property side separate? | no advisor write path to listings; broker never advisor (6.2) |
| Showing executable by the advisor **and** delegable without ownership transfer? | Scenarios F1–F3 |
| Offer = customer + requirement + property? | composite FK + 6.3 |
| Accepted offer becomes a deal? | Scenario A / G, `offer_id` on deal |
| Finance separated? | unchanged finance suite; boundary comment in `finance.ts` |
| One workflow implementation? | SQL core + guards; 5.4 sweep |
| UI reflects the business concepts? | route map in Stage 3.1 is the only CRM route set |
| Mobile on the same model? | Stage 4 acceptance + compat removal |
| RBAC consistent? | 6.2 matrix |
| Legacy removed? | 5.4 sweep output |
| Anything removable left? | list any remaining candidates. If one exists, open a follow-up; do not leave it unrecorded |

**On completion:**
- set README status to `COMPLETE` with the date;
- mark each stage `COMPLETE`;
- update the memory index (`MEMORY.md`) with the outcome.
