# Stage 5: Cutover, Contract, Legacy Removal

**Status:** IN PROGRESS. 5.2–5.5 are implemented on the branch and rehearsed on the replica; 5.1 (final backfill against production) has not been run, and nothing here is applied to production.
**Gate:** Stages 2 and 3 are deployed to production. Stage 4's forced-update floor is live, with 7 days of zero legacy RPC calls recorded in `runbook.md`.
**Goal:** Exactly one architecture remains. Old tables, enums, columns, functions, code, tests and docs are gone, and the new constraints are tightened to their final form.

Every production step here needs the user's explicit go-ahead. Rehearse every step first on the self-hosted replica restored from a fresh production dump.

---

## Phase 5.1: Final backfill and validation

**Status:** NOT RUN. It needs production access and runs immediately before the 5.3 apply; the 5.3 preflight refuses to run without its `--final` archive snapshots. `backfill-report-final.md` does not exist yet.

### Tasks
1. Re-run `scripts/backfill-workflow-v2.ts` against production. It is idempotent, and picks up anything old mobile builds wrote through compat wrappers during the window: contact attempts → inquiries, lead-keyed agreement drafts. Step 0 re-takes the `legacy_crm_archive` snapshot **immediately before** the contract migration, so the archive holds the final state of every row and column about to be dropped. Earlier snapshots are kept.
2. Run `infra/scripts/verify-workflow-backfill.sh` (Stage 1.8). Additionally assert all of the following.

| Check | SQL (each must return 0) |
|---|---|
| Offers without customer/requirement/state | `select count(*) from offers where customer_id is null or requirement_id is null or status_v2 is null` |
| Showings without customer/requirement/state | same shape for `showing_requests` |
| Agreements without an offer | `select count(*) from agreements where offer_id is null` |
| Legacy rows without a map entry (no orphans; diagnosis §8) | for each legacy table T: `select count(*) from T where id not in (select source_id from legacy_record_map where source_table='T')` |
| Legacy rows without a final archive snapshot | for each legacy table T: `select count(*) from T where id not in (select source_id from legacy_crm_archive where source_table='T' and archived_at >= '<STEP_0_TS>')` |
| Codes bound to an agreement whose custodian isn't `filled_by` | `select count(*) from agreement_codes c join agreements a on a.id=c.agreement_id where c.allocated_to_id is distinct from a.filled_by_id` |
| Lister tasks still lead-only | `select count(*) from lister_verification_tasks where lead_id is not null and requirement_id is null` |
| Live requirements without advisor | `select count(*) from property_requirements where status in ('active','paused') and current_advisor_id is null` |
| Post-Stage-2 deals without offer | `select count(*) from listing_transactions where offer_id is null and closed_at >= '<STAGE_2_DEPLOY_TS>'` |
| Active leads written after Stage 2 | `select count(*) from leads where created_at >= '<STAGE_2_DEPLOY_TS>'` |

3. Archive the backfill report as `docs/new/implementation_plan/backfill-report-final.md`.

### Acceptance criteria
All checks are 0 and the report is committed.

---

## Phase 5.2: Cutover (role rename, deploy)

**Status:** IMPLEMENTED on branch and rehearsed on the replica; NOT applied to production (needs the user's go-ahead). See `runbook.md` § Phase 5.2.

### Tasks (one maintenance window, in this order)

1. **Pause the scheduler** (`apps/scheduler`).
2. **Role data migration:**
   ```sql
   UPDATE profiles SET role = 'intake_agent' WHERE role = 'call_center_agent';
   UPDATE profiles SET role = 'tenant', is_owner = true WHERE role = 'direct_owner';
   -- verify zero rows remain on either old value before 5.3 drops them
   ```
   - Better Auth's session cookie cache carries the role.
   - Use `markRevoked`-style invalidation, or force re-login of the affected staff accounts, so no session keeps the old role string.
   - Phase 2's revocation deny-list notes apply.
3. **Rename `call_center_assignments` → `intake_city_assignments`** (ALTER TABLE RENAME; FK and index names renamed to match). Update `schema.prisma` (`IntakeCityAssignment`).
4. **Rename `call_center_on_behalf_actions` → `on_behalf_actions`** and enum `CallCenterActionType` → `OnBehalfActionType`. Value `offer_decline` → `offer_reject`, via enum recreate (see 5.3 technique). Prisma model `OnBehalfAction`.
5. **Deploy the portal + `apps/api` builds** that reference only the new names.
   - These builds were prepared on the branch with the 5.3 code deletions.
   - Steps 2–5 must land in one release: old code references `call_center_agent`, new code references `intake_agent`.
6. **Resume the scheduler** with the renamed job list.

### Acceptance criteria
- Staff log in with the new role.
- Smoke test: intake inbox, advisor dashboard, booking a showing, an on-behalf offer response.
- Scheduler jobs return 200.

---

## Phase 5.3: Contract migration

**Status:** IMPLEMENTED on branch and rehearsed on the replica; NOT applied to production (needs the user's go-ahead, after 5.1). Deviations and the apply procedure: `runbook.md` § Phase 5.3.

### Objective
Drop every legacy structure and tighten the constraints that were nullable during expand.

### Technique for enum value removal / V2 rename
Postgres cannot drop enum values. For each replaced enum, in order:
1. drop dependent defaults;
2. drop the old column;
3. `DROP TYPE old`;
4. `ALTER TYPE "…V2" RENAME TO "…"`;
5. `ALTER TABLE … RENAME COLUMN status_v2 TO status` (likewise `outcome_v2`);
6. restore the defaults.

For `UserRole`:
1. create `UserRole_new` without `call_center_agent` / `direct_owner`;
2. `ALTER COLUMN role TYPE "UserRole_new" USING role::text::"UserRole_new"` on `profiles` and `agreement_events.actor_role`;
3. drop the old type;
4. rename the new one.

**Every SQL function body that references a dropped value or column must already have been rewritten in Stage 2.** Grep `infra/postgres/extracted/functions.sql` for each identifier before running.

### Schema (REMOVE / TIGHTEN), in one migration `…_workflow_v2_contract`

```sql
-- compat RPCs (Stage 4.3 gate passed)
DROP FUNCTION public.create_contact_attempt(uuid, text, text);
DROP FUNCTION public.close_broker_deal(uuid, jsonb);
DROP FUNCTION public.register_agreement_photo(uuid, text, text);   -- 3-arg overload (D10 adds p_code_serial)
-- uncalled legacy functions
DROP FUNCTION public._attach_or_create_offer_lead(uuid);
DROP FUNCTION public.resolve_offer_advisor(uuid, uuid);
DROP FUNCTION public.adopt_guest_activity();
DROP FUNCTION public.expire_contact_attempts();
DROP FUNCTION public._require_call_center_agent();
-- (submit_lead, request_showing already dropped in Stage 2)

-- offers
ALTER TABLE offers DROP COLUMN tenant_id, DROP COLUMN assigned_advisor_id, DROP COLUMN lead_id;
ALTER TABLE offers DROP COLUMN status;  -- then V2 rename per technique
ALTER TABLE offers ALTER COLUMN customer_id SET NOT NULL, ALTER COLUMN requirement_id SET NOT NULL,
                   ALTER COLUMN status SET NOT NULL, ALTER COLUMN status SET DEFAULT 'submitted';
-- OfferActorRole: label rename only, no row rewrite (offer_events history keeps its meaning):
ALTER TYPE "OfferActorRole" RENAME VALUE 'tenant' TO 'customer';
ALTER TYPE "OfferActorRole" RENAME VALUE 'owner'  TO 'property';
-- RPC output updated in the same release

-- showing_requests
ALTER TABLE showing_requests DROP COLUMN client_id, DROP COLUMN lead_id,
  DROP COLUMN assigned_subcity_admin_id, DROP COLUMN assigned_broker_id, DROP COLUMN owner_confirmed;
ALTER TABLE showing_requests DROP COLUMN status, DROP COLUMN outcome;  -- then V2 renames
ALTER TABLE showing_requests RENAME COLUMN assigned_rep_id TO executor_id;
ALTER TABLE showing_requests ALTER COLUMN customer_id SET NOT NULL, ALTER COLUMN requirement_id SET NOT NULL;
ALTER TABLE showing_requests ADD CONSTRAINT ck_showing_scheduled_has_executor
  CHECK (status NOT IN ('confirmed','in_progress','completed','no_show') OR (executor_id IS NOT NULL AND scheduled_at IS NOT NULL));
ALTER TABLE showing_requests ADD CONSTRAINT ck_showing_cancel_reason
  CHECK (status <> 'cancelled' OR cancel_reason IS NOT NULL);
ALTER TABLE showing_requests ADD CONSTRAINT ck_showing_executed_by
  CHECK (status NOT IN ('in_progress','completed','no_show') OR executed_by_id IS NOT NULL);  -- D6: who actually ran it
-- trg_showing_executor_rules re-created against executor_id after the rename

-- agreements / deals / lister tasks
ALTER TABLE agreements DROP COLUMN lead_id;
ALTER TABLE agreements ALTER COLUMN offer_id SET NOT NULL;       -- D10: every agreement is keyed to an offer
ALTER TABLE listing_transactions DROP COLUMN lead_id;
ALTER TABLE listing_transactions VALIDATE CONSTRAINT ck_deal_offer_required;
ALTER TABLE lister_verification_tasks DROP COLUMN lead_id;

-- legacy tables
DROP TABLE leads, contact_attempts, property_requests, callbacks, offer_advisor_actions,
           lead_submission_log, customer_contact_points, customer_identities;
-- legacy_record_map and legacy_crm_archive are PERMANENT and are not dropped (diagnosis D9, §8).
-- Their source_id values reference rows that no longer exist; that is intended (no FK).

-- legacy enums
DROP TYPE "LeadStatus", "LeadSource", "LeadClosureReason", "ContactAttemptStatus",
          "PropertyRequestStatus", "CallbackReason", "CallbackStatus", "OfferAdvisorActionType";
-- old OfferStatus / ShowingStatus / ShowingOutcome dropped by the V2 technique; UserRole recreated.

-- guard triggers switch from status_v2 to status (recreate triggers after the rename)
```

**`AuditAction`: no pruning, no row rewrites** (revised; diagnosis D9 principle 4).
- `audit_logs` is an audit record. Its rows are **not updated**, and the column type is not converted.
- The legacy values (`lead_generated`, `lead_premium_unlocked`, `lead_qualified`, `lead_closed`, `lead_advisor_reassigned`, `lead_qualification_amended`, `contact_attempt_*`, `property_request_*`, `callback_*`) **stay in the enum**, marked deprecated in `schema.prisma` with a comment. `trg_audit_legacy_actions` (enabled in Stage 2) blocks new writes of them.
- Legacy `entity_type`/`entity_id` references resolve through `legacy_record_map`. The audit-log viewer shows "(legacy lead → Requirement R-…)" links.
- The Stage 2 actions (`requirement_status_changed`, `requirement_updated`, `requirement_merged`, `customer_updated`, `customer_merged`, `customer_merge_review`, `inquiry_handled`, `follow_up_*`, plus `showing_executor_changed`) were already added in Stages 1–2.

**Post-migration:**
1. `extract-live-sql.sh`
2. `verify-schema-drift.sh`
3. `pnpm db:generate`
4. `pnpm generate:api`
5. Remove the compat entries from `http-map.ts`.
6. `verify-phase3.sh`

### Acceptance criteria
- Migration applied.
- Drift gate green.
- No function in `functions.sql` references a dropped table, column or enum value (grep check in 5.4).

---

## Phase 5.4: Code deletion sweep

**Status:** IMPLEMENTED on branch; migration applied to the replica only. Result, exceptions and the clean sweep: `runbook.md` § Phase 5.4.

### Objective
Zero legacy identifiers outside `docs/new/` and migration history.

### Tasks
1. **Delete** every file listed under "Removal" in Stages 2–3 that still exists. Expected remaining candidates:
   - `packages/api/src/leads.ts`
   - `apps/portal/components/call-center/` (folder)
   - `apps/portal/components/leads/` (folder)
   - legacy cron route files
2. **Grep sweep** (must return nothing outside allowed paths):
   ```bash
   rg -n -i "\blead(s)?\b|LeadStatus|LeadSource|ContactAttempt|contact_attempt|PropertyRequest|property_request|call_center_agent|callCenter|call-center|direct_owner|owning_advisor|assigned_advisor|CustomerIdentity|customer_identit|\bcallback(s)?\b|offer_advisor_action|adopt_guest|submit_lead|request_showing|resolve_offer_advisor|status_v2|outcome_v2" \
     packages apps marketplace-app/src partner-app/src infra/postgres/extracted \
     -g '!**/migrations/**' -g '!**/node_modules/**' -g '!**/*.generated.ts'
   ```
   - Allowed hits:
     - `marketplace-app/db/` and `partner-app/db/` (historical logs);
     - the deprecated `AuditAction` values in `schema.prisma` and the `trg_audit_legacy_actions` body;
     - `legacy_record_map` / `legacy_crm_archive` source-table strings in the backfill script, `get_legacy_record`, and the legacy-URL redirect (Stage 3.1).
   - Every other hit is either renamed or deleted. "Callback" in the unrelated OAuth sense (`auth/callback`) is allowed; list such exceptions in `runbook.md`.
3. **Unused export / import check:**
   - `pnpm lint` with `no-unused-vars`;
   - `pnpm dlx ts-prune` (or equivalent) on `packages/api` and `apps/portal`;
   - delete what it reports that belongs to this domain.
4. **Tests:** delete the obsolete tests named in Stage 2. Confirm `pnpm test` shows no skipped or orphaned suites.
5. **i18n:** remove lead / call-request / property-request / case keys from portal, marketplace and partner catalogs.
6. **Seed:** update `packages/database/prisma/seed*.ts`:
   - no leads or contact attempts;
   - optionally seed one customer + requirement + advisor assignment for dev;
   - the `intake_agent` role.
7. **Realtime:** confirm only `requirements:<id>`, `notifications:<id>` and `verifications:all` topics remain in `authorize.ts` and the triggers.

### Acceptance criteria
- Grep sweep clean (attach output to `runbook.md`).
- `pnpm type-check`, `pnpm lint`, `pnpm test` green.
- Both mobile apps green.

---

## Phase 5.5: Documentation cleanup

**Status:** DONE 2026-10-08. Record and the three deviations: `runbook.md` § Phase 5.5.

### Tasks
1. **Update `CLAUDE.md`:**
   - role hierarchy (`intake_agent`, no `direct_owner`);
   - the domain section (Customer / Requirement / Inquiry / Showing / Offer / Deal, the SQL-core + guard-trigger rule, "never write status directly");
   - remove call-center/lead references;
   - update the `@Gezalink/api` export description (`domain/*`, `actions/*`).
2. **Add `docs/architecture/workflow.md`:** the final as-built domain doc. Sources: README §1 of this plan, the transition tables, the RBAC matrix. It becomes the canonical reference.
3. **Mark superseded**, with a header pointing to `docs/architecture/workflow.md`; do not delete history:
   - `docs/crm/*.md`
   - `docs/crm_domain_architecture_third_order_review_sep23.md`
   - `docs/advisor-role-implementation-plan.md`
   - `docs/advisor/sep_25_implementationplan.md`
   - `docs/callcenter/sep_25_implementationplan.md`
   - `docs/call_center_audit_sep_22.md`
   - `docs/managed-offer-*.md`
4. Update `marketplace-app/db/README.md` and `partner-app/db/README.md` with the new SQL files, and mark the legacy-table SQL files as historical.
5. Update this plan's README status line and each stage's status.
6. Update the memory index entries that mention leads/advisor-module status, if they still apply.

### Acceptance criteria
- A new engineer can read `docs/architecture/workflow.md` and find no reference to a removed concept.
- `CLAUDE.md` matches the code.

---

## Stage 5 summary

| | |
|---|---|
| **CREATE** | `docs/architecture/workflow.md`, final backfill report, contract migration |
| **MODIFY** | Role data, renamed tables/enums, tightened NOT NULLs/CHECKs, guard triggers re-pointed, `CLAUDE.md`, seed, i18n |
| **MIGRATE** | Final backfill delta + final archive snapshot (history preserved, no orphans); role rows. `audit_logs` is **not** rewritten. |
| **REMOVE** | 8 tables (the permanent `legacy_record_map` / `legacy_crm_archive` stay), 8+ enums (plus the 3 replaced enums' old versions and 2 `UserRole` values), 13 columns, 7 SQL functions + 2 compat RPCs, all remaining legacy code / tests / i18n / docs references |
