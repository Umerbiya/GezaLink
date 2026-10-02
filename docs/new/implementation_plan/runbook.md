# Workflow Rewrite: Operational Runbook

Running log of backups, environment facts and decisions for the rewrite in
`docs/new/implementation_plan/`. Append; do not rewrite history.

---

## Phase 1.0: Preconditions and safety (completed 2026-10-02)

### 1. Working tree and branch

- The uncommitted tree on `portal-audit-fixes` was committed there, by user decision, in
  logical commits `fb419e3`…`7fee4a1` (hygiene, database/infra, shared packages,
  portal, mobile apps, docs). It included the then-untracked RBAC file
  `apps/portal/lib/route-rules.ts` and three Prisma migrations.
- `.gitignore` again ignores `.open-next/` and `.wrangler/` (~190 MB of stale
  Cloudflare build output under `apps/portal/` that the in-progress `.gitignore`
  edit had un-ignored).
- Working branch **`workflow-rewrite`** created from `portal-audit-fixes` @ `7fee4a1`.
  Not pushed.

### 2. Production backup

Production is still the Supabase project (`aws-0-eu-west-1.pooler.supabase.com`);
the VPS cutover has not happened.

| | |
|---|---|
| Taken | 2026-10-02 04:56:52–04:59 UTC, before any Stage 1 migration |
| Command | `pg_dump "$DIRECT_URL" -Fc --no-owner --no-acl` (postgres:17 container, pg_dump 17.11), whole database |
| File | `~/gezalink-backups/20261002T045652Z/gezalink-prod-full.dump` (outside the repo; dir `0700`, file `0600`) |
| Size | 1,051,336 bytes |
| sha256 | `0ec4fee5b901ac43286fe921a877e7b72d95ecd7e90db0530e03f9ea1a5746ea` (also in `gezalink-prod-full.dump.sha256` beside it) |

**Restore verification (same day).** Checksum verified, then `pg_restore --no-owner
--no-privileges` into a scratch database `gezalink_restore_check` on the self-hosted
replica server (`gezalink-selfhost-postgres`, PostgreSQL 17.11, port 55433):

- 11 restore errors, all from Supabase-only extensions that the self-hosted target
  deliberately lacks: `pg_cron` (and its `cron.*` objects), `pg_net`, `supabase_vault`.
  `cron.job` is empty on production (unscheduled 2026-09-30), so nothing is lost.
- **60 / 60** public tables: row count identical to the fresh
  `infra/postgres/extracted/table-rowcounts.txt`.
- **114 / 114** public functions present (matches `functions-index.txt`).
- `auth.users`: 23 rows.
- The scratch database was dropped afterwards so no second PII copy remains.

To restore for real into a Supabase project, use the same file with `pg_restore`; there
the three extensions exist.

### 3. Re-extraction (2026-10-02 04:59 UTC)

`infra/scripts/extract-live-sql.sh` re-run. **No schema change since 2026-09-28**:
`live-schema.sql` differs only in pg_dump's random `\restrict` token. `cron-jobs.txt`
lost the dead `showing-reminder-15min` row (expected; phase-9-findings §1).

Row-count deltas vs. `workflow_diagnosis.md` §1.2:

| Table | §1.2 | Now | Note |
|---|---|---|---|
| offers | 2 | **3** | Backfill step 8 handles 3 rows |
| offer_events | 6 | 7 | |
| lister_verification_tasks | 0 | **1** | Backfill step 12 handles 1 row |
| audit_logs | 71 | 74 | |
| in_app_notifications / notification_logs | 102 / 110 | 105 / 111 | |
| leads, contact_attempts, property_requests, callbacks, customer_identities, customer_contact_points, offer_advisor_actions, lead_submission_log | 6, 27, 0, 0, 0, 0, 0, 1 | unchanged | |

**CRM row counts have not grown, so D9 (clean replacement) stands for Phase 1.8.**
Re-check before the Stage 2 backfill run.

### 4. Decisions

| # | Decision | Status |
|---|---|---|
| D1 | Brokerage workflow (Customer → Requirement → Intake → Advisor) applies only to GezaLink-mediated interactions; a direct-tier phone reveal creates no customer or inquiry | **Decided 2026-10-02: default stands (yes).** The user delegated the choice; the default was kept because it preserves the anti-leakage tier model and has no Stage 1 schema impact |
| D2 | Remove web-only direct-tier "Schedule viewing" self-booking (`schedule-viewing-sheet.tsx`, `public/showings.ts#requestShowing`, SQL `request_showing`) | **Decided 2026-10-02: default stands (remove).** The user delegated the choice; removal was kept because it is the last caller of the old dispatch pipeline and has no mobile equivalent |
| D6 | Advisor may book and physically execute showings | Decided by user 2026-10-02 (already in diagnosis) |
| D10 | Agreement: advisor captures, designated closer finalizes (option B) | Decided 2026-10-02 (already in diagnosis) |
| D10-legal | Witness wording on the paper form | Open, but no system impact (counsel check) |

### 5. Environment facts for Stage 1

- **Unapplied migrations on production.** Three committed migrations are absent from
  production `_prisma_migrations`: `20260928120000_better_auth_identity`,
  `20260929120000_realtime_notify_triggers` and
  `20261002120000_drop_direct_owner_enum_value`. Live `UserRole` still contains
  `direct_owner`. They belong to the REST-API migration (VPS target). **A blanket
  `prisma migrate deploy` against production would apply them together with Stage 1's
  first migration.** Apply Stage 1 migrations to production individually (`psql -f`
  plus `prisma migrate resolve --applied <name>`), or settle those three first, and
  decide which with the user before Phase 1.1 goes to production.
- Local `pg_dump`/`pg_restore` are 16; the server is 17. Use the `postgres:17` container
  (the scripts already do).
- Self-hosted replica: `gezalink-selfhost-postgres` on `localhost:55433`, superuser URL
  `postgres://postgres:devpassword@localhost:55433/gezalink`.
