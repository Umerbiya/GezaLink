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

---

## Phase 1.1: Enums and role additions (2026-10-02)

Migration `packages/database/prisma/migrations/20261002130000_workflow_enums/`:
5 `ADD VALUE` (`UserRole` +`intake_agent`; `AuditAction` +`showing_executor_changed`,
+`requirement_status_changed`; `AgreementCodeStatus` +`bound_to_agreement`;
`AgreementEventType` +`code_bound`) and **19** `CREATE TYPE` (stage-1.md's summary row
says "14 enums"; the phase's own list has 19 and is authoritative). No column uses any
of them yet.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` | No new type name exists; no added label exists; both `BEFORE` anchors exist |
| Self-hosted replica (`:55433`) | Applied with `psql --single-transaction -v ON_ERROR_STOP=1` (5 `ALTER TYPE`, 19 `CREATE TYPE`), then `prisma migrate resolve --applied 20261002130000_workflow_enums` |
| Replica vs. `schema.prisma` | `prisma migrate diff` shows no enum drift; the only delta beyond `accepted-drift.sql` is `DROP TABLE job_outbox` (self-host-only table, expected) |
| `schema.prisma` + `pnpm db:generate` | Done. `call-disposition.ts` now type-binds to the Prisma `CallDisposition` enum |
| `pnpm type-check`, `pnpm test` | Green |
| Production | **Not applied** (needs the user's go-ahead; see below) |

**Drift gate on production, before applying 1.1.** Part B's delta vs. the baseline is
exactly this migration (19 `CreateEnum`, 3 `AlterEnum`) **plus** the three pre-existing
unapplied migrations from §5 (`ba_*` tables; the `UserRole` rebuild, into which Prisma
folds `intake_agent`). Part C fails on the same three. So `verify-schema-drift.sh`
cannot go green from 1.1 alone. Before or alongside it, the three REST-API migrations
need to be settled (applied, or the baseline re-accepted deliberately).

Production apply of 1.1 alone, when approved:

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002130000_workflow_enums/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002130000_workflow_enums)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

---

## Phase 1.2: Customer (2026-10-02)

Migration `packages/database/prisma/migrations/20261002140000_workflow_customers/`:
tables `customers` and `customer_contacts` exactly as stage-1.md §1.2, with every
constraint named (`fk_customer_profile`, `fk_customer_merged_into`,
`fk_customer_created_by`, `fk_customer_contact_customer`, `uq_customer_profile`,
`uq_customer_contact_kind_value`, `uq_customer_primary_contact`,
`ix_customer_contacts_customer`, the three `ck_customer_*` and three contact `ck_*`).
RLS enabled with no policy; `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`;
`service_role` gets DML (same block as the `ba_*` tables). FKs to `profiles` are
`ON UPDATE CASCADE` like the rest of the schema; the self-merge FK is
`NO ACTION`/`NO ACTION`.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` | Neither table nor any constraint/index name exists; `PreferredLanguage` and `CustomerContactChannel` exist |
| Self-hosted replica (`:55433`) | Applied with `psql --single-transaction -v ON_ERROR_STOP=1`, then `prisma migrate resolve --applied 20261002140000_workflow_customers` |
| Replica vs. `schema.prisma` | `prisma migrate diff` = `accepted-drift.sql` + `DROP TABLE job_outbox` only (self-host-only, as in 1.1). No drift from the new models; the CHECKs and the partial unique index are not modelled and Prisma does not try to drop them |
| `schema.prisma` + `pnpm db:generate` | Models `Customer`, `CustomerContact`; `Profile.customer` (`"CustomerProfile"`) and `Profile.customers_created` (`"CustomerCreatedBy"`, required by Prisma for the second FK) |
| `pnpm type-check`, `pnpm test` | Green |
| Production | **Not applied** (same go-ahead and same drift-gate caveat as 1.1) |

**Acceptance check on the replica (rolled-back transaction).** `+251911223344` inserted
under customer A, then again under customer B (as WhatsApp) → `uq_customer_contact_kind_value`.
Also verified: `0911223344` → `ck_phone_normalized`; `Foo@x.com` → `ck_email_normalized`;
WhatsApp on telegram → `ck_whatsapp_is_phone`; two primary phones → `uq_customer_primary_contact`;
blocked without reason, merged while active, self-merge → the three `ck_customer_*`; deleting a
merge target → `fk_customer_merged_into`; `SET ROLE authenticated` / `anon` → `permission denied`;
`service_role` reads. 0 policies, RLS on for both tables.

**Not mirrored into `marketplace-app/db` / `partner-app/db`.** This phase adds no
consumer- or broker-facing SQL (no function, no view; the tables are deny-all). The
consumer RPCs that touch customers are mirrored when they land (Stage 2).

**Open for Phase 1.7: the phone normalizer reference is wrong in stage-1.md.**
`core-sdk` `normalizeMsisdn` returns `2519XXXXXXXX` (SMS gateway form, no `+`, no
validation). The stored form, `ck_phone_normalized`, and `profiles.phone_number` are
`+251XXXXXXXXX`, produced by `packages/api/src/public/auth-core.ts` `normalizePhone`.
`_normalize_phone` and its fixture test must target that output (Ethiopian numbers
only; `normalizePhone` also accepts foreign `+E.164`, which the CHECK rejects, so the
SQL function should return null for those).

Production apply of 1.2, when approved (after 1.1):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002140000_workflow_customers/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002140000_workflow_customers)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

---

## Phase 1.3: Requirement, shortlist, advisor history (2026-10-02)

Migration `packages/database/prisma/migrations/20261002150000_workflow_requirements/`:
tables `property_requirements`, `requirement_areas`, `requirement_advisor_events` and
`requirement_listings` exactly as stage-1.md §1.3, with every constraint named
(`fk_req_*`, `fk_req_area_*`, `fk_req_adv_event_*`, `fk_req_listing_*`,
`uq_requirement_id_customer`, `uq_req_fulfilled_deal`, `uq_requirement_listing`, the
eight `ck_req_*`, `ck_manual_reassign_note`, the four `ix_req_*` plus
`ix_req_adv_events` and `ix_req_listings_listing`). Same deny-all RBAC block as 1.2.
Delete actions are exactly the spec's (`city_id` has none, so `NO ACTION`); FKs to
existing tables add `ON UPDATE CASCADE` like 1.2; the self-merge FK is
`NO ACTION`/`NO ACTION`. `fulfilled_deal_id` is UNIQUE now; its FK to
`listing_transactions` is Phase 1.5's `fk_req_fulfilled_deal`.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` | No table, constraint or index name exists; `ListingPurpose`/`PropertyType` exist; criteria column types match `property_requests` (verbatim copy in 1.8) |
| Self-hosted replica (`:55433`) | Applied with `psql --single-transaction -v ON_ERROR_STOP=1`, then `prisma migrate resolve --applied 20261002150000_workflow_requirements` |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox` only. `property_types` (`NOT NULL DEFAULT '{}'`) round-trips as `PropertyType[] @default([])` |
| `schema.prisma` + `pnpm db:generate` | Models `PropertyRequirement`, `RequirementArea`, `RequirementAdvisorEvent`, `RequirementListing`; back-relations on `Customer`, `City`, `SubCity` (`"RequirementPrimarySubCity"` + `requirement_areas`), `Listing`, and eight on `Profile` |
| `pnpm type-check`, `pnpm test` | Green |
| Production | **Not applied** (same go-ahead and drift-gate caveat as 1.1) |

**Acceptance check on the replica (rolled-back transaction, fixture city/sub-city/listing).**
`status='active'` with a null advisor → `ck_req_owner_when_live`; `uq_requirement_id_customer`
exists, and a scratch child table with a composite FK onto it accepts
`(requirement, its customer)` and rejects `(requirement, other customer)`. Also verified:
`ck_req_purpose_when_live`, `ck_req_fulfilled_has_deal`, `ck_req_closed_fields` (both
directions), `ck_req_cancel_reason`, `ck_req_other_needs_note`, `ck_req_merged`,
`ck_req_budget`, `city_id` NOT NULL, `fk_req_customer` (RESTRICT), `fk_req_current_advisor`
(RESTRICT on deleting the owning advisor), `ck_manual_reassign_note`,
`uq_requirement_listing`, `uq_req_fulfilled_deal`; `authenticated`/`anon` → `permission
denied`; `service_role` reads all four. RLS on, 0 policies. Replica left with 0 rows.

**Not mirrored into `marketplace-app/db` / `partner-app/db`**, for the same reason as 1.2:
no function or view, deny-all tables.

Production apply of 1.3, when approved (after 1.1 and 1.2):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002150000_workflow_requirements/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002150000_workflow_requirements)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

---

## Phase 1.4: Inquiry, activity, follow-up (2026-10-02)

Migration `packages/database/prisma/migrations/20261002160000_workflow_inquiries_activities/`:
tables `inquiries`, `activities` and `follow_ups` as in stage-1.md §1.4, with every
constraint named (`fk_inquiry_*`, `fk_activity_*`, `fk_follow_up_*`, the four `ck_inquiry_*`
from the spec, the three `ck_activity_*`, the three `ck_follow_up_*`, the six `ix_inquiries_*`
(`ix_inquiries_open` is partial), the four `ix_activities_*` (DESC where the spec says) and
the two `ix_follow_ups_*`). Same deny-all RBAC block as 1.2/1.3. FKs to existing tables are
`ON UPDATE CASCADE`. The composite requirement FKs on `inquiries`/`activities` use the
column-list form `ON DELETE SET NULL (requirement_id)` (PG 15+; production is 17.6).

**Two deliberate deviations from the spec**, both recorded in stage-1.md §1.4:

1. **Added `ck_inquiry_requirement_has_customer`** (`requirement_id IS NULL OR customer_id IS NOT NULL`).
   With `MATCH SIMPLE`, a NULL `customer_id` skips the composite FK.
2. **`fk_follow_up_inquiry` is CASCADE, not SET NULL.** SET NULL would always violate
   `ck_follow_up_one_context`.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` | None of the three table names, or any constraint/index name, exists. `listings`, `customers`, `profiles`, `saved_searches`, `offers`, `showing_requests` have uuid PKs; the enums come from 1.1; `uq_requirement_id_customer` from 1.3 |
| Self-hosted replica (`:55433`) | Applied with `psql --single-transaction -v ON_ERROR_STOP=1`, then `prisma migrate resolve --applied 20261002160000_workflow_inquiries_activities` |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox` only. The column list on `SET NULL (requirement_id)` is invisible to Prisma (it sees `SetNull`), so no drift |
| `schema.prisma` + `pnpm db:generate` | Models `Inquiry`, `Activity`, `FollowUp`. Back-relations on `Customer`, `PropertyRequirement`, `Listing`, `SavedSearch`, `Offer`, `ShowingRequest`, and five on `Profile`. One expected `prisma validate` **warning**: `Activity.requirement` is `onDelete: SetNull` over a required `customer_id`. The DB nulls only `requirement_id`, which Prisma cannot express |
| `pnpm type-check`, `pnpm test` | Green |
| Production | **Not applied** (same go-ahead and drift-gate caveat as 1.1) |

**Acceptance check on the replica** (rolled-back transaction; fixture profile, city,
sub-city, listing and offer, since the replica holds no data). Both or neither context →
`ck_follow_up_one_context`. An activity, inquiry or follow-up whose requirement belongs to
another customer → `fk_activity_requirement` / `fk_inquiry_requirement` / `fk_follow_up_requirement`.
An inquiry with a requirement but no customer → `ck_inquiry_requirement_has_customer`.
Also verified: `ck_inquiry_handled` (both directions), `ck_inquiry_linked`,
`ck_inquiry_listing_channels` (`contact_property` and `send_offer`), `ck_inquiry_unreachable_note`,
`ck_activity_call_disposition`, `ck_activity_outreach_offer`, `ck_activity_legacy_body`,
`ck_follow_up_other_note`, `ck_follow_up_terminal` (both directions). `anon`/`authenticated`
→ `permission denied`; `service_role` reads all three. RLS on, 0 policies.
Delete actions: deleting a requirement nulls only `requirement_id` on its inquiry and
activity (the customer link stays) and cascades its follow-up. Deleting an inquiry
cascades its follow-up and nulls `activities.inquiry_id`. A guest dial tap (no customer,
listing set) inserts. The replica is left with 0 rows.

**Not mirrored into `marketplace-app/db` / `partner-app/db`**, for the same reason as 1.2:
no function or view, deny-all tables.

Production apply of 1.4, when approved (after 1.1–1.3):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002160000_workflow_inquiries_activities/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002160000_workflow_inquiries_activities)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

---

## Phase 1.5: Offer / showing / agreement / deal reshape (2026-10-02)

Migration `packages/database/prisma/migrations/20261002170000_workflow_offer_showing_deal_reshape/`:
additive and nullable, exactly the columns of stage-1.md §1.5:

- `offers`: `customer_id`, `requirement_id`, `status_v2`, `close_reason`; constraints `fk_offer_customer`, `fk_offer_requirement`
  (composite), `uq_offer_id_listing`, `uq_offer_one_open_per_customer_listing` (partial), `ix_offers_requirement`.
- `showing_requests`: `customer_id`, `requirement_id`, `requested_by_id`, `status_v2`, `outcome_v2`, `cancel_reason`,
  `executed_by_id`; constraints `fk_showing_customer`, `fk_showing_requirement` (composite), `fk_showing_requested_by`,
  `fk_showing_executed_by`, `ix_showings_requirement`, `ix_showings_executed_by`.
- `agreements`: `offer_id`, with `fk_agreement_offer` and `ix_agreements_offer`.
- `agreement_codes`: `bound_at`, `bound_by_id` (`fk_agreement_code_bound_by`), plus `ck_code_bound`.
- `listing_transactions`: `fk_deal_offer_listing` `(offer_id, listing_id) → offers(id, listing_id)`, kept beside the
  existing `fk_listing_transaction_offer`. `listing_transactions_listing_id_key` stays until Phase 2.8.
- `property_requirements`: `fk_req_fulfilled_deal`, deferred from 1.3.
- `lister_verification_tasks`: `requirement_id` (`fk_lister_verification_requirement`, SET NULL).

Delete actions are exactly the spec's. FKs are `ON UPDATE CASCADE` as in 1.2–1.4, with one exception below.

**Deviations from the spec**, both recorded in stage-1.md §1.5:

1. **Added `ck_offer_requirement_has_customer` / `ck_showing_requirement_has_customer`.** This is the 1.4 `MATCH SIMPLE`
   hole: `customer_id` is nullable during expand.
2. **`fk_deal_offer_listing` is `ON UPDATE NO ACTION`.** A cascade would rewrite a closed deal's `listing_id`.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` | No added column or constraint/index name exists; target types from 1.1. Of the six tables, only `offers` has a client-role policy (`offers_participant_select`). Its participants can therefore read the four new columns: two opaque uuids into deny-all tables, plus `status_v2`/`close_reason`. No live function returns these tables' row types |
| Checked against production **data** (read-only) | The 1 `listing_transactions` row has `offer_id` NULL, so the composite FK skips it. 0 `agreement_codes`, so `ck_code_bound` holds. All other new columns start NULL. Every constraint validates on apply |
| Old writers vs. new constraints | `ck_code_bound`: both consume paths (SQL `close_broker_deal`, `agreements.ts`) set status and `agreement_id` together. Allocate and void never set `agreement_id`, and void refuses consumed codes. `fk_deal_offer_listing`: `close_broker_deal` picks the offer by the deal's listing. `closeListingDeal` either does the same or uses the lead-linked offer, after rejecting a lead on another listing; every `offers.lead_id` writer links a lead on the offer's own listing |
| Self-hosted replica (`:55433`) | Applied with `psql --single-transaction -v ON_ERROR_STOP=1` (20 `ALTER TABLE`, 5 `CREATE INDEX`, 4 `COMMENT`), then `prisma migrate resolve --applied 20261002170000_workflow_offer_showing_deal_reshape` |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox` only |
| `schema.prisma` + `pnpm db:generate` | New fields on `Offer`, `ShowingRequest`, `Agreement`, `AgreementCode`, `ListerVerificationTask`, `PropertyRequirement.fulfilled_deal`. Back-relations on `Customer`, `PropertyRequirement`, `ListingTransaction.fulfilled_requirement`, `Offer.agreements`, and three on `Profile`. The existing Offer↔Deal relation is now named `"DealOffer"`, because a second one (`"DealOfferOnListing"`, `ListingTransaction.offer_on_listing` / `Offer.deals_on_listing`) models `fk_deal_offer_listing`. The rename is Prisma-only, with no DB or field-name change. `prisma validate`: only the known 1.4 warning |
| `pnpm type-check`, `pnpm test`, `infra/scripts/verify-phase3.sh`, `pnpm generate:api` | Green; Phase 3 gate OPEN with 0 FAIL; `generate:api` produces no diff |
| Production | **Not applied** (same go-ahead and drift-gate caveat as 1.1) |

**Acceptance check on the replica** (rolled-back transaction with fixture profiles, city, sub-city, two listings, two
customers, two requirements; 28/28 PASS).

- **The spec's acceptance criterion:** an offer whose requirement belongs to another customer → `fk_offer_requirement`.
  With `customer_id` NULL → `ck_offer_requirement_has_customer`.
- Legacy-shaped offer, showing and offer-less deal inserts still succeed.
- `uq_offer_one_open_per_customer_listing`; `fk_showing_requirement`; `ck_showing_requirement_has_customer`; `fk_agreement_offer`.
- `fk_deal_offer_listing` fires both when a deal names an offer on another listing and when the offer's listing is changed under a deal.
- `fk_req_fulfilled_deal` fires both on a bogus deal and on deleting a fulfilling deal.
- RESTRICT on deleting a requirement with an offer; `fk_lister_verification_requirement`.
- `ck_code_bound`:
  - agreement without bound status, and bound status without agreement, are both rejected;
  - voiding a bound code and un-setting the agreement on a consumed code are both rejected;
  - allocate → bind → consume succeeds, and today's one-step consume succeeds.
- The replica is left with 0 rows.

**Not mirrored into `marketplace-app/db` / `partner-app/db`:** no function or view. The mobile apps now reach `offers` through `apps/api`.

Production apply of 1.5, when approved (after 1.1–1.4):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002170000_workflow_offer_showing_deal_reshape/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002170000_workflow_offer_showing_deal_reshape)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

Re-run the read-only data check from this section right before the apply. Production has live offers and deals, and a
deal created since 2026-10-02 whose offer is on another listing would fail `fk_deal_offer_listing` validation.

---

## Phase 1.6: Transition guards and integrity triggers (2026-10-02)

Migration `packages/database/prisma/migrations/20261002180000_workflow_transition_guards/`:

- **`workflow_transitions`**: seeded with exactly stage-1.md's 39 edges (requirement 13, offer 13, showing 7, customer 6).
  - A `DO` block casts every seeded label to its enum, so a typo aborts the migration.
  - RLS is on with no policy; `service_role` has **SELECT only**.
  - Prisma model `WorkflowTransition`.
- **The guard.** One function, `fn_guard_status_transition`, attached as four triggers:
  - `trg_requirement_transition_guard`
  - `trg_offer_transition_guard` (on `status_v2`)
  - `trg_showing_transition_guard` (on `status_v2`)
  - `trg_customer_transition_guard`
- **Other triggers:**
  - `trg_showing_executor_rules` + `trg_showing_executor_audit` (AFTER);
  - `trg_requirement_touch_{activity,inquiry,showing,offer_event}`;
  - `trg_audit_legacy_actions` (**created disabled**);
  - `trg_agreement_rules`;
  - `trg_customer_merged_readonly_{requirement,inquiry,offer}`;
  - `trg_customer_blocked_{requirement,offer}`.
- **Function properties.** The trigger functions use the live `fn_` prefix. They are `SECURITY DEFINER`, `search_path = public`, owned by `gezalink_owner` where it exists, with EXECUTE revoked from everyone.
- **New error codes:** `illegal_transition`, `executor_frozen`, `executed_by_mismatch`, `executed_by_frozen`, `agreement_frozen_field`, `customer_merged`, `customer_blocked`, and `legacy_audit_action` (from Stage 2).

**Deviations and precisions** are recorded in stage-1.md §1.6 ("Corrections made while implementing 1.6") and in the migration header.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` | No table, trigger or function name exists. The only existing trigger on the touched tables is `trg_showings_geo`. `showing_executor_changed` comes from 1.1. The legacy-action regex matches exactly the 17 CRM `AuditAction` labels |
| Old writers vs. new triggers | Old code writes the **legacy** `offers.status` / `showing_requests.status`, never `status_v2`. `assigned_rep_id` is written only on INSERT (`scheduling.ts`, `subcity-field.ts`). Nothing writes the new tables yet. **One intended change:** a *different* actor re-saving an existing `client_draft_id` now gets `agreement_frozen_field` (the §6 item 12 hijack) |
| Self-hosted replica (`:55433`) | Applied with `psql --single-transaction -v ON_ERROR_STOP=1`, then `prisma migrate resolve --applied` **with `DIRECT_URL` set explicitly to the replica** (see the incident below) |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox` only |
| `pnpm db:generate`, `pnpm type-check`, `pnpm test` | Green. `prisma validate` gives only the known 1.4 warning |
| `transition-guards.db.test.ts` (23) + `integrity-triggers.db.test.ts` (21) | **44 / 44 green** on the replica. The transition matrix is exhaustive over `pg_enum`. The raw `prisma.$executeRaw` and the Prisma model update both raise `illegal_transition` |
| Mutation check | With `trg_agreement_rules` and `trg_requirement_touch_showing` disabled, 3 tests went red. Both were re-enabled |
| Legacy-audit trigger, enabled path (superuser, rolled back) | `lead_closed` and `callback_missed` → `legacy_audit_action`; `deal_closed` inserts |
| `infra/scripts/verify-phase3.sh` | Gate **OPEN**. It now also runs the `*.db.test.ts` suites and asserts they ran (44) with 0 skipped. `@Gezalink/api` has 9 other tests that legitimately skip, so a package-wide zero-skip check would be wrong |
| `pnpm generate:api` | No diff |
| Replica afterwards | 0 rows in every touched table (all tests run in rolled-back transactions) |
| Production | **Not applied** (same go-ahead and drift-gate caveat as 1.1) |

**Flaky test seen once.** One full `api-server` run (1 of 9) failed `claim-isolation.test.ts` (200 parallel `auth.uid()` reads). The other 8 runs, 4 isolated runs and the final gate run were green. That test reads no table, trigger or function this phase adds. It was not reproduced, so its cause is unknown.

**Not mirrored into `marketplace-app/db` / `partner-app/db`:** no consumer- or broker-callable function or view, only triggers.

**Incident: `prisma migrate resolve` hit production.**

- **What happened.** `prisma.config.ts` loads the **root** `.env`, whose `DIRECT_URL` is the production Supabase pooler; `packages/database/.env` is not read. Running `pnpm exec prisma migrate resolve --applied 20261002180000_workflow_transition_guards` without `DIRECT_URL` set in the shell therefore wrote that row into **production** `_prisma_migrations`.
  - The row had `applied_steps_count = 0`. No DDL ran: `workflow_transitions` did not exist there.
- **Fix.** Found immediately. That single row was deleted by its id the same minute, in a transaction that asserted no `202610%` row remained.
- **Production is back to its prior state:** 55 rows, latest `20260925170000_advisor_case_workspace`.
- **Rule from now on:** every replica-side prisma command gets `DIRECT_URL="postgres://postgres:devpassword@localhost:55433/gezalink"` inline, and its "Datasource … at" line is checked before trusting the output.

Production apply of 1.6, when approved (after 1.1–1.5):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002180000_workflow_transition_guards/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002180000_workflow_transition_guards)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

After the production apply, re-extraction adds the eight `fn_*` trigger functions to `functions.sql` / `functions-index.txt`. Confirm that `pnpm generate:api` still produces no diff. They return `trigger` and are not in `http-map.ts`, so none should be routed.

---

## Phase 1.7: SQL core functions (2026-10-02)

Migration `packages/database/prisma/migrations/20261002190000_workflow_sql_core/`:

- **The 18 functions of stage-1.md §1.7**, plus `_transition_customer` (the sanctioned customer writer that 1.6 asked for) and six internal helpers: `_profile_active`, `_active_advisor`, `_customer_survivor`, `_profile_verified_contacts`, `_assignment_chain` and `_requirement_terminal_cascade`.
  - All are `SECURITY DEFINER`, `search_path = public`, owned by `gezalink_owner` where it exists.
  - EXECUTE is revoked from `PUBLIC`/`anon`/`authenticated` and granted to `service_role` only.
  - A closing `DO` block asserts that the 18 exist.
  - None is in `http-map.ts`.
- **`AuditAction`** gains `customer_merge_review` and `customer_status_changed`. Both are added to `schema.prisma`.
- **Core-sdk** gains `normalizeEthiopianPhone`, the parity reference for `_normalize_phone`, and the shared fixture `packages/core-sdk/src/__fixtures__/msisdn.json` (40 cases). This resolves the 1.2 open item: the reference is **not** `normalizeMsisdn`.

**Deviations and precisions** (12) are in the migration header and in stage-1.md §1.7 "Corrections made while implementing 1.7". Three of them change what Stage 2 has to do:

1. **`_actor_customer` raises `not_a_customer`** for a profile with no customer. Consumer RPCs that create work must call `_find_or_create_customer(auth.uid(), …)`.
2. **Phase 2.9's terminal cascade already runs inside `_transition_requirement`.**
   - It works on `status_v2` only.
   - It is skipped under `gezalink.backfill = 'on'`.
   - Legacy `status` mirroring is still Stage 2.7's decision.
3. **`_transition_showing` stamps `executed_by_id` on the start transition.** `start_broker_showing` (2.6) must not set it separately: the 1.6 trigger would reject that.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` / `functions.sql` | No function name exists. The live `_require_scheduler`, `_require_call_center_agent`, `resolve_offer_advisor` and `adopt_guest_activity` are left in place (Stages 2/5 delete them). The notification template ids the cascade uses already exist |
| Self-hosted replica (`:55433`) | Dry run in a rolled-back transaction, then applied with `psql --single-transaction -v ON_ERROR_STOP=1`. Then `prisma migrate resolve --applied 20261002190000_workflow_sql_core`, run with `DIRECT_URL` **and** `DATABASE_URL` set inline to the replica; the output confirmed "at localhost:55433" |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox` only |
| `pnpm db:generate`, `pnpm type-check`, `pnpm test` | Green (9/9 turbo tasks each) |
| `*.db.test.ts` on the replica | **117 / 117**. New: `sql-core` 32, `showing-executor` 14, `agreement-authority` 9, `designated-closer` 18. Existing: 1.6's 44 |
| Mutation check | Two mutations made 5 tests go red: `_require_agreement_capturer` admitting anyone, and `_executor_candidates` ignoring advisor status. Both definitions were restored from `pg_get_functiondef` and verified identical by md5; the suites went green again |
| `infra/scripts/verify-phase3.sh` | First run **CLOSED** on `claim-isolation.test.ts` alone (`Transaction API error: Unable to start a transaction in the given time`): the 1.6 flake. 4 full `api-server` runs: 2 red, 2 green; 6 isolated runs: all green. It reads only `auth.uid()`, and this phase touches nothing in `apps/api`. The second gate run was **OPEN**, with 117 database tests run and 0 skipped |
| `pnpm generate:api` | No diff |
| Replica afterwards | 0 customers. The 1 pre-existing profile only. Nothing left by the committing suites (`designated-closer` and the 20-session concurrency test clean up after themselves) |
| Production | **Not applied** (same go-ahead and drift-gate caveat as 1.1) |

**Production ordering.** `_link_customer_profile`, and through it `_find_or_create_customer` with a profile and `_actor_customer`, reads `public.ba_user`. That table comes from `20260928120000_better_auth_identity`, which production does not have yet (§Phase 1.0, item 5). The functions are plpgsql, so the migration applies without it, but those calls would fail at run time. Settle that migration before any Stage 2 code calls them.

**The `claim-isolation` flake needs its own look.** It now shows up in about half of full-suite runs. The cause is Prisma's interactive-transaction `maxWait` under 200 parallel `withUser()` calls while the other api-server files share the replica, not authorization. It is out of scope here, but it makes the Phase 3 gate unreliable.

**Not mirrored into `marketplace-app/db` / `partner-app/db`.** No consumer- or broker-callable function was added: everything is `service_role`-only. The Stage 2 RPCs that call these functions get mirrored when they land.

Production apply of 1.7, when approved (after 1.1–1.6, and after `ba_user` exists there):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002190000_workflow_sql_core/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002190000_workflow_sql_core)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

After that, re-extraction adds 25 functions to `functions.sql` / `functions-index.txt`. Confirm that `pnpm generate:api` still produces no diff: none is in `http-map.ts`.

---

## Phase 1.8: Backfill script (history-preserving) (2026-10-02)

Three deliverables, all on the replica; **no production apply and no real backfill run yet**:

1. **Migration `packages/database/prisma/migrations/20261002200000_workflow_legacy_map/`**
   - The two **permanent** tables of stage-1.md §1.8 / workflow_diagnosis.md §8.1:
     `legacy_record_map` (`uq_legacy_map` is a *functional* unique index over
     `coalesce(target_id, '0…0')`, so it is raw SQL only — Prisma cannot express it —
     plus `ix_legacy_map_source` / `ix_legacy_map_target` and the three `ck_legacy_map_*`)
     and `legacy_crm_archive` (PK `(source_table, source_id, archived_at)`, append-only).
     Same deny-all RBAC block as 1.2–1.7: RLS on with no policy, revoked from
     `PUBLIC`/`anon`/`authenticated`, DML for `service_role` only.
   - **`get_legacy_record(text, uuid) → jsonb`** — the one read path. Returns the map rows
     plus the newest archive snapshot, gated by `_require_staff(ARRAY['super_admin'])`.
     `service_role`-only EXECUTE; no caller yet (Stage 6's legacy-URL redirect is the first).
   - **`fn_guard_backfill_only()`**, attached as `trg_backfill_only_activities`,
     `trg_backfill_only_requirement_advisor_events`, `trg_backfill_only_inquiries`. This is
     stage-1.md's "a trigger rejects either outside that flag", made concrete: a
     `legacy_event` activity, or any `created_at` more than a minute behind the clock,
     raises `backfill_only_write` unless `gezalink.backfill = 'on'`. Live code never sets
     `created_at` explicitly, so it cannot fire on an ordinary write.
2. **`scripts/backfill-workflow-v2.ts`** (`pnpm backfill:workflow-v2`), all 15 steps of the
   §1.8 table. **Dry run by default** — one transaction, always rolled back, every write
   still exercised; `--apply` commits and writes
   `docs/new/implementation_plan/backfill-report-<date>.md`; `--reset-archive` re-takes the
   snapshots for the Stage 5.1 delta run. Plain `tsx` (no `--conditions=react-server`: it
   imports neither `@Gezalink/api` nor Next.js), direct connection as `service_role`, same
   posture as `scripts/migrate-auth-users.ts`.
3. **`infra/scripts/verify-workflow-backfill.sh`** — sections A–F (preconditions; untouched
   tables vs a `--before` snapshot; no orphans; per-concept completeness; advisor ownership;
   idempotency). Defaults to the replica via `SELFHOST_SUPERUSER_URL`.

**Deviations and precisions** (12) are in stage-1.md §1.8 "Corrections made while
implementing 1.8" and in the script's header. The three that change later stages:

1. **The `fulfilled` transition belongs to step 11, not step 2.** `_transition_requirement`
   checks the deal's *offer's* `requirement_id` whenever the deal has an `offer_id`, and that
   column is only populated by step 8 — step 2 decides only "converted with no verified deal →
   cancelled".
2. **`property_requirements.status` is walked edge by edge** (`new → active → fulfilled`).
   `gezalink.backfill` does **not** bypass `workflow_transitions`; it only skips the terminal
   cascade and the showing executor check. The two `_v2` twins are different — they start NULL,
   so their first value may be anything, but still only through `_transition_offer`/`_showing`.
3. **`property_requests`, `customer_identities`, `customer_contact_points` abort the run if
   non-zero.** Their mapping is "rule defined, count asserted" (§8.2) and was never written
   against real rows. Implement and test it before the Stage 5.1 delta run if any grows.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` | Neither table name, nor any constraint/index/function/trigger name, exists. `workflow_backfill_map` (the superseded name) was never created on any target |
| Self-hosted replica (`:55433`) | Applied with `psql --single-transaction -v ON_ERROR_STOP=1`, then `prisma migrate resolve --applied 20261002200000_workflow_legacy_map` with `DIRECT_URL`/`DATABASE_URL` set inline to the replica (output confirmed "at localhost:55433") |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox` only. `uq_legacy_map` is invisible to Prisma (functional index), so no drift |
| `schema.prisma` + `pnpm db:generate` | Models `LegacyRecordMap`, `LegacyCrmArchive`. No relations: both key their sources by text + uuid on purpose, so no FK and no back-relation anywhere |
| `pnpm type-check`, `pnpm test` | Green (9/9 turbo tasks each; 281 + 251 tests pass, the usual DB-suite skips without `DATABASE_URL`) |
| Rehearsal on the replica | A `ZZREHEARSAL` fixture (city, sub-city, verified tenant + `ba_user`, two advisors, listing, 2 leads — one `converted` with a verified deal and a `lead_advisor_reassigned` audit row, one `archived(budget_too_low)` sharing the same phone — 4 contact attempts covering converted/pending/expired/unreachable, an accepted offer, a completed showing, a verified deal) was inserted, then: dry run → `--apply` → gate → second `--apply` → `--reset-archive` |
| Rehearsal result | Both leads grouped into **one** requirement (same customer + purpose), which reached `fulfilled` with the right advisor and `fulfilled_deal_id`; 3 advisor events; 5 inquiries (4 from attempts + 1 synthesized originating); 3 `legacy_event` activities; offer `accepted`, showing `completed`+`interested`+`executed_by_id`; 17 map rows; 9 archive rows; **0 warnings** |
| Idempotency | A second `--apply` mapped **0** rows in every step and left every count unchanged (archive 9, map 17, advisor events 3). `--reset-archive` added a second 9-row snapshot (18), as D9's "older snapshots kept" intends |
| `infra/scripts/verify-workflow-backfill.sh` | Gate **OPEN** against the rehearsal data (and trivially against the empty replica) |
| Replica afterwards | Cleaned back to **0 rows** in `customers`, `property_requirements`, `inquiries`, `activities`, `legacy_record_map`, `legacy_crm_archive`, and no `ZZREHEARSAL` row anywhere. The fixture file and the rehearsal report were deleted, not committed |
| Production | **Not applied**, and the backfill has **not** run anywhere but the replica (same go-ahead and drift-gate caveat as 1.1) |

**Bugs the rehearsal caught** (all fixed before the gate went green):

- `SELECT public._transition_*(…)` through Prisma's `$queryRaw` fails with "Failed to
  deserialize column of type 'void'". Void-returning functions must go through `$executeRaw`.
- A plain `UPDATE offers SET status_v2 = …` raises `illegal_transition`: the 1.6 guard wants
  `gezalink.transition` even for the NULL → first-value write.
- Fulfilling inside step 2 raises `deal_requirement_mismatch` (see deviation 1).
- `legacy_record_map` rows for the timeline relation need a real `target_id`
  (`ck_legacy_map_target_present`), so each `legacy_event` activity gets its own map row.
- `initial_assignment` read from `leads.owning_advisor_id` contradicts the reassignment audit
  trail; and the group's final advisor must not be "the last merged event" (see stage-1.md).

**Note on the production run order.** `_link_customer_profile` — reached by
`_find_or_create_customer` whenever a profile is passed, which steps 8/9 always do — reads
`public.ba_user`. That table comes from `20260928120000_better_auth_identity`, which
production does not have yet (§Phase 1.0, item 5). **The backfill cannot run on production
until that migration is settled**, and the offer/showing customer resolution would otherwise
fail at run time rather than silently.

**Not mirrored into `marketplace-app/db` / `partner-app/db`:** no consumer- or
broker-callable function or view. Both tables are deny-all, and `get_legacy_record` is
`service_role`-only.

Production apply of 1.8, when approved (after 1.1–1.7):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002200000_workflow_legacy_map/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002200000_workflow_legacy_map)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

The run itself (Stage 2, with the user's go-ahead and a fresh dump in hand):

```bash
set -a && . apps/portal/.env && set +a
SELFHOST_SUPERUSER_URL="$DIRECT_URL" infra/scripts/verify-workflow-backfill.sh --before
pnpm backfill:workflow-v2                      # dry run first — read the report
pnpm backfill:workflow-v2 -- --apply
SELFHOST_SUPERUSER_URL="$DIRECT_URL" infra/scripts/verify-workflow-backfill.sh
```

Commit the generated `docs/new/implementation_plan/backfill-report-<date>.md`; it is the
per-row record of the run.

---

## Phase 2.1: Permissions matrix (2026-10-02)

One deliverable, all TypeScript — no migration, no SQL, nothing to apply to any
database:

- **`packages/api/src/domain/permissions.ts`** — the §2.1 table transcribed cell
  for cell. `PERMISSION_MATRIX` is exported as data; `can(actor, action,
  resource)` is a pure synchronous decision; `assertCan` throws a
  `PermissionDeniedError` carrying `appError('FORBIDDEN', …)`, and `forbidden()`
  returns that `AppError` for the `ServerActionResult` path.
- **`packages/api/src/domain/index.ts`** — the barrel Stage 2 fills in 2.2–2.8.
- **`packages/api/package.json`** — `./domain` and `./domain/permissions` exports.
- **`packages/api/src/__tests__/permissions.test.ts`** — 2,200 cases.
- **`packages/api/src/__tests__/permissions-doc-parity.test.ts`** — 633 cases
  that parse the §2.1 and §2.6 tables out of `stage-2.md` and assert grant-vs-deny
  per cell against the code. Written after a transcription slip (`customer.set_status`
  granting `subcity_admin`, which the document denies) got through review; it
  catches that slip on a mutation check. Intended divergences live in a
  `DIVERGENCES` map with their reason, and a listed divergence that stops
  diverging also fails, so the list cannot rot.
- **`packages/api/src/__tests__/actions-permissions.test.ts`** — the folder scan
  the acceptance criteria ask for.

**The module is pure on purpose.** No `'use server'`, no Prisma, no Next import;
it imports `appError` from `../errors` and nothing else. That is what lets the
suite iterate the matrix without a database, and what lets a domain function
evaluate it inside an open Prisma transaction without a second round trip.
Loading the facts is the caller's job (`ResourceScope`), deciding is the
module's.

### 65 actions, 9 columns, 585 explicit cells

`row(label, mode, [nine rules])` keeps the source column-aligned in the
document's order, so the code reads as the table. There is no "missing cell means
deny": a silently absent cell is the defect this phase removes.

Columns split in two:

- **Role columns** apply only to that role. `intake_agent` also matches the
  legacy `call_center_agent` (`roleColumnFor`), which still exists until the
  Stage 5.2 rename.
- **Relational columns** (`customer`, `property_side`, `executor`) apply to
  whoever stands in that relationship, whatever their role, so **every** rule in
  them re-tests the relationship. A test asserts no relational cell is a bare
  `✓`; one would hand the grant to every actor in the system.

`can()` grants when any applicable cell grants — an advisor who is also the
assigned executor gets both columns — except that a `VETO` on the actor's own
role column denies outright. `VETO` is the matrix's bold **never** / **no**: D4's
"the advisor never acts for the property side" and D6's "`super_admin` is no
longer an implicit executor" are prohibitions, not absent grants, and have to
survive an actor who matches some other column.

### Five precisions on stage-2.md §2.1 — each narrows, none widens

1. **`agreement.tenant_signed` is `filled_by_id` only**, not "when capturer". The
   grouped row `agreement.create / fill / tenant_signed` reads as one grant, but
   D10 rule 3's step table and the function that enforces it,
   `_require_agreement_capturer(p_agreement, 'tenant_signed')` (migration
   `20261002190000_workflow_sql_core`), gate `edit` and `tenant_signed` on
   `auth.uid() = filled_by_id`. Only `create` takes any capturer. The step is the
   one that takes the 72h hard reserve, so the narrower reading is also the one
   that closes diagnosis §6.12. Implemented as three actions: `agreement.create`,
   `agreement.edit`, `agreement.tenant_signed`. "fill" is not a step of its own.
2. **The `executor` column additionally requires an executing role** (`advisor`,
   `local_broker`, `subcity_admin`, `city_admin`), because
   `_require_showing_executor` does. Note that neither layer checks broker
   **tier** at execution: the premium gate is in `_executor_candidates`, i.e. at
   assignment, so a standard broker can never become the executor. The matrix's
   own property-side cell is premium-only (`showing.be_executor`), and a test
   pins both halves.
3. **`isCapturer` mirrors `_agreement_capturers`' role exclusion** —
   `super_admin` and intake are refused even if handed a capturer list naming
   them. `capturerIds` is fail-closed: absent ⇒ no capturer cell can grant, so a
   caller that forgets to load `_agreement_capturers` gets `FORBIDDEN`, never a
   wrong allow.
4. **"via entry RPCs" cells are not grants** (`RPC_ONLY`), and **"system only"
   rows deny every principal** (`SYSTEM`). `customer.create` / `customer.find` /
   `requirement.create` for a customer are authorized in SQL by
   `_actor_customer()` / `_find_or_create_customer`; `requirement.fulfill` and
   `requirement.expire` have no human actor at all.
5. **Status qualifiers that scope a grant are decided here** ("scope while
   `new`/`qualifying`", "owner while `active`/`paused`", "own, before
   `in_progress`"). Lifecycle preconditions that carry their own API error code
   are **not**: `executor_frozen`, `requirement_not_active`,
   `executor_not_eligible`, `offer_not_accepted` and `code_mismatch` stay in
   `domain/*.ts`, because collapsing them into `FORBIDDEN` would change six
   client-side copy maps (Stage 2 architecture rule 4).

### Two things worth a decision before 2.8 lands

- **`city_finance` on `deal.verify` / `deal.reject` / `deal.finance` is `✓` in
  §2.1 — not city-scoped** — while its oversight read in the same table is
  "deal-linked only". Transcribed as written rather than silently tightened;
  `finance.ts` keeps its own per-deal city check, so behaviour is unchanged
  today. If finance is meant to be city-scoped at the matrix level, those three
  cells become `SCOPE`.
- **`city_admin` is absent from `offer.property_side_respond`** while
  `subcity_admin` and `super_admin` are present. Transcribed as written.

### Scope is fail-closed

A `SCOPE` cell needs the scoping id present **and** matching: a `ResourceScope`
without `cityId` denies a city-scoped role, one without `subCityId` denies a
`subcity_admin`. Callers load both whenever the resource has both (a showing
knows its listing's sub-city and its city). `super_admin` is the only unscoped
role. `assignment_status` is applied before any cell: `revoked` blocks
everything including reads, `blocked` keeps reads and loses every write — which
is what makes the middleware's read-only pass-through for blocked staff true at
the action layer too.

**Intake scope source.** §2.1 names `intake_city_assignments`; the live table is
`call_center_assignments` (model `CallCenterAssignment`, unique
`(profile_id, city_id)`). No new table is needed — `Actor.cityIds` is loaded from
it. The rename, if wanted, belongs with the role rename in Stage 5.2.

### Removals deliberately deferred

§2.1's "Removal" list (`ADVISOR_QUEUE_ROLES`, `ADVISOR_ACTION_ROLES`,
`SHOWINGS_ROLES`, `SHOWING_WRITE_ROLES`, `CALENDAR_ROLES`, `requirePortalActor`,
`ensureCallCenter`, `ensureCaseAccess`, `ensureTaskOwnership`,
`requireAgreementActor`, `requireCodeAdmin`'s role list, SQL `_can_reschedule`
and `_require_scheduler`) is **not** done in this phase. Each constant still has
live call sites in a module that 2.5–2.8 rewrites; deleting them now breaks the
build with no replacement caller, and Stage 2 ships as one coordinated deploy
anyway. stage-2.md §2.1 now says so, and each removal is a line item in the phase
that owns the module.

| Step | Result |
|---|---|
| `packages/api` type-check (`npx tsc --noEmit -p tsconfig.json`) | One error, pre-existing and unrelated: `src/cache-revalidation.ts(36,7)` `'cache' does not exist in type 'RequestInit'`. No new error |
| `pnpm --filter @Gezalink/api test` | **3,115 passed, 126 skipped** (the 7 `*.db.test.ts` / R2 suites skip without `DATABASE_URL`). `permissions.test.ts` is 2,200 of them and `permissions-doc-parity.test.ts` 633 |
| `pnpm type-check` (root) | 9/9 turbo tasks green |
| `pnpm lint` (root) | `@Gezalink/auth#lint` fails: it has a `lint` script but no `eslint.config.js` under ESLint 9. **Pre-existing and unrelated** — `packages/api` has no `lint` script, so nothing in this phase is linted by the repo |
| Mutation checks | Two. (1) A probe `src/actions/` module with a compliant action, an opted-out action (`// permissions: n/a — …`) and one with no `can()` call: the scan went red on exactly the third; probe removed. (2) Re-introducing the `customer.set_status` slip turned the parity suite red on that cell. Both restored |
| Matrix coverage | Every row × every column asserted in three directions: a resource that satisfies that cell grants; a resource matching nothing (other city, other sub-city, other advisor, other customer, other executor, other capturer, other closer, terminal status) denies, against an expectation derived without calling `can()`; and every role column decided against a resource no relational cell can touch |
| Database | **Nothing to apply.** No migration, no SQL, no `marketplace-app/db` / `partner-app/db` mirror |
| `pnpm generate:api` | Not run — no change to `http-map.ts` or the SQL surface |

---

## Phase 2.2: Customer operations (2026-10-03)

Deliverables:

- **`packages/api/src/domain/customers.ts`** — the nine functions of stage-2.md
  §2.2: `findOrCreateCustomer`, `linkCustomerToProfile`, `updateCustomer`,
  `addCustomerContact`, `removeCustomerContact`, `setCustomerStatus`,
  `mergeCustomers`, `getCustomer360`, `searchCustomers`.
- **`packages/api/src/domain/actor.ts`** and **`domain/errors.ts`** — two
  modules §2.2's list does not name; see "Deviations" below.
- **`packages/api/src/actions/customers.ts`** — seven `'use server'` wrappers,
  the folder `actions-permissions.test.ts` has been asserting the absence of
  since 2.1.
- **The sign-in hook.** `AuthTransports` gains `linkCustomerToProfile`;
  `packages/auth` calls it from `databaseHooks.session.create.after` (every path
  that mints a session: password, `autoSignIn`, email-OTP,
  `autoSignInAfterVerification`, Google, `signUpOnVerification`) and from the
  `phoneNumber` plugin's `callbackOnVerification` (the one case with no new
  session: an already-signed-in user verifying a phone). `auth-server.ts` wires it
  to `domain/customers.ts#linkCustomerToProfile`, logged and swallowed — Better
  Auth aborts the sign-in if a `databaseHooks` callback raises.
- **`public/adoption-sync.ts` deleted**, with its call in
  `apps/portal/lib/sync/orchestrator.ts` and its `package.json` export.
- **Migration `20261002210000_workflow_customer_audit`** — `AuditAction` gains
  `customer_updated` and `customer_merged` (added to `schema.prisma` too).
- **Migration `20261002220000_fix_backfill_guard_type_ref`** — a Phase 1.8 bug,
  see below.
- **Tests** — `__tests__/customers.test.ts` (18, no database) and
  `__tests__/customers.db.test.ts` (14, Prisma, one rolled-back transaction per
  case with savepoints around the negative assertions).

### Two bugs this phase found, both pre-existing

1. **`fn_guard_backfill_only()` broke every live insert into `inquiries` and
   `requirement_advisor_events`** (migration `20261002200000`, Phase 1.8). It
   wrote `IF TG_TABLE_NAME = 'activities' AND NEW.type = 'legacy_event'`, and
   PL/pgSQL hands an `IF` condition to the SQL executor as **one** expression —
   `AND` does not short-circuit — so `NEW.type` is resolved on all three guarded
   tables and only `activities` has that column:

   ```
   ERROR:  record "new" has no field "type"
   CONTEXT: SQL expression "TG_TABLE_NAME = 'activities' AND NEW.type = 'legacy_event'"
   ```

   It was invisible in 1.8 because the function returns early when
   `gezalink.backfill = 'on'`, and the backfill — the only thing that had ever
   written these tables — always sets it. The failure needed a *live* insert,
   which is what Phase 2.3's `create_inquiry` and Phase 2.5's
   `_assign_requirement_advisor` do on every call. Fixed forward with
   `CREATE OR REPLACE` in `20261002220000`: the column reference is nested under
   the table test. Nothing else changes, both error codes and the back-dating rule
   included, and the migration asserts the three triggers are still attached.
   `20261002200000` is left as applied — this is a forward fix, not an edit to
   history.

2. **`integrity-triggers.db.test.ts`'s `trg_requirement_touch` case had been red
   since 1.8.** It back-dates `created_at` on activities and inquiries, which is
   the only way to observe "forward, never back" — and which 1.8's guard then
   forbade outside the backfill flag. Nobody saw it because the database suites
   only run with a replica attached and the last such run was Phase 1.7. The case
   now sets `gezalink.backfill = 'on'` inside its own savepoint, which is not a
   loosening: live code never sets `created_at`, so the backfill is the one caller
   the trigger exists for.

### Deviations and precisions (7)

They are listed in full in stage-2.md §2.2 "Deviations" and in each module
header. The four that change what later phases do:

1. **`domain/actor.ts` and `domain/errors.ts` exist.** Every phase from 2.3
   onwards loads its actor through `loadActor`/`resolveActor` and raises
   `DomainError('<bare_code>')` rather than inventing a second error type. An
   advisor's `cityIds` is their sub-city's **city**, deliberately: that is what
   makes D6's cover-advisor executor eligibility city-wide.
2. **`couldAct` / `assertCouldAct` are in `permissions.ts`.** An action wrapper
   or a list/queue/search asks `couldAct`; the per-row grant is `can()` inside the
   write transaction. `actions-permissions.test.ts`'s scan accepts `couldAct(` and
   says in a comment that it therefore proves "every action asks the matrix", not
   "asks it about the right row".
3. **Every domain write takes an optional `db`.** 2.3 and 2.4 must pass their own
   transaction: `_find_or_create_customer`'s advisory lock is
   transaction-scoped, so a second transaction releases it mid-flow.
4. **A customer's scope is a SET of places.** `customerFacts` loads every (city,
   sub-city) from the requirements and the inquiries' listings; `can()` is asked
   per place and any grant wins. Read models clip the rows outside scope and set
   `scope_limited`. A placeless customer is reachable only by `created_by_id`, and
   only for an action their own scope would have granted — so 2.3's
   `logInboundInquiry` should create the requirement in the same call wherever it
   can, or a colleague cannot pick the customer up.

### Worth a decision before Stage 3.4

**`searchCustomers` is intake + advisor + super_admin only.** §2.1's
`customer.find` row denies `subcity_admin` and `city_admin`, while
`customer.read` in the same table grants them `scope`. Transcribed as written:
the lookup is intake's and the advisor's working tool, and an admin reaches a
customer through the requirement lists their own oversight rows give them. If the
admins are meant to have the directory, those two cells become `SCOPE` — a
one-line change in the matrix, and `permissions-doc-parity.test.ts` will require
the document to change with it.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` | Neither `customer_updated` nor `customer_merged` exists on `"AuditAction"` (nor anywhere in the file). `fn_guard_backfill_only` is not in production either — `20261002200000` has not been applied there |
| Self-hosted replica (`:55433`) | Both migrations applied with `psql --single-transaction -v ON_ERROR_STOP=1`, then `prisma migrate resolve --applied` for each, run with `DIRECT_URL` **and** `DATABASE_URL` set inline to the replica |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox`, byte-identical to the 1.7/1.8 result. Enum additions and a replaced function body are invisible to Prisma, so neither migration adds drift |
| `pnpm db:generate`, `pnpm type-check` | Green. `packages/api` type-check has the one pre-existing unrelated error, `src/cache-revalidation.ts(36,7)` `'cache' does not exist in type 'RequestInit'` |
| `pnpm test` (root, no `DATABASE_URL`) | 9/9 turbo tasks green. `@Gezalink/api`: **3,144 passed, 140 skipped** (the 8 `*.db.test.ts` / R2 suites) |
| `@Gezalink/api` suite WITH the replica | **3,275 passed, 9 skipped** (R2 only). `customers.db.test.ts` 14/14 |
| `infra/scripts/verify-phase3.sh` | Gate **OPEN** on the first run. 131 database tests run, 0 skipped; 278 `api-server` tests; no `claim-isolation` flake this time |
| `pnpm generate:api` | No diff. Nothing was added to `http-map.ts`: every `_*` function stays `service_role`-only, and the Stage 2.10 additions are 2.3–2.8's |
| `pnpm lint` | `@Gezalink/auth#lint` fails. **Pre-existing and unrelated** — it has a `lint` script and no `eslint.config.js` under ESLint 9, exactly as recorded for 2.1. `packages/api` has no `lint` script |
| What the suites caught, before the fix | Three, all observed red rather than mutated in afterwards. (1) `searchCustomers` first used `assertCan(actor, 'customer.find', {})`; the intake case failed with `PermissionDeniedError`, because an empty scope is fail-closed — the defect `couldAct` was then added to prevent. (2) The placeless-customer fallback first had no `can()` re-check; the blocked-actor unit case failed, proving a bare `createdById` match would have been a way around assignment status. (3) `fn_guard_backfill_only`'s `AND` form failed the merge and `linkCustomerToProfile` cases with `record "new" has no field "type"`, reproduced directly in `psql` before the fix was written |
| Replica afterwards | **0 rows** in `customers`, `customer_contacts`, `property_requirements`, `inquiries`, `activities`, `follow_ups`, `offers`, `showing_requests`, `audit_logs`, `listings`, `cities`. The 1 pre-existing profile only. Every case rolls its transaction back |
| Production | **Not applied** (same go-ahead and drift-gate caveat as 1.1). Both migrations queue behind 1.1–1.8, and `20261002220000` is only meaningful once `20261002200000` is there |

**Not mirrored into `marketplace-app/db` / `partner-app/db`.** No consumer- or
broker-callable function or view was added. `20261002210000` is two enum labels;
`20261002220000` replaces a `service_role`-only trigger function. The Stage 2
RPCs that mobile *does* call are 2.3's and 2.7's, and they get mirrored when they
land.

**Production ordering, carried forward from 1.7/1.8.** `_link_customer_profile`
reads `public.ba_user`, which comes from `20260928120000_better_auth_identity`
and production does not have yet (§Phase 1.0, item 5). The sign-in hook calls it
on every session, and `auth-server.ts` catches and logs — so a production deploy
before that migration degrades to "history is never adopted", not to a broken
sign-in. Settle that migration before the Stage 2 deploy regardless.

Production apply of 2.2, when approved (after 1.1–1.8):

```bash
set -a && . apps/portal/.env && set +a
for m in 20261002210000_workflow_customer_audit 20261002220000_fix_backfill_guard_type_ref; do
  docker run --rm --network host -v "$PWD":/w postgres:17 \
    psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
    -f "/w/packages/database/prisma/migrations/$m/migration.sql"
  (cd packages/database && pnpm exec prisma migrate resolve --applied "$m")
done
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

---

## Phase 2.3: Inquiry ingestion (2026-10-03)

Deliverables:

- **Migration `20261002230000_workflow_inquiry_ingestion`** — `create_inquiry`
  (new, guest-callable), `_create_requirement` (new, `service_role`-only),
  `create_contact_attempt` rewritten as a one-line compat wrapper,
  `create_find_me_request` rewritten onto Customer + Requirement + Inquiry, and
  `submit_lead` **dropped**.
- **`packages/api/src/public/inquiries.ts`** — `getContactChannels`,
  `recordContactInquiry`, `submitFindMe`. Replaces `public/contact-attempt.ts`,
  `public/find-me.ts` and `public/leads.ts`, all three **deleted**.
- **`packages/api/src/domain/inquiries.ts`** — `logInboundInquiry`,
  `linkInquiry`, `markInquiryUnreachable`, `markInquirySpam`, `expireInquiries`,
  plus `inquiryFacts` / `canReachInquiry` and the two scope helpers.
- **`packages/api/src/actions/inquiries.ts`** — four `'use server'` wrappers.
- **`find-me-requirement.ts` → `domain/requirement-criteria.ts`** (pure move;
  `__tests__/find-me-requirement.test.ts` → `requirement-criteria.test.ts`).
- **`marketplace-app/db/2026-10-03-inquiry-ingestion.sql`** + its README row —
  the first `2026-10-*` mirror, because 1.1–2.2 added no consumer-callable
  function.
- **Tests** — `__tests__/inquiries.test.ts` (34, no database) and
  `__tests__/inquiries.db.test.ts` (24, two harnesses — see below).

### Why the database suite has two harnesses

The entry-point RPCs authorize from `auth.uid()`, so they are driven over
`db-harness.ts`'s raw `pg` session where `request.jwt.claims` can be set. The
staff functions run as `service_role` with the actor passed explicitly, so they
are driven through Prisma. Running the RPCs through Prisma would give them no
`auth.uid()` at all and would silently exercise only the guest branch — a suite
that passes while testing half of what it names.

### Deviations and precisions (9)

Listed in full in the migration header and in stage-2.md §2.3. The ones that
change what later phases do:

1. **`create_inquiry` takes `p_ip text DEFAULT NULL`.** §2.3 asks for a 30/h IP
   cap and the only in-SQL source of a client IP is
   `current_setting('request.headers')` — a PostgREST GUC, which is how
   `submit_lead` got its IP, and which is always NULL under `callRpcAs` and
   `apps/api`. The portal passes `x-forwarded-for`'s first hop; **mobile passes
   nothing until Stage 4**, so the IP cap is web-only for now and the device and
   contact caps carry mobile. Stage 4 should pass it from `apps/api`.
2. **Two compat aliases that Stage 5.3 removes with their wrappers.**
   `create_inquiry` returns `contact_attempt_id` beside `inquiry_id`, and
   `create_find_me_request` returns `property_request_id` and `merged` beside
   `request_id`. §2.3 said the find-me key name "is kept for old builds" — but
   the key installed builds read is `property_request_id`, and `request_id`
   appears nowhere in `marketplace-app/src`. Both are returned.
3. **`_create_requirement` is new, and 2.4's `createRequirement` should wrap it
   rather than re-implement it.** `_find_or_create_requirement` hard-requires a
   listing, so it cannot serve `find_me`, `phone_call`, `whatsapp`, `telegram` or
   `walk_in`. Enum coercion, band swapping and the city rule live in it, so the
   SQL and TypeScript paths cannot drift.
4. **A listing-less requirement resolves its city from the single active city,
   and raises `sub_city_required` when two or more are active** (user decision,
   2026-10-03). `property_requirements.city_id` is NOT NULL where the
   `property_requests` row it replaces tolerated a null city. Production has 1
   city and 6 sub-cities. **The day a second city goes active, the find-me form
   must require a sub-city** — Stage 3.7 should make it a required field rather
   than wait for the error.
5. **No new `AuditAction` value.** `handled_at` / `handled_by_id` / `outcome` /
   `outcome_note` is the record; the legacy
   `contact_attempt_marked_unreachable` row existed only because
   `contact_attempts` had no note column.

### Two authorization gaps the suite caught, before the fix

Both were observed red rather than mutated in afterwards:

1. **`logInboundInquiry` did not check the listing's city.** It authorized
   through `canReachCustomer`, and a brand-new customer has no place of their
   own, so that function's `created_by_id` fallback — correct for a bare
   capture — granted an agent scoped to city A an inquiry about a listing in
   city B. Fixed with `listingScope()` before the write, plus
   `assertCan('requirement.create', requirementScope)` **after** it, which is
   the only thing covering the criteria-only branch (the city a criteria brief
   lands in follows `_create_requirement`'s rule, and resolving it in TypeScript
   to check it first would be a second implementation of that rule). A mutation
   check removing the post-write call turns the case red.
2. **`shortlist.write` was asked with a customer-shaped scope.** It is
   status-qualified for intake ("scope while `new`/`qualifying`"), and a
   customer scope carries no `requirementStatus`, so `can()` was fail-closed and
   denied every intake agent. Fixed with `requirementScope()`. **Any
   status-qualified cell needs this** — 2.4's `requirement.update_criteria` and
   2.5's own shortlist writes have the same shape.

### A third bug, in the test configuration

**`packages/api/vitest.config.ts` set no `testTimeout`, so the database suites
had been running on vitest's 5s default.** They are integration tests — a dozen
or more round trips each, several taking transaction-scoped advisory locks,
against one replica — and `vitest run .db.test.ts` runs the eight files in
*parallel*, alongside `claim-isolation.test.ts`'s 200 concurrent `withUser()`
transactions in the api-server suite. The number was already marginal; this
phase's 24 extra database tests tipped **three** cases over, and two of them
were in `transition-guards.db.test.ts`, a suite 2.3 does not touch. That is the
tell that the limit was wrong rather than the tests: the failure reads "Test
timed out in 5000ms", which looks like a workflow failure and is really a clock.

Fixed by making the limit conditional on `DATABASE_URL` — 30s with a database
attached (exactly when those suites run; without it they skip themselves), the
strict 5s default for the unit tests, which are pure functions that finish in
milliseconds and where a slow case is a real defect. The whole eight-file
database run takes ~45s, so 30s per case is far below a genuine hang.

### Two bugs found in code this phase replaced

1. **`create_contact_attempt` read the wrong `system_configuration` version.**
   It read `id = 'GLOBAL_SETTINGS'`, which `schema.prisma` documents as the
   **first** version of an append-only-versioned table, while the portal's
   `getCurrentSystemConfig()` reads the newest. So from the first settings edit
   onwards, mobile was served a stale `contact_attempt_ttl_hours` and stale
   channel numbers. Harmless while they were two implementations; this phase
   makes them one, so `create_inquiry` reads the newest row.
2. **The two paths disagreed about which listings are managed at all.** The SQL
   recomputed `price < anti_leakage_threshold_etb` per call; the portal's Prisma
   copy read the frozen `listings.is_high_value`. D1 says the tier is frozen at
   publication by `set_listing_high_value`, so a threshold edit silently
   re-tiered every existing listing for mobile callers only. `create_inquiry`
   uses the frozen column, and `inquiries.db.test.ts` pins it by raising the
   threshold above a managed listing's price and asserting it stays managed.

### Removals

**Done in this phase** (every caller migrated): `public/contact-attempt.ts`,
`public/find-me.ts`, `public/leads.ts` (which had **zero** importers repo-wide —
§2.3's "fold `reUnlockContactLinks` into `getContactChannels`" had no call site
to migrate), `find-me-requirement.ts` (renamed), SQL `submit_lead`.

**Deferred**, for the reason 2.1 and 2.2 recorded — each still has live call
sites in a module this phase does not touch, so deleting it now breaks the build
with no replacement caller (user decision, 2026-10-03):

| §2.3 names | Live callers | Removed by |
|---|---|---|
| `contact-attempts.ts#getPendingContactAttempts / getContactAttemptStats` | `call-center-inbox.ts:7` (relative import, `fromAttempt`), `admin/call-center/page.tsx`, `ContactAttemptQueue.tsx` | 2.4 / Stage 3.2 |
| `…#getContactAttemptDetail / convertContactAttemptToLead` | `admin/call-center/[attemptId]/page.tsx`, `ContactAttemptDetail.tsx` | Stage 3.2 |
| `…#markContactAttemptUnreachable` | `ContactAttemptDetail.tsx` **and** `UnifiedInboxQueue.tsx:131` | Stage 3.2 |
| `property-requests.ts` (entire) | `call-center-inbox.ts:8`, the `index.ts` barrel, 2 pages + 4 components | 2.4 / Stage 3.2 |
| `customer-identity.ts`, `customer-identity-keys.ts` | the two modules above, plus `callbacks.ts` (2.5) and `offers.ts` (2.7) | 2.4 / 2.5 / 2.7 |

**`call-center-inbox.ts` is the hidden blocker** for the first and fourth rows:
it imports both queue functions *relatively*, so neither can go until 2.4
rewrites it, whatever Stage 3.2 does to the pages.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` / `functions.sql` | Neither `create_inquiry` nor `_create_requirement` exists. `create_contact_attempt(uuid,text,text)` and the 18-argument `create_find_me_request` exist with the signatures replaced; `grants-routine.sql:67-72` grants EXECUTE on both to `anon`, `authenticated`, `service_role`, and the new function repeats those grants explicitly rather than relying on the PUBLIC default. `submit_lead` exists with no caller |
| Self-hosted replica (`:55433`) | Dry run in a rolled-back transaction, then applied with `psql --single-transaction -v ON_ERROR_STOP=1`. Then `prisma migrate resolve --applied 20261002230000_workflow_inquiry_ingestion` with `DIRECT_URL` **and** `DATABASE_URL` set inline to the replica; the output confirmed "at localhost:55433" |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox`, identical to the 1.7/1.8/2.2 result. Functions are invisible to Prisma, so this phase adds no drift |
| `pnpm db:generate`, `pnpm type-check` | Green (9/9 turbo tasks). `packages/api` keeps the one pre-existing unrelated error, `src/cache-revalidation.ts(36,7)` `'cache' does not exist in type 'RequestInit'` |
| `pnpm test` (root, no `DATABASE_URL`) | 9/9 turbo tasks green. `@Gezalink/api`: **3,185 passed, 164 skipped** (the 9 `*.db.test.ts` / R2 suites) |
| `@Gezalink/api` suite WITH the replica | **3,340 passed, 9 skipped** (R2 only). `inquiries.db.test.ts` 24/24, `inquiries.test.ts` 34/34. `actions-permissions.test.ts` grew to 19 as it picked up `actions/inquiries.ts` |
| The eight `*.db.test.ts` suites in parallel (`vitest run .db.test.ts`) | **155 / 155**, after the `vitest.config.ts` timeout fix above. The first gate run was CLOSED on three 5s timeouts, two of them in `transition-guards.db.test.ts` |
| Mutation checks | Two. (1) `create_inquiry` replaced with a body that inserts the inquiry and nothing else: **6** cases went red (the five-listing scenario, contact+find-me, the compat payload, `not_high_value`, `listing_not_found`, the velocity caps). (2) The post-write `requirement.create` check removed from `logInboundInquiry`: the out-of-city case went red. Both restored; the four function definitions were md5-compared against a clean re-apply |
| `infra/scripts/verify-phase3.sh` | **CLOSED, on `claim-isolation.test.ts` alone** — and that case **reproduces on a clean worktree of HEAD** (2/2 runs, nothing else running), so it is not Phase 2.3's. See "The gate is CLOSED, and not on this phase" below. Sections A, B, D and E pass; section C's database leg passes with **155 database tests run and 0 skipped** |
| `pnpm generate:api` | **No diff.** `scripts/generate-signatures.ts` iterates `Object.keys(HTTP_MAP)` over the *committed* `infra/postgres/extracted/` files, and this phase touches neither — `create_inquiry` joins `http-map.ts` in Phase 2.10 |
| Replica afterwards | Every case rolls its transaction back; the manual smoke scripts ran inside `BEGIN … ROLLBACK`. 0 rows in `customers`, `customer_contacts`, `property_requirements`, `requirement_listings`, `inquiries`, `activities`, `contact_attempts`, `property_requests`, `lead_submission_log` |
| Production | **Not applied** (same go-ahead and drift-gate caveat as 1.1). Queues behind 1.1–2.2, and behind `20260928120000_better_auth_identity` — `create_inquiry` reaches `_link_customer_profile`, which reads `ba_user` |

### The gate is CLOSED, and not on this phase

`infra/scripts/verify-phase3.sh` exits 1 on one case:
`apps/api/src/__tests__/claim-isolation.test.ts` > "200 parallel calls across 50
users see only their own `auth.uid()`", with
`PrismaClientKnownRequestError: Transaction API error: Unable to start a
transaction in the given time`.

**It is not caused by Phase 2.3.** Three things say so:

1. It reproduces on a **clean `git worktree` of HEAD** (`40bdf7b`, before any of
   this phase's changes), 2 runs out of 2, with the same replica.
2. It fails when run **on its own**, with no other suite and no other load, so
   it is not contention from this phase's 24 added database tests. (It failed
   3/3 isolated runs on the branch and 2/2 on clean HEAD.)
3. Phase 2.3 changes nothing in `apps/api`: no route, no `http-map.ts` entry, no
   regenerated artefact. The test reads only `auth.uid()`.

**It has degraded since it was last measured.** Phase 1.7 recorded "4 full
`api-server` runs: 2 red, 2 green; 6 isolated runs: all green", and Phase 2.2
got an OPEN gate on the first run. On this machine it is now close to
deterministic. The cause is unchanged and still out of scope here — Prisma's
interactive-transaction `maxWait` under 200 concurrent `withUser()` calls, not
authorization — but the 1.7 note that it "makes the Phase 3 gate unreliable"
should now read **"blocks it"**. It needs its own fix (a raised `maxWait`, a
larger pool for the test, or batching the 200 calls) before any phase can report
an OPEN gate again.

What this phase can claim, and does: every section of the gate except that one
case passes, including section C's database leg at **155 tests run, 0 skipped**.

**Production ordering, carried forward.** Unlike 2.2's sign-in hook, which
catches and logs, `create_inquiry` and `create_find_me_request` call
`_find_or_create_customer` **in the request path**. Without
`20260928120000_better_auth_identity` on the target, a signed-in dial tap raises
instead of degrading. Settle that migration before this deploy — it is no longer
only a "history is never adopted" degradation.

Production apply of 2.3, when approved (after 1.1–2.2):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261002230000_workflow_inquiry_ingestion/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261002230000_workflow_inquiry_ingestion)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

After re-extraction, `functions.sql` gains `create_inquiry` and
`_create_requirement` and loses `submit_lead`; `pnpm generate:api` must still
produce no diff, because none of the three is in `http-map.ts` until 2.10.

---

## Phase 2.4: Intake operations (2026-10-03)

Deliverables:

- **Migration `20261003120000_workflow_intake_ops`** —
  `_normalize_requirement_criteria` (new, `service_role`-only),
  `_create_requirement` **rewritten** onto it (same signature, same grants),
  `_update_requirement_criteria` (new, `service_role`-only),
  `AuditAction.requirement_updated`, and
  `system_configuration.intake_sla_minutes integer NOT NULL DEFAULT 1440`.
- **`packages/api/src/domain/requirements.ts`** — `createRequirement`,
  `updateRequirementCriteria`, `startQualifying`, `qualifyRequirement`,
  `cancelRequirement`, `mergeRequirements`, `moveListingToRequirement`, plus
  the close-reason contract that replaces `lead-closure.ts`
  (`OPERATOR_CLOSE_REASONS`, `CLOSE_REASON_LABELS`/`_HINTS`, `validateClosure`,
  `describeClosure`) and the shared `requirementFacts` / `requirementScopeOf` /
  `createRequirementRow` / `RequirementCriteriaInput`, which `inquiries.ts` now
  imports instead of keeping its own copies.
- **`packages/api/src/domain/intake-queues.ts`** — `getIntakeInbox`,
  `getIntakeDashboard`, `getIntakeSlaState`.
- **`packages/api/src/actions/requirements.ts`** (six wrappers) and
  **`actions/intake.ts`** (two read wrappers).
- **Two small edits outside the phase's own files**: `domain/customers.ts`
  exports `maskContactValue` and the new `grantsInOwnScope`; `leads.ts`'s
  `updateSystemConfig` carries `intake_sla_minutes` through the append-only
  copy (a column left out of that list is silently reset to its default on the
  next settings edit — a trap the table's shape sets for every new column).
- **Tests** — `__tests__/requirements.test.ts` (21, no database),
  `__tests__/intake-sla.test.ts` (10, no database) and
  `__tests__/requirements.db.test.ts` (24).
- **No `marketplace-app/db/` or `partner-app/db/` mirror.** All three new SQL
  functions are `_*` core functions, `service_role` only, with EXECUTE revoked
  from `anon` and `authenticated` — nothing a mobile client can call. Phase
  2.3's mirror existed because `create_inquiry` and `create_find_me_request`
  are guest-callable. 2.6 and 2.7 will need one again.

### Why `qualifyRequirement` commits twice

§2.4: "No advisor available → raises `no_advisor_available`. The requirement
stays `qualifying` and is flagged in the inbox."

One transaction cannot do that. A single transaction that raises rolls back its
own `new → qualifying` move, so the requirement goes back to looking untouched
and `getIntakeDashboard`'s "no advisor available" count can never be anything
but zero — the operator is told nothing and the work is invisible. So:

1. criteria, `new → qualifying`, `qualified_at`/`qualified_by_id` — commit;
2. advisor resolution, `_assign_requirement_advisor`, `→ active` — commit.

A failure in (2) leaves `status = 'qualifying' AND qualified_at IS NOT NULL AND
current_advisor_id IS NULL`, which `isAwaitingAdvisor` reads and the inbox
flags, and which is distinguishable from "someone clicked start"
(`qualified_at IS NULL`). Each half is individually atomic. A caller that
passes its own `db` gets both halves in that one transaction instead —
composition wins, and such a caller has said it wants all-or-nothing.

The action wrapper revalidates on the **failure** path too, for the same
reason: the page has changed even though the call failed.

### Deviations and precisions (6)

1. **Three SQL functions, where §2.4 names none.** Phase 2.3 deviation 3 put
   enum coercion, band swapping and the city rule inside `_create_requirement`
   so "the SQL and TypeScript paths cannot drift", and told 2.4 to wrap it.
   `updateRequirementCriteria` is the same rules applied to a patch, and there
   was nothing to wrap. The rules are extracted into
   `_normalize_requirement_criteria`; `_create_requirement` is rewritten onto
   it rather than left alone, because leaving it would have kept exactly the
   two copies this avoids.
2. **A patch is normalized as a WHOLE.** `ck_req_budget` requires
   `budget_min <= budget_max`, and a patch setting only `budget_min` can invert
   a band against a value it never mentions. `_update_requirement_criteria`
   reads the row, merges the patch over it with `||` (so an absent key is kept
   and an explicit JSON null clears), and normalizes the result.
3. **`system_configuration.intake_sla_minutes` is new**, default 1440.
   §2.4 orders the inbox by "requirement age vs `system_configuration` intake
   SLA minutes" and stage-3.md §3.2 gives it a settings field, but the column
   did not exist (checked against `live-schema.sql`: 13 columns, none of them
   an intake SLA). 1440 = 24h = `REQUEST_AGING_HOURS` from `call-center-sla.ts`
   — the find-me aging threshold this replaces — so at the default nothing an
   operator sees changes.
4. **`getIntakeSlaState` adds a `breached` state for inquiries, which
   `attemptSlaState` did not have.** The old function stopped at `warning`
   because it assumed the expiry cron had always already swept. That assumption
   is what hides a stalled cron: an inquiry nobody can act on, shown as merely
   "warning" forever. The warning threshold (30 minutes) and the aging
   threshold (24h) are carried over unchanged; mechanism 5, the stored Lead
   SLA, is deleted rather than re-homed, which is the whole point of
   `workflow_diagnosis.md` §4.
5. **`getIntakeDashboard` counts the inbox's own rows**, not a second set of
   SQL predicates. Partly because a count that disagreed with the list
   underneath it is worse than no count, and partly because the SLA states are
   *derived* and cannot be counted in SQL without re-expressing
   `getIntakeSlaState` as a date predicate — a second implementation of the one
   thing this phase made single.
6. **The shortlist dedupe ranks `rejected` above `unavailable`.** §2.4 says
   "keep the most advanced status" and the enum's two terminal values are not
   obviously ordered. A `rejected` row is the **customer's own decision** and
   exists nowhere else; `unavailable` is a fact about the listing that the
   listing still carries. Neither is ever downgraded to `interested` — the
   "only ever a promotion" rule `linkInquiry`'s upsert already applies.

### Two matrix readings this phase had to settle

Both are in `stage-2.md` §2.4 as well, because 2.5 and 2.6 meet the same shapes:

1. **An advisor creating a requirement is not `requirement.assign`.** The first
   implementation asked that row before self-assigning, and
   `requirements.db.test.ts` went red: `requirement.assign`'s advisor column is
   `–`, while `requirement.create`'s advisor cell reads "own customer;
   **becomes theirs**". The ownership is part of the create grant — an advisor
   filing a brief for their own customer, not an advisor handing work to
   somebody else. Observed red, then fixed.
2. **`requirement.cancel`'s customer cell is status-free but reason-bound**
   ("own, close reason `customer_cancelled`"). Enforced by re-asking the matrix
   with `customerProfileId` removed: if the grant survives without the self
   cell, the actor is staff and any operator reason is fine; if it does not,
   the reason must be `customer_cancelled`. Deciding it from the role instead
   would misfire on a city admin who happens to be the customer. Same posture
   as `showing.cancel`'s executor restriction (§2.6, "enforced in
   domain/showings.ts").

### A third thing the suite caught

`requirement.cancel`'s intake cell is `scope while new/qualifying`, so **intake
cannot cancel a requirement once it is `active`** — the brief has left their
hands and the owning advisor's cell (ownership, not status-qualified) is what
grants. The cascade test was written with the intake agent cancelling and went
red; it now asserts both halves, the refusal and the advisor's success. Worth
recording because the old model let a call-center agent archive a Lead at any
stage (`availability.ts#closeLead`), and Stage 3.2's close button must be
rendered for the right principal.

### Removals

**Done in this phase: none.** Every item on §2.4's list still has live call
sites in a module this phase does not touch — the full table is in
`stage-2.md` §2.4. The replacements all exist (`getIntakeInbox` for
`call-center-inbox.ts`, the close-reason surface for `lead-closure.ts`,
`getIntakeSlaState` for mechanisms 2/3/5 of `call-center-sla.ts`,
`updateRequirementCriteria` for the `qualifyLead`/`amendLeadQualification`
split); what is missing is the screens, which is Stage 3.2–3.4. Same decision,
and the same reason, as 2.1, 2.2 and 2.3 (user decision, 2026-10-03).

§2.3 called `call-center-inbox.ts` "the hidden blocker" for removing
`contact-attempts.ts`'s two queue functions and `property-requests.ts`. It is
unblocked in the sense that matters — those two queue functions now have a
successor — but the module itself, and therefore its relative imports, stay
until `admin/call-center/page.tsx` and `UnifiedInboxQueue.tsx` move.

No test files deleted either: each of `lead-close-paths.test.ts`,
`lead-closure.test.ts`, `property-requests.test.ts`,
`call-center-sla.test.ts` and `advisor-case-access.test.ts` covers a module
that still ships. The three new suites are additions until their subjects go.

| Step | Result |
|---|---|
| Checked against `live-schema.sql` / `functions.sql` | `"AuditAction"` has no `requirement_updated`; `system_configuration` has 13 columns and no intake SLA; `_normalize_requirement_criteria` and `_update_requirement_criteria` do not exist. `_create_requirement(uuid, jsonb, uuid)` is Phase 2.3's and is replaced with the same signature, so its grants survive the REPLACE |
| Self-hosted replica (`:55433`) | Dry run in a rolled-back transaction, then applied with `psql --single-transaction -v ON_ERROR_STOP=1`. Then `prisma migrate resolve --applied 20261003120000_workflow_intake_ops` with `DIRECT_URL` **and** `DATABASE_URL` set inline to the replica |
| Replica vs. `schema.prisma` | `prisma migrate diff --from-config-datasource --to-schema` = `accepted-drift.sql` + `DROP TABLE job_outbox`, **byte-identical** to the 1.7/1.8/2.2/2.3 result. This phase adds no drift |
| `pnpm db:generate`, `pnpm type-check` | Green (9/9 turbo tasks). `packages/api` has no `type-check` script of its own; a direct `tsc -p` on it keeps the one pre-existing unrelated error, `src/cache-revalidation.ts(36,7)` |
| `pnpm --filter @Gezalink/api vitest run` (no `DATABASE_URL`) | **3,231 passed, 188 skipped** (the 9 `*.db.test.ts` / R2 suites) |
| The same suite WITH the replica | `requirements.db.test.ts` 24/24, `requirements.test.ts` 21/21, `intake-sla.test.ts` 10/10. `actions-permissions.test.ts` grew to 34 as it picked up `actions/requirements.ts` and `actions/intake.ts` |
| The nine `*.db.test.ts` suites in parallel (`vitest run .db.test.ts`) | **179 / 179** |
| Mutation checks | Three. (1) `_normalize_requirement_criteria` reduced to a pass-through (no band swap, no enum filter): **2** cases red. (2) the same-customer check removed from `mergeRequirements`: 1 red. (3) `isAwaitingAdvisor` ignoring `qualified_at`: 1 red — the unit case that pins it apart from "someone clicked start". All restored; the function definitions were re-applied from the migration afterwards |
| `pnpm generate:api` | **No diff.** This phase adds no `http-map.ts` entry; the three new functions are `_*` core functions and are never routed |
| `pnpm lint` | `@Gezalink/auth#lint` fails — **pre-existing**, and verified so by stashing every change in this phase and re-running it (an ESLint 9 flat-config migration error, no rule violation). No other package has a `lint` script |
| `infra/scripts/verify-phase3.sh` | **CLOSED, on `claim-isolation.test.ts` alone** — the same single case Phase 2.3 recorded, which reproduces on a clean worktree of HEAD and is Prisma's interactive-transaction `maxWait` under 200 concurrent `withUser()` calls, not authorization. Every other check passes: the generated artefacts match their committed copies, and section C's database leg runs **179 tests with 0 skipped** |
| Replica afterwards | Every case rolls its transaction back. The two new SQL functions and the replaced `_create_requirement` are the only lasting change, plus the column and the enum label |
| Production | **Not applied** (same go-ahead and drift-gate caveat as 1.1). Queues behind 1.1–2.3 |

Production apply of 2.4, when approved (after 1.1–2.3):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261003120000_workflow_intake_ops/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261003120000_workflow_intake_ops)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
```

After re-extraction, `functions.sql` gains `_normalize_requirement_criteria`
and `_update_requirement_criteria` and `_create_requirement` changes body;
`live-schema.sql` gains `system_configuration.intake_sla_minutes` and the
`requirement_updated` enum label. `pnpm generate:api` must still produce no
diff, because none of the three functions is in `http-map.ts`.

---

## Phase 2.5: Advisor operations (2026-10-03)

**Status:** DONE. Spec and deviations: `stage-2.md` §Phase 2.5.

### What shipped

| Piece | Where |
|---|---|
| Migration (`_requirement_advisor_candidates`, `resolve_requirement_advisor` rewritten) | `packages/database/prisma/migrations/20261003130000_workflow_advisor_ops/` |
| Domain | `packages/api/src/domain/{assignment,activities,follow-ups,shortlist,listing-availability,advisor-queues}.ts`, re-exported from `domain/index.ts` |
| Server Actions | `packages/api/src/actions/advisor.ts` (21 actions) |
| Revoke hook | `role-assignment.ts#setAssignment` calls `handleAdvisorAssignmentChange` in its transaction |
| Tests | `follow-ups.test.ts`, `advisor-queues.test.ts`, `shortlist.test.ts`, `advisor-ops.db.test.ts` |

`assignment.ts`, `activities.ts`, `follow-ups.ts` and the migration were written
first in an earlier session; this session added the other three modules, the
actions, the hook and the tests, and found and fixed the two defects in deviation 7.

### Applying the migration

```bash
# Self-hosted replica (:55433) — applied this way, then recorded:
PGPASSWORD=devpassword psql -h localhost -p 55433 -U postgres gezalink \
  --single-transaction -v ON_ERROR_STOP=1 -f \
  packages/database/prisma/migrations/20261003130000_workflow_advisor_ops/migration.sql
(cd packages/database && DIRECT_URL=postgres://postgres:devpassword@localhost:55433/gezalink \
  pnpm exec prisma migrate resolve --applied 20261003130000_workflow_advisor_ops)
```

Do **not** run `prisma migrate deploy` against the replica: its `_prisma_migrations`
does not carry the early history, so deploy would try to replay all 70. Production:
`prisma migrate deploy` once Stage 2 ships (`CREATE OR REPLACE` + new function only,
no data change). **Not applied to production.**

### Verification

| Step | Result |
|---|---|
| `packages/api` type-check | One pre-existing error (`cache-revalidation.ts(36,7)`); none new |
| `pnpm type-check` (root) | 9/9 |
| `@Gezalink/api` suite, replica attached | 3,501 passed, 9 skipped (R2) |
| `advisor-ops.db.test.ts` | 32 passed. Includes both §2.5 acceptance tests: Scenario E (A → B: owner, one event, follow-ups moved, A FORBIDDEN, B's queue) and revocation (hand-on, pause when nobody is available, resume on reassignment, blocked/active move nothing, `new` briefs stranded) |

### For Stage 3

- The "Needs reassignment" admin list is `listRequirementsNeedingReassignment` /
  `getRequirementsNeedingReassignment`; it is derived, not stored.
- Surface `cards.byNextAction` and `NEXT_ACTION_LABELS` on the advisor dashboard;
  `getMyRequirements` takes `nextAction`, `status` and `q` filters.
- The candidate picker shows `tierLabel` and `load` because the resolver decides on
  them; show both.
- New error codes (bare snake_case, for the Stage 4 mobile copy maps where they
  reach mobile): `listing_not_active`, `listing_not_managed`, `shortlist_entry_not_found`.


---

## Phase 2.6: Showings (2026-10-03)

**Status:** DONE. Spec, deviations, and the removals made and deferred:
`stage-2.md` §Phase 2.6.

### What shipped

| Piece | Where |
|---|---|
| Migration (executor, customer and broker-calendar RPCs rewritten; `_cancel_showing`, `_reschedule_showing` new; `request_showing`, `_can_reschedule` dropped) | `packages/database/prisma/migrations/20261003140000_workflow_showings/` |
| Domain | `packages/api/src/domain/showings.ts`, re-exported from `domain/index.ts` |
| Server Actions | `packages/api/src/actions/showings.ts` (17 actions) |
| Rerouted legacy surfaces | `subcity-field.ts` (execution, reschedule, block/unblock), `showings.ts` (`cancelShowing`, `flagBypass`; old pipeline deleted), `assignment.ts#resolveDealCloser`, `public/showings.ts` |
| Mirrors | `partner-app/db/2026-10-03-showing-executor-assignment.sql`, `marketplace-app/db/2026-10-03-showings-customer.sql` (+ both READMEs) |
| Portal | `listing-contact.tsx` loses the two "Schedule viewing" buttons, `schedule-viewing-sheet.tsx` deleted (D2); `/admin/schedule` and its sidebar entry admit `advisor`; `schedule-month.tsx` knows the `advisor` rep role |
| Tests | `showings.test.ts` (38), `showings.db.test.ts` (34) |

### Applying the migration

```bash
# Self-hosted replica (:55433) — applied this way, then recorded:
PGPASSWORD=devpassword psql -h localhost -p 55433 -U postgres gezalink \
  --single-transaction -v ON_ERROR_STOP=1 -f \
  packages/database/prisma/migrations/20261003140000_workflow_showings/migration.sql
(cd packages/database && DIRECT_URL=postgres://postgres:devpassword@localhost:55433/gezalink \
  pnpm exec prisma migrate resolve --applied 20261003140000_workflow_showings)
```

Do **not** run `prisma migrate deploy` against the replica (its `_prisma_migrations`
lacks the early history). The two `db/` mirrors were also applied to the replica and are
idempotent. Production: `prisma migrate deploy` once Stage 2 ships — `CREATE OR REPLACE`,
two new functions and two `DROP FUNCTION`s, no data change. **Not applied to production.**

**Before deploying**, re-run `infra/scripts/extract-live-sql.sh` against production and
read `start_broker_showing`: the extracted copy in the repo has no geofence, the dated
file does (stage-2.md §2.6 deviation 4). The rewrite includes it.

### Verification

| Step | Result |
|---|---|
| `packages/api` type-check | One pre-existing error (`cache-revalidation.ts(36,7)`); none new |
| `pnpm type-check` (root) | 9/9 |
| `@Gezalink/api` suite, replica attached | 3,592 passed, 9 skipped (R2) |
| `showings.db.test.ts` | 34 passed. §2.6 acceptance: Scenario F1 (advisor books and executes: `executed_by_id`, advisor unchanged, requirement `active`, shortlist `interested`, no self-notification); Scenario F2 for a SubCity Admin, City Admin and Premium Broker (advisor told, advisor keeps the requirement); `needs_follow_up` creates the 24 h follow-up; executor reassignment before start (slot moves, one audit row, requirement untouched) and `executor_frozen` after; negatives `not_executor` (non-executor advisor, booking advisor, `super_admin`, blocked executor) and `executor_not_eligible`; no-show and owner-cancel leave the requirement `active`; customer cancel / confirm via `_actor_customer()`; `request_showing` and `_can_reschedule` are gone; the two core functions are `service_role` only |
| `showings.test.ts` | 38 passed: the matrix refuses `super_admin` on every physical step before any SQL, an executor-only actor may record `owner_cancelled` only, `bookShowing`'s every precondition |
| `route-rules.test.ts` | 43 passed |

### A defect found on the way

`advisor-ops.db.test.ts` ("carries continuity…", Phase 2.5) failed about half the time:
it assumed the resolver gave the first brief to one of two equally loaded advisors, but
the tiebreak is deliberately random. It now asserts that the continuity advisor **is
whoever actually took the first brief**. Test-only; no source change.

### For Stage 3

- Booking UI: `getExecutorCandidates` → pick (render `isSelf` as "I'll attend", `isDefault`
  with `fallbackReason` as the chip) → `getBookingContext` (slots on the chosen executor's
  calendar, `schedulable`) → `bookShowing`. `bookShowing` returns no SMS payload to the
  client; it sends it itself.
- "Showings to conduct" for advisors and admins alike: `getMyShowingsToConduct`.
- `/admin/schedule` now opens for `advisor`; the page's own-calendar and rep-picker code
  paths are unchanged apart from the extra role.
- New bare error codes (for the Stage 4 copy maps where they reach mobile):
  `requirement_not_active`, `executor_not_eligible`, `customer_not_registered`,
  `slot_in_past`, `already_started`, `showing_not_cancellable` (plus the existing
  `executor_frozen`, `not_executor`, `slot_taken`, `not_started`, `code_required`,
  `reason_required`, `code_mismatch`).
- Still to remove (stage-2.md §2.6 "Left"): `scheduling.ts`, the legacy `showings.ts`
  reads, `requirePortalActor`.

---

## Phase 2.7: Offers and negotiation (2026-10-03)

**Status:** DONE. Spec, deviations (15), and the removals made and deferred:
`stage-2.md` §Phase 2.7.

### What shipped

| Piece | Where |
|---|---|
| Migration (offer RPCs rewritten onto customer + requirement + `status_v2`; `draft_offer`, `confirm_offer_draft` and six helpers new; `submit_offer_on_behalf` re-signed; legacy-status trigger) | `packages/database/prisma/migrations/20261003150000_workflow_offers/` |
| Domain | `packages/api/src/domain/offers.ts`, re-exported from `domain/index.ts` and `package.json` exports |
| Server Actions | `packages/api/src/actions/offers.ts` (8 actions) |
| Cron | `packages/api/src/cron/offer-expiry.ts` rewritten: ladder on `status_v2` + `ghost_at`, exit through `exitGhostOffer`, TTL stage |
| Legacy surfaces | `offers.ts` (advisor scope by requirement; four legacy-signature wrappers), `ghost-offers.ts` (three wrappers; queue read kept), `domain/activities.ts` (offer loader re-homed) |
| Mirrors | `marketplace-app/db/2026-10-03-offers.sql`, `partner-app/db/2026-10-03-offers.sql` (+ both READMEs) |
| Tests | `offers.test.ts` (31), `offers.db.test.ts` (23); `advisor-offer-detail.test.ts` rewritten for the wrappers |

### Applying the migration

```bash
# Self-hosted replica (:55433) — applied this way, then recorded:
PGPASSWORD=devpassword psql -h localhost -p 55433 -U postgres gezalink \
  --single-transaction -v ON_ERROR_STOP=1 -f \
  packages/database/prisma/migrations/20261003150000_workflow_offers/migration.sql
(cd packages/database && DIRECT_URL=postgres://postgres:devpassword@localhost:55433/gezalink \
  pnpm exec prisma migrate resolve --applied 20261003150000_workflow_offers)
```

Do **not** run `prisma migrate deploy` against the replica. Both `db/` mirrors were also applied to
the replica and are idempotent. Production: `prisma migrate deploy` once Stage 2 ships — one
`DROP FUNCTION` (the lead-keyed `submit_offer_on_behalf`), nine new functions, one trigger, no data
change. **Not applied to production.** Run the Phase 1.8 backfill immediately after: the new
RPCs read `status_v2`, which an unbackfilled offer lacks.

### Verification

| Step | Result |
|---|---|
| `packages/api` type-check | One pre-existing error (`cache-revalidation.ts(36,7)`); none new |
| `pnpm type-check` (root) | 9/9 |
| `@Gezalink/api` suite, replica attached | 3,659 passed, 9 skipped (R2) |
| `@Gezalink/api-server` suite | 251 passed, 27 skipped (no database attached) |
| `offers.db.test.ts` | 23 passed. §2.7 acceptance: Scenario G (a property counter, an advisor on-behalf counter recorded as the customer's with the agent and a call record, a property-side ghost answered by an intake agent); `advisor_cannot_act_for_property_side` for an advisor, whatever the offer; owner-side on-behalf refused for an intake agent in another city, a SubCity Admin of another sub-city, the owner and the customer; customer-side refused for any advisor but the requirement's, `consent_required`, `invalid_call_outcome`, `invalid_party`; the offer's advisor name follows `_assign_requirement_advisor`; Send Offer goes `new → active` with an advisor assigned and a `send_offer` inquiry linked; a second offer attaches to the same requirement (D5); no advisor anywhere leaves the requirement `new`; draft / confirm (property side cannot read or list a draft; a stranger's confirm is `offer_draft_not_found`); withdraw, fall-through reopen and the advisor notified; legacy `status` derived from v2 on every write and left alone during a backfill; the lead-keyed signature is gone and the helpers are not callable by `anon` / `authenticated` |
| `offers.test.ts` | 31 passed: the queue scope per role, the matrix refuses before any SQL, D4 ahead of the matrix, the ghost ladder against a stub transaction (third dial exits, silent lister flagged, silent customer not, mid-sweep answer is a no-op) |
| Cron SQL | the two raw statements run against the replica in a rolled-back transaction (the cron itself needs committed data and a Next-free runtime; not run end-to-end) |

### For Stage 3

- Offers queue: `getOffersQueue(filter?)` (`awaiting_customer` / `awaiting_property` / `ghost` /
  `accepted` / `closed`) replaces `getAdvisorOfferQueue` and `getGhostOfferQueue`; `getOfferDetail`
  replaces `getAdvisorOfferDetail`. Rows carry `awaiting`, `ghost`, `callAttempts` and the
  requirement's advisor.
- Drafting: `draftOffer({ requirementId, listingId, amount, … })` → the customer confirms with
  `confirm_offer_draft` (a consumer RPC; mobile calls it, the portal's customer side will too).
- On behalf: `respondOnBehalf` (render the property-side option only for intake / SubCity Admin /
  super_admin; an advisor never sees it) and `submitOfferOnBehalf` take a requirement and a listing.
- The ghost dial bar keeps `logGhostCallAttempt(offerId, disposition, note)`; off-platform matches
  are `kind: 'offer' | 'inquiry'` now.
- New bare error codes: `offer_draft_not_found`, `offer_not_ghost`, `customer_not_registered`,
  `advisor_cannot_act_for_property_side`, `not_your_offer`.
- Still to remove (stage-2.md §2.7 "Left"): `offers.ts`, `ghost-offers.ts`.

---

## Phase 2.8: Deals and the finance boundary (2026-10-03)

**Status:** DONE. Spec, deviations (8) and open items: `stage-2.md` §Phase 2.8.

### What shipped

| Piece | Where |
|---|---|
| Migration (`listing_transactions.listing_id` no longer unique; `ck_deal_offer_required` NOT VALID; `close_broker_deal_v2`; `close_broker_deal` as a compat wrapper; agreement RPCs on `_require_agreement_capturer`; 4-arg `register_agreement_photo`; `confirm_closing_amount` via the offer's customer; `_require_scheduler` dropped) | `packages/database/prisma/migrations/20261003160000_workflow_deals/` |
| Domain | `packages/api/src/domain/deals.ts` |
| Portal | `transactions.ts#closeListingDeal({ offerId, … })`; `agreements.ts` (thin `callRpcAs`, the TS reserve logic deleted); `agreement-codes.ts`; `finance.ts#verifyDeal` fulfills the requirement in the same transaction; `advisor-deals.ts`; the close page takes `?offerId=` |
| Mirrors | `partner-app/db/2026-10-03-deals.sql`, `marketplace-app/db/2026-10-03-deals-customer.sql` (+ both READMEs) |
| Tests | `deals.test.ts` (12), `deals.db.test.ts` (13; D10 AG1/AG2/AG3, the four negatives, the deal test) |

### Applying the migration

```bash
PGPASSWORD=devpassword psql -h localhost -p 55433 -U postgres gezalink \
  --single-transaction -v ON_ERROR_STOP=1 -f \
  packages/database/prisma/migrations/20261003160000_workflow_deals/migration.sql
(cd packages/database && DIRECT_URL=postgres://postgres:devpassword@localhost:55433/gezalink \
  pnpm exec prisma migrate resolve --applied 20261003160000_workflow_deals)
```

Do **not** run `prisma migrate deploy` against the replica. Both `db/` mirrors are idempotent and
were applied to the replica. **Not applied to production.** Before it is: move the
`ck_deal_offer_required` timestamp literal to the real deploy time, and run the Phase 1.8 backfill
right after (the agreement and deal RPCs read `status_v2`).

### Verification

| Step | Result |
|---|---|
| `pnpm type-check` (root) | 9/9 |
| `@Gezalink/api` suite, replica attached | all passing (one 2.6 assertion updated: `_require_scheduler` is now gone) |
| `deals.db.test.ts` | 13 passed |
| `@Gezalink/api-server` suite | 251 passed, 27 skipped (no database attached) |

---

## Phase 2.9: Lifecycle cascades and crons (2026-10-03)

| | |
|---|---|
| Migration | `packages/database/prisma/migrations/20261003170000_workflow_cascades/` (listing cascade + trigger, `_expire_stale_requirements`, two `system_configuration` columns, `new/qualifying -> expired` edges, `requirements:` realtime trigger) |
| Crons | `cron/inquiry-expiry.ts` (renamed, lock 2009), `cron/requirement-expiry.ts` (new, lock 2013); `sla-breach` and `contact-attempt-expiry` deleted (package, `apps/api`, scheduler table, portal `/api/cron/*`); `showing-reminder` on `status_v2` |
| Realtime / notifications | `apps/api/src/realtime/authorize.ts` + test; `notifications.ts` templates; `NotificationBell` icons |
| Tests | `lifecycle-cascades.db.test.ts` (29); `route-surface.test.ts` now drives `inquiry-expiry` |

Applied to the replica with `psql --single-transaction` then `prisma migrate resolve --applied`. **Not applied to production.**
See stage-2.md §"Deviations (recorded while implementing 2.9)".

Verification: `@Gezalink/api` 3713 passed / 9 skipped, `@Gezalink/api-server` 278 passed, scheduler 4 passed (replica attached).
Known pre-existing noise: `tsc` in `packages/api` reports `cache-revalidation.ts` (`RequestInit.cache`); the portal's type-check lists stale `.next/` validator entries for the two deleted cron routes until `.next` is rebuilt.

**Follow-up (2026-10-03): the `requirement_expiring` sender.** Migration `20261003190000_workflow_requirement_expiring`
(`_warn_expiring_requirements`, `service_role` only), called best-effort from `cron/requirement-expiry.ts` after the
expiry sweep; `lifecycle-cascades.db.test.ts` +4 cases (33). Applied to the replica with `psql --single-transaction` then
`prisma migrate resolve --applied` (inline `DIRECT_URL`, output confirmed `localhost:55433`). **Not applied to production**;
apply it with `20261003170000`. `infra/postgres/extracted/` was not re-extracted (the function is not in `http-map.ts`).

---

## Phase 2.10: API registry and client regeneration (2026-10-03)

**Status:** DONE. Spec and deviations (8): `stage-2.md` §Phase 2.10. No migration.

| | |
|---|---|
| Registry | `apps/api/src/rpc/http-map.ts` (+5 routes, -`request_showing`, `serverBound`); `registry.ts`, `bind.ts`, `routes/v1/rpc-routes.ts` |
| Generated | `signatures.generated.ts`, `packages/api-client/src/generated.ts`, `openapi.json` (88 routes) |
| Extraction | `infra/postgres/extracted/functions.sql`, `functions-index.txt` (functions only, from the replica) |
| Errors | `apps/api/src/errors.ts` status mapping for the Stage 2 codes |
| Tests / gate | `registry`, `route-surface`, `error-contract`, `api-client/index.test.ts` updated; `verify-phase3.sh` expects 88 routes / 6 public |

### Before / at the Stage 2 deploy

```bash
# 1. After the migrations are applied to production, re-extract and confirm no generator diff.
set -a && . apps/portal/.env && set +a
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
pnpm generate:api && git diff --stat   # expect: nothing

# 2. Only once no legacy writer is reachable (Stage 3 has replaced the screens that call
#    property-requests.ts / contact-attempts.ts / callbacks.ts / availability.ts):
psql "$DIRECT_URL" -c 'ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_legacy_actions'
```

`apps/api` and `apps/scheduler` ship together (the job table changed in 2.9).

### Verification

| Step | Result |
|---|---|
| `infra/scripts/verify-phase3.sh` (replica attached) | all sections green, incl. 0 skipped api-server tests and 0 skipped `@Gezalink/api` database tests |
| `pnpm type-check` (root) | 9/9 (after clearing stale `apps/portal/.next/types`, which still listed the two deleted cron routes) |
| `pnpm --filter @Gezalink/api-client type-check:rn` | clean |
| generated-artefact staleness test | green once the three generated files are staged (it asks git whether they moved) |

---

## Phase 4.2: partner-app on the offer-keyed surface (2026-10-07)

**Status:** code-complete, device pass outstanding. Spec and 12 deviations: `stage-4.md` §Phase 4.2.

| | |
|---|---|
| Migration | `packages/database/prisma/migrations/20261007100000_workflow_partner_offer_keyed/` (`list_deal_payment_accounts_v2`, `get_deal_commission_preview_v2`, `get_offer_agreement`; `get_broker_showing` + `accepted_offer_id`; `list_broker_slots` without `leads`, phone after the OTP) |
| Registry | `http-map.ts` +3 routes (88 → 91); `signatures.generated.ts`, `packages/api-client/src/generated.ts`, `openapi.json`; `infra/postgres/extracted/` spliced by hand |
| API | `routes/v1/documents.ts`: the designated closer may presign the agreement photo (`mayPresignAgreementPhoto`) |
| App | `partner-app`: routes `agreement/[offerId]`, `close-deal/[offerId]`; v2 offer / showing state; offer-keyed payloads |
| Mirror | `partner-app/db/2026-10-07-partner-offer-keyed.sql` (+ README) |
| CI | `.github/workflows/partner-ci.yml` (new) |
| Tests | `partner-offer-keyed.db.test.ts` (6), `documents-presign.test.ts` (4), four new `partner-app/src/lib/__tests__` files; pins in `registry`, `route-surface`, `error-contract`, `api-client/index.test.ts`, `verify-phase3.sh` |

### Applying the migration

```bash
PGPASSWORD=devpassword psql -h localhost -p 55433 -U postgres gezalink \
  --single-transaction -v ON_ERROR_STOP=1 -f \
  packages/database/prisma/migrations/20261007100000_workflow_partner_offer_keyed/migration.sql
(cd packages/database && DIRECT_URL=postgres://postgres:devpassword@localhost:55433/gezalink \
  pnpm exec prisma migrate resolve --applied 20261007100000_workflow_partner_offer_keyed)
```

Applied to the replica only. **Not applied to production.** It needs `20261003140000` and `20261003160000`
first. After the production apply, re-extract (`infra/scripts/extract-live-sql.sh`); the three new functions
and two changed bodies were spliced into `functions.sql` by hand, with owner `postgres` as in the rest of the file.
Ship `apps/api` before (or with) the partner-app build: the new screens call the three new routes.

### Verification

| Step | Result |
|---|---|
| `partner-app`: `tsc --noEmit`, `eslint .`, `npm test`, `expo export --platform android` | clean / clean / 53 passed / bundles |
| `@Gezalink/api` suite, replica attached | **3,812 passed, 9 skipped** (R2 only) |
| `@Gezalink/api-server` suite | all pass except the git-based generated-artefact check, which stays red until the generated files are staged |
| `@Gezalink/api-client` | 22 passed; `type-check:rn` clean |


---

## Phase 4.3: Compatibility window and forced update (2026-10-07)

**Status:** code and tooling ready; **the window is not open.** Nothing below the first table has
happened yet, because it needs the app stores and production.

| Item | Result |
|---|---|
| Stage 4 build version | `marketplace-app` and `partner-app` bumped `1.0.0` → `1.1.0` (`app.json`, `package.json`, lockfile). Both were still `1.0.0`, so a floor could not have told a Stage 4 build from an old one. `runtimeVersion` policy is `appVersion`: 1.1.0 builds do not take 1.0.0 OTA updates, which is intended |
| Floor mechanism | `GET /v1/config/min-version?app=…` reads `MOBILE_MIN_VERSION_MARKETPLACE` / `MOBILE_MIN_VERSION_PARTNER`, default `1.0.0` (blocks nobody). Both apps fail **open** on a network error. Documented in `apps/api/.env.example` and `infra/env/api.env.example`; the per-app override is covered by `phase8-routes.test.ts` |
| Legacy-call counter | `apps/api` writes a `legacy_rpc_call` warn line (`{ legacy_rpc: <name> }`) for every request to `create_contact_attempt`, `close_broker_deal`, `list_deal_payment_accounts`, `get_deal_commission_preview`, counted before auth so a 401 still counts. List: `apps/api/src/rpc/legacy.ts`, pinned to `registry.test.ts`'s `KEPT_FOR_OLD_BUILDS` |

### Procedure (in order; do not reorder)

1. Deploy `apps/api` (with the Stage 2 + 4.1/4.2 migrations on the target database) **first**; the 1.1.0 builds call routes that do not exist before it.
2. Submit both 1.1.0 builds. Wait until both are **approved and live** in the stores.
3. Set `MOBILE_MIN_VERSION_MARKETPLACE=1.1.0` and `MOBILE_MIN_VERSION_PARTNER=1.1.0` on `apps/api` and restart. Verify:
   `curl "$API/v1/config/min-version?app=partner"` returns `1.1.0`. Record the date below. Raising it before step 2 completes locks users out with nothing to update to.
4. Daily, count legacy traffic: `grep legacy_rpc_call <api log> | jq -r .legacy_rpc | sort | uniq -c`. Any hit resets the 7-day clock.
5. After 7 consecutive days with no hit, Stage 5.3 may drop the four RPCs and the legacy `status` / `actor_role` output fields.

### Record (fill in; leave blank until it is true)

| Event | Date | Who / evidence |
|---|---|---|
| marketplace-app 1.1.0 live in stores | | |
| partner-app 1.1.0 live in stores | | |
| Floor raised to 1.1.0 (both) | | |
| Day 1 of zero legacy calls | | |
| Day 7 of zero legacy calls | | |

### Caveats

- A `legacy_rpc_call` only proves old builds are *calling*, not who: users who never update stay blocked, by design. The floor is the control; the log is the evidence.
- The log covers the four RPCs. The legacy `status` / `actor_role` *fields* (`get_my_offers`, `get_offer_thread`, `owner_list_offers`) are served by routes the new builds also use, so they cannot be counted per route. They are safe to drop by the same date because every build that reads them is below the floor.
- Retention: confirm the API log retention is at least 7 days, or the 7-day evidence cannot exist.

---

## Phase 5.2: Cutover (2026-10-07)

Migration `packages/database/prisma/migrations/20261007120000_workflow_cutover/` (mirror:
`marketplace-app/db/2026-10-07-workflow-cutover.sql`). **Not applied to production.**

| Plan step | Done as |
|---|---|
| Role data | `profiles`: `call_center_agent` → `intake_agent`; `direct_owner` → `tenant` + `is_owner` (guarded on the label existing: production still has it until `20261002120000` lands). `ba_session.portalRole` rewritten too (the same stamp `syncSessionClaims()` writes), so no live session keeps the old string; the only lag is the 5-minute cookie cache. A DO block aborts the migration if any row or session still holds an old value. |
| Rename `call_center_assignments` | → `intake_city_assignments`; pkey, unique, index and `fk_intake_city_assignment_city` renamed to the Prisma defaults. Prisma `IntakeCityAssignment`. |
| Rename `call_center_on_behalf_actions` | → `on_behalf_actions`; indexes/pkey renamed. Prisma `OnBehalfAction`. |
| Enum | `CallCenterActionType` → `OnBehalfActionType`, `offer_decline` → `offer_reject`. **Deviation:** `RENAME TYPE` + `RENAME VALUE` instead of the plan's recreate. Same end state, no table rewrite, history keeps its meaning. |
| Function bodies | Re-created from the replica's own `pg_get_functiondef` with mechanical renames: `respond_offer_on_behalf`, `submit_offer_on_behalf`, `_agreement_capturers`, `notify_overdue_showings`, `owner_create_listing`. The last also fixes a latent bug: `v_role <> 'direct_owner'` raised 22P02 for non-owners once the label left the enum. |
| Deploy | Code on this branch references only the new names (Prisma accessors `intakeCityAssignment` / `onBehalfAction`, role `intake_agent`). Migration and builds must go out as one release. |
| Scheduler | Job list was already renamed in Stage 2 (`inquiry-expiry`, `requirement-expiry`, …); nothing to change. Pause before, resume after. |

**Rehearsal (replica `:55433`).** First in a rolled-back transaction with a `call_center_agent` profile and a live session
(role, session stamp, renames, enum labels, 0 stale function bodies verified), then for real with
`psql --single-transaction`, then `prisma migrate resolve --applied` with `DIRECT_URL` set to the replica.
`prisma migrate diff` shows no drift on the renamed objects. `pnpm test` (unit) green; `packages/api` suite with
`DATABASE_URL` set: 60 files / 3747 tests pass. `apps/api` suite: all pass except `generated-freshness` (fails on any
uncommitted generated file, which pre-dates this phase) and one flake of the 200-way `claim-isolation` under parallel
load (passes alone).

**Left on purpose for 5.3:** `call_center_agent` / `direct_owner` stay in `"UserRole"`; `_require_call_center_agent`
and `resolve_offer_advisor` (uncalled) still name the old role. Display-only exceptions that keep the old spelling:
`user-meta.tsx` label/colour and `AuditLogTable` role filter, because `audit_logs` rows are never rewritten.
**5.3 pre-check:** `agreement_events.actor_role` is also typed `UserRole`; its enum rebuild fails if any row holds a
dropped label. Count them first.

Production apply, when approved (maintenance window, scheduler paused, in this order):

```bash
set -a && . apps/portal/.env && set +a
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261007120000_workflow_cutover/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261007120000_workflow_cutover)
# then deploy portal + apps/api from this branch, resume the scheduler
```


---

## Phase 5.3: Contract migration (2026-10-08)

Migration `packages/database/prisma/migrations/20261008100000_workflow_v2_contract/` (mirror:
`marketplace-app/db/2026-10-08-workflow-v2-contract.sql`). Applied to the **replica only**. **Not applied to production.**

### What it does (one transaction, `psql --single-transaction`)

| Step | Result |
|---|---|
| 0. Preflight | Refuses to run on: a retired role still in use; an offer/showing without customer, requirement or state; an agreement without an offer; a lead-only lister task; a post-Stage-2 deal without an offer; rows that would violate the three new showing CHECKs; **any legacy row or dropped column with no `legacy_crm_archive` snapshot**. A photographed agreement with no bound code is a `WARNING` (see caveats). |
| 1. `OfferActorRole` | `tenant` → `customer`, `owner` → `property` (label rename, no row rewrite). New helpers `_offer_actor_role(text)` / `_offer_actor_label(enum)` and `_is_my_customer(uuid)` (RLS cannot read `customers`). |
| 2. Functions dropped | `create_contact_attempt`, `close_broker_deal`, 3-arg `register_agreement_photo`, `list_deal_payment_accounts`, `get_deal_commission_preview`, `get_my_applications`, `_attach_or_create_offer_lead`, `resolve_offer_advisor`, `adopt_guest_activity`, `expire_contact_attempts`, `_require_call_center_agent`, `fn_offer_legacy_status` (+ its trigger), `_offer_legacy_status`. The plan listed 7 + 2; the other four read `leads` and could not survive the drop. |
| 3. `offers` | Dropped `tenant_id`, `assigned_advisor_id`, `lead_id`, legacy `status`; `status_v2` → `status` (type `OfferStatusV2` → `OfferStatus`); `customer_id` / `requirement_id` / `status` NOT NULL, default `submitted`. Indexes re-created on `(listing_id, status)` and `(customer_id, status)`. |
| 4. `showing_requests` | Dropped `client_id`, `lead_id`, `assigned_subcity_admin_id`, `assigned_broker_id`, `owner_confirmed`, legacy `status`/`outcome`; `status_v2`/`outcome_v2` renamed; `assigned_rep_id` → `executor_id` (`fk_showing_executor`); `customer_id`/`requirement_id`/`status` NOT NULL; CHECKs `ck_showing_scheduled_has_executor`, `ck_showing_cancel_reason`, `ck_showing_executed_by`. |
| 5. Other tables | `lead_id` dropped from `agreements`, `listing_transactions`, `lister_verification_tasks`; `agreements.offer_id` NOT NULL; `ck_deal_offer_required` validated. |
| 6. Tables, enums | Eight legacy tables and eight legacy enums dropped. `legacy_record_map` and `legacy_crm_archive` kept. `UserRole` rebuilt without `call_center_agent` / `direct_owner` (label list read from the live enum, so a database with a different order or the older labels rebuilds in its own order). |
| 7. Guards and policies | `trg_offer_transition_guard` / `trg_showing_transition_guard` re-created on `status`; `offers_participant_select` / `offer_events_participant_select` re-pointed at `customers.profile_id`. |
| 8. Function bodies | 46 functions re-created from the replica's own `pg_get_functiondef` with the renames applied and per-function patches (customer-profile lookups for `tenant_id` / `client_id`, no legacy status writes, `code_not_bound`). A post-check scans **every** function body for a dropped identifier. |

`audit_logs` was not touched; the legacy `AuditAction` values stay in the enum, marked deprecated in `schema.prisma`.

### Deviations from the plan text

1. **RPC output keeps `tenant` / `owner`** for `viewer_role`, `actor_role`, `last_actor_role` (via `_offer_actor_label`). The plan says output changes in the same release, but the 1.1.0 builds that are the forced-update floor compare exactly those strings (`marketplace-app/src/types/offer.ts`, `partner-app/src/types/index.ts`); emitting `customer` / `property` would break every shipped build. Direct Prisma readers (portal domain layer, notifications) use the new labels. Remove `_offer_actor_label` at the next floor raise.
2. **`status_v2` / `outcome_v2` JSON keys stay** in `get_my_appointments`, `get_broker_showing` and `list_broker_slots` (aliases of the canonical column) — 1.1.0 reads them first and falls back to the legacy `status`. The legacy `status` / `owner_confirmed` / `lead_id` / `lead_ref` keys are gone. These are the **allowed exceptions for the 5.4 sweep** in `infra/postgres/extracted/functions.sql`, together with `save_agreement_draft`'s `lead_id` payload alias (offline drafts queued by an old build; resolved through `legacy_record_map`).
3. **`active_leads` → `open_offers`** on the broker listing card (`get_broker_listing`, `list_broker_listings`): the count of `submitted` / `countered` offers (stage-4.md deviation 10). partner-app updated; 1.1.0 builds hide the line when the key is absent.
4. **`code_not_bound` is now raised** by `close_broker_deal_v2` and `validateAndConsumeAgreementCode` (the compat bind-at-close branch is gone with the 3-arg photo overload). Mapped to 409 in `apps/api/src/errors.ts`; copy added to partner-app; `no_agreement_for_actor` (only the removed close path raised it) removed from the partner-app copy map.
5. **`customer_not_registered` is kept** in `draft_offer` / `submit_offer_on_behalf`. It was justified by `offers.tenant_id` NOT NULL, which is gone, but opening offers for phone-only customers touches contact exchange and tenant confirmation, so it is now a deliberate rule, not a constraint. Revisit when that is designed.
6. **Dropped functions beyond the plan list** (above, step 2) and the `apps/api` routes for them (87 routes now, 5 public; was 91 / 6). `apps/api/src/rpc/legacy.ts` and the `legacy_rpc_call` log line are deleted — nothing is legacy any more.

### Code changed with it

`schema.prisma` (models, enums, relations; `prisma migrate diff` against the migrated replica shows only the pre-existing FK-name drift); `packages/api` (deleted the dead lead / contact-attempt / callback / availability / customer-case / customer-identity / scheduling / ghost-offers / advisor-ownership modules and their tests; `lister-verification.ts`, `role-assignment.ts` (block/revoke only), `system-config.ts` (`CallCenterWorkingHours` → `IntakeWorkingHours`) and `listing-offers.ts` kept and moved to the requirement / customer model; the portal's public offer helpers are `state`-only); `apps/api` (compat routes, `legacy.ts`, pinned counts, regenerated `signatures.generated.ts` / `generated.ts` / `openapi.json`); `infra/postgres/extracted/functions.sql` + `functions-index.txt` spliced from the replica (the other extracted files are the **production** snapshot and are refreshed by `extract-live-sql.sh` against production after the real apply); `verify-phase3.sh` counts (87 / 5).

### Rehearsal and verification (replica `:55433`)

| Step | Result |
|---|---|
| Dry run in a rolled-back transaction | clean, post-checks pass; the post-check regex was confirmed to match 52 function bodies before the migration |
| Applied with `psql --single-transaction -v ON_ERROR_STOP=1`, then `prisma migrate resolve --applied` (`DIRECT_URL` and `DATABASE_URL` set inline to the replica) | recorded |
| One bug found by the suite and fixed in the generator (`start_broker_showing` used `c.profile_id` without joining `customers`); the corrected function section was re-applied | the migration file was regenerated; only the function section was re-run on the replica |
| `pnpm type-check` | 9/9 |
| `@Gezalink/api`, replica attached | 51 files passed, 9 skipped (R2); **3,647 passed** |
| `@Gezalink/api-server` | 291 passed (the 200-way `claim-isolation` flakes under turbo's parallel load and passes alone, as in 5.2) |
| `@Gezalink/api-client` (+ `type-check:rn`), core-sdk, auth, scheduler, portal vitest | 22 / 72 / 19 / 4 / 163 passed |
| `marketplace-app` / `partner-app`: `tsc`, `eslint`, tests | clean; 156 / 53 passed |

Test fixtures that inserted legacy columns were rewritten to the new shape (offers need a requirement; started showings need an executor, a schedule and `executed_by_id`). Tests that only covered the removed compat behaviour were replaced by assertions that it is gone.

### Production apply, when approved (maintenance window, after 5.1 and 5.2, scheduler paused)

```bash
set -a && . apps/portal/.env && set +a
# 5.1 must have just run: scripts/backfill-workflow-v2.ts --apply --final  (the preflight refuses without its snapshots)
docker run --rm --network host -v "$PWD":/w postgres:17 \
  psql "$DIRECT_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f /w/packages/database/prisma/migrations/20261008100000_workflow_v2_contract/migration.sql
(cd packages/database && pnpm exec prisma migrate resolve --applied 20261008100000_workflow_v2_contract)
infra/scripts/extract-live-sql.sh && infra/scripts/verify-schema-drift.sh
pnpm db:generate && pnpm generate:api && git diff --stat   # expect: nothing
# then deploy portal + apps/api from this branch together, resume the scheduler
```

Gate before running: 7 days of zero legacy RPC calls (Stage 4.3 record above is still blank), and `select count(*) from agreements a where a.status='photo_uploaded' and a.transaction_id is null and not exists (select 1 from agreement_codes c where c.agreement_id=a.id)` should be 0 (otherwise those agreements answer `code_not_bound` at close and must be re-photographed with a serial).

### Caveats and follow-ups

- **Hard-deleting a profile that is the executor of a confirmed / started showing now fails** (`ON DELETE SET NULL` would violate `ck_showing_scheduled_has_executor` / `ck_showing_executed_by`). Profiles are soft-deleted in the app; a hard delete must first hand the showing on with `_assign_showing_executor`. This is the plan's own constraint; the integrity test documents it.
- `trg_audit_legacy_actions` is still **disabled** on the replica (the Stage 2 note enables it once no legacy writer is reachable — that is now true; enable it with the production apply).
- Left for 5.4 / 5.5: remaining legacy i18n keys, the stale `packages/database/prisma/seed.js` / `run-seed.js` (already broken before this phase; `seed.ts` is the live one), `statusV2` (camel) field names inside `domain/offers.ts`, the historical `verify-phase1/2.sh` assertions on `create_contact_attempt` / `adopt_guest_activity`, `CallCenterOnBehalfParty` / `CallCenterActionOutcome` enum names, the `docs/` supersede headers, and the grep-sweep output.
- The pre-existing `react-hooks` lint errors in `apps/portal` (notifications list, next-viewing banner) are unrelated and untouched.


---

## Phase 5.4: Code deletion sweep (2026-10-08)

Migration `packages/database/prisma/migrations/20261008110000_workflow_naming_cleanup/` (mirror:
`marketplace-app/db/2026-10-08-workflow-naming-cleanup.sql`). Applied to the **replica only**; **not applied to production**
(apply it right after `20261008100000_workflow_v2_contract`, same window; both are pure-rename / drop steps).

### What changed

| Item | Result |
|---|---|
| Files named by the plan | `packages/api/src/leads.ts`, `apps/portal/components/call-center/`, `components/leads/` and the legacy cron routes were already gone (Stages 2–3 / 5.3). Also removed this phase: `packages/api` exports `./lead-closure`, `./callback-reason`, `./public/submit-property` (pointed at deleted files); `scripts/backfill-customer-identity.ts`; `core-sdk` `lead-ingestion` validator + exports (no consumer); `ui-web/src/portal/{Sidebar,TopBar}` (no consumer, listed `/portal/leads`); stale `prisma/{seed.js,run-seed.js,supabase_only.sql}` and `phase1_migration.sql` (unreferenced; `prisma.config.ts` seeds from `run-seed.ts`). |
| Database names | `CallCenterActionOutcome` → `OnBehalfActionOutcome`, `CallCenterOnBehalfParty` → `OnBehalfParty`, `OfferActorType.call_center` → `on_behalf`; orphan `fn_notify_lead_change()` dropped; 7 function bodies re-created (3 for the renames, 4 for stale comments). Code and `schema.prisma` follow. |
| Renames in code | `callCenterAgentIds` → `intakeAgentIds`, `getLeadSubmitLimit` → `getInquirySubmitLimit` (key `inquiry-submit`), `CallCenterWorkingHours` → `IntakeWorkingHours` (5.3), partner-app onboarding "lead" scene → "offer" scene, `AuditLogTable` / `user-meta` no longer list `call_center_agent`. Portal listing detail counts inquiries, not contact attempts. |
| Comments | Comment paragraphs that only described the replaced model ("Replaces `X`…", old→new tables) were removed from ~75 source files; provenance lives in git and `docs/new/`. |
| i18n | Portal catalogs: dropped `account.leads` and the retired showing stages (`dispatched`, `scheduled`, `bypassed`). Marketplace / partner catalogs had no lead / call-request / case keys left except partner `onboarding.badge.newLead` → `newOffer`. **See "Incident" below.** |
| Seed | `prisma/seed.ts` already carried no leads or contact attempts. Added an opt-in `SEED_DEV_FIXTURES=1` block: an `intake_agent` + city assignment, an `advisor` + `AdvisorProfile`, one customer and an active requirement owned by that advisor. Idempotent; run twice on the replica, then removed. Not part of a production seed. |
| Realtime | `apps/api/src/realtime/authorize.ts` already allows only `requirements:<id>`, `notifications:<id>`, `verifications:all`. The `leads:<id>` trigger function is dropped (above); comments and test names updated. The `notifications:` / `verifications:` triggers are not on the replica (it predates `20260929120000_realtime_notify_triggers`), so they could not be inspected there. |
| Dead code | `tsc --noUnusedLocals` on `packages/api`: removed the unused imports in `domain/activities.ts`, `public/listing-detail.ts`, `role-assignment.ts`; removed `DEFAULT_INTAKE_SLA_MINUTES_SETTING`. `ts-prune` is noise on this package (everything is a barrel or a subpath export), so only that one export was confidently unused. |
| Tests | Obsolete suites were deleted in 5.3 (`lead-closure`, `callback-reason`, `call-center-sla`, `customer-identity*`, advisor workload / case access / offer detail). This phase only renamed titles and trimmed comment blocks. |

### The sweep

`infra/scripts/verify-legacy-sweep.sh` is the plan's pattern over tracked and new source (`packages`, `apps`, `marketplace-app/src`, `partner-app/src`, `infra/postgres/extracted`), minus the exceptions below. **Output: empty (exit 0).**

```
$ infra/scripts/verify-legacy-sweep.sh
$ echo $?   # 0 lines printed
```

Exceptions, each deliberate (also written at the top of the script):

1. **Legacy-URL machinery (Stage 3.1):** `next.config.ts` redirects, `notification-link`, `route-rules`, `admin/legacy/[table]/[id]`, `legacy-record*.ts`.
2. **Deprecated `AuditAction` values** and what renders / filters them: the `schema.prisma` enum, `AuditLogTable`, `UserDetail` labels.
3. **Mobile 1.1.0 compatibility** (5.3 deviations): `status_v2` / `outcome_v2` / `showing_*_v2` JSON keys and their readers in both apps; the `contact_attempt_id` and `property_request_id` response keys; the offline-draft `lead_id` alias in `agreement-payload` / `agreement-draft-store`.
4. **Contact-channel config and OAuth:** `callCenterPhone` / `callCenterWhatsApp` / `callCenterTelegram` (the company number users dial), the `system_configuration` columns `call_center_phone`, `call_center_working_hours`, `contact_attempt_ttl_hours` (column renames were out of scope; `call_center_phone` is also an RPC output key), and every OAuth / React `callback`.
5. **Tests that assert something is gone** (they must name it): sidebar-nav, marketplace messages, registry, the "is gone" cases in the inquiries / deals / showings DB suites, the legacy-audit-action trigger test, `offers.test` (no `assigned_advisor`), and the compat-key tests.
6. **`legacy_record_map` source-table strings** and the compat output keys in the extracted `functions.sql`.

The extracted `live-schema.sql`, `indexes.sql`, `policies.sql`, `grants-*`, `rls-tables.txt`, `table-rowcounts.txt`, `accepted-drift.sql` and `triggers.sql` are the **production** snapshot and still name the legacy tables. They are excluded from the sweep until `infra/scripts/extract-live-sql.sh` is re-run against production after the real apply (5.3 post-migration step); only `functions.sql` / `functions-index.txt` come from the replica.

### Incident (data loss, partly reconstructed) — read this

While removing the `leads` key I ran `git checkout apps/portal/messages/{en,am}.json` to undo a noisy reformat. Those two files carried **uncommitted** Stage 3 edits, and the checkout discarded them. No editor history, build output or snapshot held a copy. I rebuilt what the code proves was missing: the 43 static keys that components request but the catalogs no longer had (`requests.*`, `appointments.advisor` / `detail.*`, `offers.thread.*`, `offers.status.*`, `account.navRequests` / `cardRequestsBody`, `common.loadMore*`), written to match how each component uses them (ICU params checked against call sites). **Limits:** (a) wording is mine, not the original; (b) in `am.json` those keys carry the **English text** as a placeholder, because I would not invent Amharic UI copy; (c) any key whose *value* was edited (rather than added) cannot be detected from code and is not restored. If you have the files in an editor's undo buffer or another clone, prefer them; otherwise `am.json` needs a translator pass on the keys listed above. Rule recorded in memory: never `git checkout` / `git restore` a path in this repo without `git diff` first — the working tree holds weeks of uncommitted work.

### Validation (replica `:55433`)

| Step | Result |
|---|---|
| `pnpm type-check` | 9/9 |
| `@Gezalink/api` | 3,642 passed, 9 skipped (R2). The one failure per full run is `requirements.db.test.ts`, which passes 24/24 alone and flakes under parallel load |
| `@Gezalink/api-server` | 291 passed alone (`claim-isolation` flakes when other suites run beside it, as in 5.2 / 5.3) |
| `api-client` (+ `type-check:rn`), `core-sdk`, `auth`, `scheduler`, portal vitest | 22 / 72 / 19 / 4 / 163 passed |
| `partner-app` / `marketplace-app` | `tsc` clean, `eslint` clean, 53 / 156 tests pass |
| `pnpm lint` | **not green, pre-existing:** `@Gezalink/auth` has no ESLint config file (ESLint 9 migration) and `apps/portal` has 4 `react-hooks` errors in `notifications-list` / `next-viewing-banner` / one more; neither area is touched by 5.4 |
| A replica fault found on the way | my seed validation left the seed's super-admin profile (`…0001`) on the replica, which `sql-core.db.test` assumes absent; deleted it. The seed's `Addis Ababa` / `Bole` rows may also be mine; they are harmless to the suites |


---

## Phase 5.5: Documentation cleanup (2026-10-08)

Documentation only. No migration, no code, nothing to apply to production.

| Plan task | Done as |
|---|---|
| `CLAUDE.md` | Role hierarchy now `intake_agent` / `advisor` (no `call_center_agent`, no `direct_owner`), with the relational-authority rule. New section "Brokerage workflow domain" (the entity chain, never write a status directly, SQL core + guard triggers, one owner per concept, composite FKs, the permission-matrix rule, legacy provenance and the sweep script). `@Gezalink/api` export description now names `domain/*`, `actions/*`, `public/*`. Lead / call-center references removed. `marketplace-app/CLAUDE.md` role table and the "lead capture" section updated to the inquiry model. |
| `docs/architecture/workflow.md` | New, canonical. Sections: model, entities, state machines and the guard mechanism, where writes live, roles and the full permission matrix, flows (entry, delegation, offers, agreement capture vs finalize, deal and finance), jobs and derived SLA, surfaces, provenance, invariants (each with its enforcer), rules for changing the system, known limits. Facts were checked against `schema.prisma`, `permissions.ts`, the scheduler table, `route-rules.ts`, `http-map.ts`, `realtime/authorize.ts` and the migrations rather than copied from the plan. |
| Superseded headers | Added to all twelve files: `docs/crm/01–04`, the third-order review, `advisor-role-implementation-plan.md`, `advisor/sep_25_implementationplan.md`, `callcenter/sep_25_implementationplan.md`, `call_center_audit_sep_22.md`, `managed-offer-audit.md`, `managed-offer-p0a-handoff.md`, `managed-offer-todo.md`. Text below the header is untouched. |
| `db/` READMEs | Every 2026-10 file was already indexed by the phase that added it. Added a "which files are historical" section to both READMEs: the rule (files dated before 2026-10-03 are historical wherever they touch removed objects; re-emit from `functions.sql`, never replay) and the explicit list (30 marketplace, 18 partner). The stale "workflow rewrite lives in `20261002*`" paragraph in the marketplace README was replaced by it. |
| Plan status lines | README: IN PROGRESS, with what is outstanding. `stage-5.md`: IN PROGRESS; 5.1 marked NOT RUN, 5.5 DONE. |
| Memory index | Updated `workflow-rewrite-stage5-status`; `advisor-module-plan-status` marked superseded. |

### Deviations

1. **Stage 5 is not "complete".** 5.1 (the final production backfill) has not run and `backfill-report-final.md` does not exist; the README status says so rather than claiming a finished rewrite.
2. **`infra/scripts/verify-legacy-sweep.sh` exit code.** It exited 1 when clean (the last `grep -v` found nothing to print), contradicting the "exit 0" recorded under 5.4. It now captures the output and exits 1 only when something matches. Output and the exception list are unchanged.
3. **`workflow.md` still contains two retired-looking strings**, both real current names: the config column `contact_attempt_ttl_hours` and the `status_v2` / `outcome_v2` JSON keys that the shipped 1.1.0 mobile builds read (§12 lists the latter as a known limit to remove at the next floor raise). The doc is otherwise free of removed concepts.
4. Section numbers in `workflow.md` are cited from `CLAUDE.md` (§5, §5.3); renumbering the doc needs those updated.

### Verification

| Check | Result |
|---|---|
| `infra/scripts/verify-legacy-sweep.sh` | empty output, exit 0 |
| Retired-term grep over `docs/architecture/workflow.md` | the two hits in deviation 3 |
| Files and tests the doc names (`permissions.ts`, `route-rules.ts`, `authorize.ts`, the msisdn fixture, `actions-permissions.test.ts`, `permissions-doc-parity.test.ts`, the sweep script) | all exist |
| Trigger and function names in the doc (`trg_*_transition_guard`, `get_legacy_record`, `_executor_candidates`, …) | checked against the migrations / `functions.sql` |

---

## Phase 6.1: Automated test completion (2026-10-08)

Run against the self-hosted replica (`:55433`, post-5.3 schema), `DATABASE_URL` attached.

| Command | Result |
|---|---|
| `pnpm type-check` | green (9/9) |
| `pnpm lint` | green (5/5; 0 errors) |
| `pnpm test` (now `turbo run test --concurrency=1 && pnpm test:scripts`) | green: `@Gezalink/api` 3643 passed / 9 skipped (`storage-r2`, needs R2 credentials), `apps/api` 303, `core-sdk` 72, `api-client` 22, `portal` 163, `auth` 19, `scheduler` 4, scripts 8 |
| `infra/scripts/verify-phase3.sh` | passes (`Gate OPEN` is the success wording), twice in a row (0 skipped for want of a database) |
| `marketplace-app`: tsc, eslint, jest | clean / 0 errors (1 warning) / 156 passed |
| `partner-app`: tsc, eslint, node:test | clean / clean / 53 passed |
| `infra/scripts/verify-schema-drift.sh` | **CLOSED, not re-baselined.** Part A fails on table/RLS counts because `table-rowcounts.txt` and `rls-tables.txt` are still the production snapshot (the rule recorded under 5.4); B/C fail on the same snapshot plus the 24-vs-80 migration-history comparison. Function signatures (A) are identical. Goes green only after `extract-live-sql.sh` runs against production after the real apply. |

### Suite map (plan table → file that actually holds it)

The plan's file names were not all used. Nothing below was left without coverage; the genuinely missing suites were written (marked NEW).

| Plan suite | Where |
|---|---|
| transitions (unit) | the transition tables live in SQL (`workflow_transitions`); covered by `transition-guards.db.test.ts` and `sql-core.db.test.ts` (every edge through `_transition_*`), plus the preconditions/planners in `requirements-core`, `offers-core`, `deals`, `showings`, `customers` unit suites. No TypeScript copy of the tables exists, so no `transitions.test.ts` |
| action gate lint | `actions-permissions.test.ts` |
| requirement ownership | `advisor-ops.db.test.ts` (reassignment, follow-ups move, old advisor denied, revoke → reassign/pause) |
| cascades | `lifecycle-cascades.db.test.ts` |
| crons | **NEW** `apps/api/src/__tests__/cron-workflow.test.ts`; `requirement-expiry` rule also in `lifecycle-cascades`, `inquiry-expiry` in `inquiries.db` |
| migration | **NEW** `scripts/__tests__/backfill-workflow-v2.test.ts` + `fixtures/legacy-crm.sql` |

### Defects found by the new tests (all fixed)

1. **`offer-expiry` cron 500'd on every run** since 5.3: `packages/api/src/cron/offer-expiry.ts` still joined `offers.tenant_id` (dropped). It runs hourly in production.
2. **Backfill step 8b crashed** (`customer_name_required`) for a lead-less offer whose customer was created from a profile: `_find_or_create_customer` does not copy the profile name. `findOrCreateCustomer` now falls back to the profile's name and fills a blank name.
3. **Backfill wrote a bogus second `initial_assignment`** when the newest lead in a group had no advisor but an older one did. The group owner is now the latest lead that has one.
4. `packages/auth` had no ESLint config (so `pnpm lint` could never pass); four React-compiler errors in `next-viewing-banner.tsx` and `notifications-list.tsx`.

Both 2 and 3 matter for the real 5.1 run, which has not happened.

### Test infrastructure notes

- `cron-workflow.test.ts` runs the whole file against a throwaway **clone** of the database (the crons write through the global Prisma client). It needs a CREATEDB role: `SELFHOST_SUPERUSER_URL` (exported by `verify-phase3.sh`) or `DATABASE_URL` itself. The clone is dropped by a detached process after the worker exits.
- `backfill-workflow-v2.test.ts` clones `BACKFILL_TEMPLATE_DB` (default `rehearsal_pre`, the schema-only pre-contract database) and skips if it is absent. Run `pnpm test:scripts`. The script gained `--report-out=<path>`.
- DB-attached runs are serialized (`fileParallelism: false` in `packages/api` and `apps/api`; `--concurrency=1` in root `test`). Before this, `claim-isolation` and `requirements.db` failed intermittently under parallel load; every one passed on its own.
- **Open:** an interrupted run left committed rows on the replica `gezalink` database: 7 cities named `T closer …` and their children from `designated-closer.db.test.ts`. They are harmless to the tests but pollute the replica; a cleanup was not run (the attempt was refused), so remove them by hand if wanted.

## Production apply of Stage 5 (2026-10-08)

**Gate bypassed:** the Stage 4.3 seven-day zero-legacy-RPC wait was waived by the owner on 2026-10-08. Reason: pre-production, zero live users, test data only. Recorded here because the 4.3 record table was not filled in.

- Applied to the Supabase production database by hand (`psql --single-transaction -v ON_ERROR_STOP=1` + `prisma migrate resolve --applied`), never `migrate deploy`. Backups: `~/gezalink-backups/20261002T045652Z` (pre-rewrite), `20261008T120719Z` (pre-apply), `post-stage5-20261008T131835Z` (final, sha256 `9e7e77ac…bc0a3`).
- Auth users moved to Better Auth with `migrate-auth-users.ts` (UUIDs and bcrypt hashes preserved). The REST-API migrations were applied too.
- **P1001 incidents:** `prisma migrate resolve` failed with P1001 against the Supabase pooler several times (first at `20261003140000_workflow_showings`). The SQL had already applied each time (symptom on re-run: "already exists"). Fixed by re-running `resolve --applied` with retries, not by re-running the SQL. A duplicate `_prisma_migrations` row was deleted by hand beforehand.
- Backfill `--apply --final` run: 6 leads and 27 contact attempts became 3 customers, 6 requirements, 28 inquiries. Report: `backfill-report-final.md`. Legacy tables dropped; `legacy_record_map` and `legacy_crm_archive` kept.
- `trg_audit_legacy_actions` enabled on production. `extract-live-sql.sh` re-run; `accepted-drift.sql` re-baselined (the new drift is a strict subset of the old; nothing new). `verify-schema-drift.sh` against the restored dump (`gezalink_post5`): **Gate OPEN**.
- Still to do by the owner: deploy portal and `apps/api` from this branch together; shred `~/gezalink-cutover/*.csv` after logins are verified.

## Phase 6.2 (started 2026-10-08)

The post-Stage-5 dump is restored on the replica as database `gezalink_post5` (`pg_restore --no-owner --no-privileges`, 142 ignored errors, all Supabase-only schemas `cron`/`vault`/`auth`; restore drops grants, so check privileges on production, not on this copy).

Done so far (SQL checks, 6.2 tasks 2, 6 and 7):
- `enum_range("UserRole")` has no `call_center_agent`; `_require_scheduler` is gone (count 0).
- The `SECURITY DEFINER` wrappers with no inline check (`mark_agreement_*_signed`, `register_agreement_photo`) delegate to `_mark_agreement_signed` / `_register_agreement_photo`, which carry the check. `resolve_requirement_advisor`, `list_cities`, `list_sub_cities`, `get_boost_options`, `get_public_offer_counts` are public reads by design.
- **Finding F1:** on production, `anon`/`authenticated` can still EXECUTE seven `_*` functions: `_broker_tier`, `_is_my_customer`, `_offer_actor_label`, `_offer_actor_role`, `_require_broker`, `_slot_bounds`, `_slot_index`. Six are pure or `auth.uid()`-scoped. `_broker_tier` is `SECURITY DEFINER` and returns the tier of any broker id to an anonymous caller (low-grade information disclosure). Proposed fix is `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` on all seven after checking none is called through PostgREST or an RLS policy. **Resolved 2026-10-08** by migration `20261008140000_revoke_internal_helper_execute` (applied to production by hand, recorded). Six were revoked; `_is_my_customer` is kept for `authenticated` because the `offers` and `offer_events` RLS policies call it.
- `rg` for the retired showing/agreement symbols finds only comments, tests that assert their absence, and the `tenant_phone = coalesce(…)` agreement-edit payload in the contract migration (an update of the agreement's own column, not an auth check).

### 6.2 results (complete 2026-10-08)

Run on `gezalink_post5g_t`: the post-Stage-5 dump restored **with production's table and function grants copied on** (the dump itself carries no ACLs), plus `GRANT USAGE ON SCHEMA auth` for the replica's auth shim, and the single real active advisor revoked (see below). Full table: `authz-audit-report.md`, produced by `DATABASE_URL=… npx tsx scripts/audit/authz-matrix.ts --report-out=…`.

- **Matrix (task 1):** 65 actions x 11 principals, related/unrelated resource each. Revoked is denied everywhere; blocked is denied every write; showing start/verify/complete/no_show: assigned executor of each executing role allowed, same role unassigned and `super_admin` denied; agreement create/edit/sign/photo: capturer allowed, unrelated advisor, broker, subcity admin, intake agent and `super_admin` denied; the advisor is denied property-side actions.
- **Existing suites on the restored data (tasks 6, 6b, 3-5 in depth):** `packages/api` 3643 passed (agreement-authority, showing-executor, designated-closer, permission matrix and doc parity included); `apps/api` 303 passed (claim isolation, routes). On the unmodified restore, 8 tests fail only because production has one active platform advisor and those tests assume none ("no advisor available"); with that advisor revoked on a clone, all pass. Data-dependent, not an authorization defect.
- **Isolation (task 3):** two customers, each with requirement, offer and showing. `get_my_requirements`, `get_my_appointments`, `get_my_offers`, `get_my_notifications` return none of the other's ids, name or phone, and each returns the caller's own row (positive control). `get_offer_thread` / `get_offer_contact` / `get_offer_agreement` on the other's offer are denied or empty. Direct SELECTs as `authenticated` on offers, requirements, showings, customers, activities, follow-ups and contacts show no other customer's rows. Anonymous: denied or empty.
- **Linking (task 4):** phone verified at signup links the guest customer; a phone typed into the profile but unverified does not link and is not a verified contact.
- **Anti-leakage (task 5):** `get_broker_showing` before the OTP carries no phone and only the first name; no activity body or follow-up notes (marker strings) appear in 14 consumer, owner and broker RPC outputs; no public RPC reads activity body or follow-up notes (only `complete_broker_showing` writes an activity).
- **Stale roles (task 7):** `call_center_agent` is not in `UserRole`; `_require_scheduler` is gone.

**Findings (all closed 2026-10-08):**
- **F1:** fixed by `20261008140000_revoke_internal_helper_execute`.
- **F2:** `deal.close` lets `super_admin` through (matrix cell "✓ (support)"; portal `closeListingDeal` via `transactions.ts`). **Accepted by the owner as documented support access.** `CLAUDE.md` and `docs/architecture/workflow.md` §5.3 now state the exception; the mobile RPC `close_broker_deal_v2` stays strict (designated closer only); the audit asserts the exception.
- **F3:** `notify_saved_search_matches()` (definer, no actor check, callable by anon) fixed by `20261008150000_revoke_notify_saved_search_matches`: EXECUTE revoked from PUBLIC, anon, authenticated; `service_role` kept. Applied to production and recorded (one P1001 on `resolve`, retried).

**Phase 6.2 complete 2026-10-08.**

## Phase 6.3: Data-integrity audit (2026-10-08)

Script: `scripts/audit/data-integrity.ts`. Report: `integrity-audit-report.md`. Run against `gezalink_post5`, the unmodified post-Stage-5 restore:

```bash
DATABASE_SESSION_ROLE=postgres DATABASE_URL=postgres://postgres:…@localhost:55433/gezalink_post5 \
  npx tsx --conditions=react-server scripts/audit/data-integrity.ts --report-out=docs/new/implementation_plan/integrity-audit-report.md
```

(The restore carries no ACLs, so the audit connects as `postgres`. On a database with production's grants, leave `DATABASE_SESSION_ROLE` unset. The script writes nothing except one insert that it always rolls back.)

**Result: 70/70.**
- **A. The 18 SQL checks from the plan** each return 0 rows. Two extras: phone uniqueness is also checked for every contact kind, not just `phone`.
- **B. Constraints that make some checks impossible to fail**:
  - the `UNIQUE (kind, value)` index and the composite `(requirement_id, customer_id)` FKs on offers and showings exist;
  - the NOT NULLs and `ck_*` checks from 5.3 exist and are validated;
  - the four transition-guard triggers are enabled;
  - the eight dropped tables are gone and the two permanent ones remain;
  - a real insert of one phone under a second customer fails with `23505` (rolled back).
- **C. Report reconciliation.** `getRequirementsFunnel` (seven steps, still-open, exits) and `getIntakeReport` (totals, outcomes, requirement counts, backlog), called as `super_admin`, equal independent `COUNT(*)` SQL in every cell, and `received = handled + system-closed + open`.

**Check corrected while writing it.** The plan's traceability query joined `legacy_crm_archive.source_table` straight to `legacy_record_map.source_table`. The backfill also archives `<table>.legacy_columns` (the dropped columns of rows that survive), whose map entry is keyed by the plain table name, so that query reported 8 false orphans. It now strips the suffix; no real orphan exists.

**Limits of this evidence.**
- The restore holds 6 requirements, 3 offers, 3 showings, 1 deal and 0 agreements/codes. The D10 and cascade checks pass, but partly vacuously. The same script is the gate for a bigger copy, and the DB-backed suites from 6.1/6.2 are what exercise those rules with data.
- `STAGE_2_DEPLOY_TS` is taken as the finish time of `20261007120000_workflow_cutover` on this database (`2026-10-08T13:15:58Z`); override it by environment variable.
- "No error in the logs referencing a dropped table" was **not** checked: the replica has no production traffic. Check the production API/portal logs after the code deploy.

## Phase 6.4: End-to-end scenarios (2026-10-08)

Script: `scripts/audit/e2e-scenarios.ts` (+ `e2e-scenarios-impl.ts`, `e2e-scenarios-more.ts`). Report: `e2e-audit-report.md` (every step: actor, entry point, expectation, the DB row read back, PASS/FAIL).

```bash
npx tsx --conditions=react-server scripts/audit/e2e-scenarios.ts \
  --report-out=docs/new/implementation_plan/e2e-audit-report.md   # [--only=A,F1,EDGE] [--keep]
```

It clones `gezalink_post5g_t` (the post-Stage-5 restore with production's grants; override with `E2E_TEMPLATE_DB`) into a scratch database, **commits** as it goes (the consumer RPCs run on their own connection and cannot see an uncommitted fixture), and drops the clone from a detached process afterwards. The template is never written. Needs the `SELFHOST_SUPERUSER_URL` default (`postgres:devpassword@localhost:55433`) or the variable set.

**Result: 90/90 steps, on two consecutive runs.** A (14), B (12), C (4), D (8), E (7), F1 (3), F2 (5), F3 (4), AG (8), G (10), H (4), and the 11 edge cases. Each scenario's "must verify" column from the plan is an assertion on a row, not on a return value.

**What is real:** the `domain/*` functions on the global Prisma client; every consumer and partner RPC through `callRpcAs`; the real triggers, guards and SQL core; genuinely parallel connections for the race cases (6 simultaneous find-me, 2 intake agents, 2 reassigners, 2 offer responders, 2 tenant signatures).

**What is not covered (say so in the sign-off):**
- Screens and devices: the phone-width browser in F1, both Expo apps, SMS delivery (the OTP is read from the row). The legacy URL case checks the `next.config.ts` redirect rule and the `legacy_record_map` target, not an HTTP request.
- `verifyDeal` and `closeListingDeal` are `'use server'` behind a Better Auth session. City Finance verification is emulated as its two load-bearing writes (transaction and agreement to `verified`, then `fulfillRequirementForDeal` in the same transaction); closing goes through `close_broker_deal_v2`, the mobile RPC. Invoice, ledger and payout materialization are the finance suite's, not this one's.
- Clock: the 49-hour, 31-day and 120-day cases back-date columns.
- Volume: one city, three advisors, one premium broker.

**Where the plan's text and the system differ (the system's behaviour was asserted, and each is by design):**
- **Offer expiry.** A 31-day-idle offer is not expired by one cron pass: the ladder stamps `ghost_at` first, and `ghost_exit` follows after 5 days or 3 call attempts. `ttl_elapsed` applies only to backup-queued offers. The edge case asserts the two-pass path; the requirement stays `active` either way.
- **Find-me.** A second find-me from the same phone attaches to the same *customer* but always creates a new *requirement* (D5). Six parallel find-mes leave one customer and six requirements.
- **"Office"** is not a `PropertyType`; Scenario D uses `commercial`.
- **Customer interest in B** (shortlist `interested`) is recorded by the advisor: there is no consumer RPC for a shortlist verdict.

**Defects in the audit script found along the way (not in the product):** the first run's three failures were wrong expectations (error codes arrive wrapped as Prisma `P2010` and are unwrapped by `toAppError`; the offer ladder; the 360 scope below). A harness import that built the Prisma client before `DATABASE_URL` pointed at the clone made every domain call fail on a connection error, not write to another database; the import is now lazy.

### Finding F4 (accepted 2026-10-08): the customer 360 shows an advisor their colleague's requirement

Scenario D: a customer has two live requirements, owned by Advisor A and Advisor B. `getRequirementDetail(B's requirement, A)` is `FORBIDDEN` and A's queue omits it, but `getCustomer360(customer, A)` returns **both** requirements unclipped (`scope_limited: false`), including B's offers, showings and activity note bodies.

**Accepted by the owner as intended.** An advisor viewing the full Customer 360 sees the customer's complete context and history, even when they actively manage only one requirement, which lets them serve the person better. This matches the code's stated intent (`getCustomer360`: the owning advisor matches every place, so nothing is clipped) and the matrix cell `customer.read` = "customers with a requirement they currently own". "Each advisor sees only theirs" therefore holds for queues and requirement detail pages, not for the customer page.

Recorded in `docs/architecture/workflow.md` §5.3 (notes). No code change. The Scenario D audit step asserts this behaviour on purpose, so a future change that clips the 360 fails it and prompts a review.

### Minor, not fixed
- The header comment of `reportListingUnavailable` (`domain/listing-availability.ts`) still says the cascade "is deliberately not run here … until Phase 2.9"; the cascade runs (shortlist `unavailable`, offer `rejected`, showing `cancelled`, requirement `active` in edge case 2). Comment only.

**Phase 6.4 complete 2026-10-08 on the replica; F4 accepted.**

## Phase 6.5: Sign-off (2026-10-08)

`audit-report.md` answers the 14 gate questions. Owner decisions recorded: Question 1 satisfied by the owner's review of `workflow.md`; Questions 10 and 11 satisfied by waiver of the manual browser and device walks; the compat response keys (`contact_attempt_id`, `property_request_id`, `merged`) stay until a future client release; production code deploy and CSV shredding are done by the owner manually. `verify-phase3.sh` and `verify-schema-drift.sh` pass (the drift gate on a copy of the post-Stage-5 restore with the two later production migrations applied; scratch database `gezalink_post5_m`).

**Phase 6.5 and the workflow rewrite plan are complete 2026-10-08.**
