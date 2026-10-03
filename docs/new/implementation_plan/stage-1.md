# Stage 1: Foundation (Schema, Integrity, SQL Core, Backfill)

**Status:** IN PROGRESS (Phase 1.0 done 2026-10-02; 1.1–1.8 on the replica; production apply and the first backfill run pending; see `runbook.md`)
**Goal:** Add the whole target data model to the live database **alongside** the legacy model, with the database itself enforcing integrity:
- transition guards;
- composite FKs;
- CHECK constraints;
- unique keys.

Build the SQL core functions every later stage calls, and an idempotent backfill.

**User-visible change:** none. No existing code path changes behaviour in this stage.

**Conventions for every phase in this stage:**

- All DDL lives in one hand-written migration per phase under `packages/database/prisma/migrations/2026MMDDhhmmss_<name>/migration.sql`.
  - Each migration is checked against `infra/postgres/extracted/live-schema.sql` before it is written.
  - Each is applied first to the self-hosted replica (`docker compose -f infra/docker-compose.selfhost.yml up -d && infra/scripts/provision-selfhost-db.sh`).
  - Each goes to production only with the user's go-ahead.
- `schema.prisma` is edited to match, followed by `pnpm db:generate`. **Never** run `prisma migrate dev`.
- After a migration is applied to production:
  1. `infra/scripts/extract-live-sql.sh`
  2. `infra/scripts/verify-schema-drift.sh` (update `accepted-drift.sql` only for drift you can explain)
- New tables:
  - `ENABLE ROW LEVEL SECURITY` with **no policies**, matching the `offers` posture: deny-all to `anon`/`authenticated`;
  - access only through `SECURITY DEFINER` functions and `service_role`.
- Every new `SECURITY DEFINER` function sets `search_path = public`, checks its actor explicitly, and raises **bare snake_case codes** (they become API).
- Mirror consumer-facing SQL into `marketplace-app/db/2026-MM-DD-<name>.sql` and broker-facing SQL into `partner-app/db/…`, with their `README.md` index updated.

---

## Phase 1.0: Preconditions and safety

**Status:** DONE 2026-10-02. Branch `workflow-rewrite`; backup, restore check and decisions recorded in `runbook.md`.

### Objective
Make the rewrite reversible and the working tree safe before any schema change.

### Scope
Git, backups, environment.

### Tasks

1. **Get the user's decision on the uncommitted working tree.** Commit, stash or branch it. `git status` shows dozens of modified and untracked files on `portal-audit-fixes`, including RBAC-critical `apps/portal/lib/route-rules.ts`.
   - Do not commit unilaterally.
   - Create a working branch `workflow-rewrite` from the agreed base.
2. **Take a full production dump before Stage 1's first production migration.** Use the existing Phase 0/1 tooling; `infra/scripts/migrate-data.sh` writes to local disk, so this needs the user's explicit OK. Record the file path and checksum in `docs/new/implementation_plan/runbook.md` (create it).
3. **Re-extract** `infra/postgres/extracted/` and confirm `table-rowcounts.txt` still matches the diagnosis (§1.2). If CRM row counts have grown materially, re-evaluate D9 before Phase 1.8.
4. **Confirm D1 and D2** with the user, or record that the defaults stand (see `workflow_diagnosis.md` §7). D6 (advisor executes) and D10 (agreement: advisor captures, closer finalizes) are already resolved. Record them in `runbook.md` as decided.

### Acceptance criteria
- Clean branch.
- Dump verified restorable on the self-hosted replica.
- Decisions recorded in `runbook.md`.

---

## Phase 1.1: Enums and role additions

**Status:** Applied to the replica 2026-10-02 (`20261002130000_workflow_enums`); production apply pending. See `runbook.md`.

### Objective
Create every enum the target model needs. Add `intake_agent` to `UserRole` without removing anything yet.

### Schema (CREATE)

```sql
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'intake_agent';   -- call_center_agent/direct_owner removed in Stage 5
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'showing_executor_changed';   -- D6: explicit executor assignment trail
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'requirement_status_changed';
ALTER TYPE "AgreementCodeStatus" ADD VALUE IF NOT EXISTS 'bound_to_agreement' BEFORE 'consumed_on_deal';  -- D10: form used, awaiting close
ALTER TYPE "AgreementEventType"  ADD VALUE IF NOT EXISTS 'code_bound' BEFORE 'code_consumed';            -- D10

CREATE TYPE "CustomerStatus"          AS ENUM ('active','inactive','blocked');
CREATE TYPE "ContactKind"             AS ENUM ('phone','email','telegram');
CREATE TYPE "RequirementStatus"       AS ENUM ('new','qualifying','active','paused','fulfilled','cancelled','expired');
CREATE TYPE "RequirementCloseReason"  AS ENUM ('found_elsewhere','budget_mismatch','no_longer_looking',
                                               'could_not_contact','customer_cancelled','merged','other');
CREATE TYPE "AdvisorChangeReason"     AS ENUM ('initial_assignment','manual_reassignment',
                                               'advisor_unavailable','advisor_revoked');
CREATE TYPE "RequirementListingStatus" AS ENUM ('suggested','interested','rejected','unavailable');
CREATE TYPE "RequirementListingSource" AS ENUM ('inquiry','advisor_match','showing','offer');
CREATE TYPE "InquiryChannel"          AS ENUM ('contact_property','send_offer','find_me',
                                               'phone_call','whatsapp','telegram','walk_in');
CREATE TYPE "InquiryOutcome"          AS ENUM ('linked','unreachable','spam','expired');
CREATE TYPE "ActivityType"            AS ENUM ('call','message','note','owner_outreach','legacy_event');  -- legacy_event: backfill-only history (diagnosis §8)
CREATE TYPE "ActivityDirection"       AS ENUM ('inbound','outbound');
CREATE TYPE "CallDisposition"         AS ENUM (/* exactly the values of packages/api/src/call-disposition.ts CALL_DISPOSITIONS */);
CREATE TYPE "FollowUpReason"          AS ENUM ('customer_requested','missed_call','needs_time_to_decide',
                                               'awaiting_document','internal_follow_up','other');
CREATE TYPE "FollowUpStatus"          AS ENUM ('scheduled','completed','missed','cancelled');
CREATE TYPE "OfferStatusV2"           AS ENUM ('draft','submitted','countered','accepted','rejected',
                                               'withdrawn','expired','fell_through');
CREATE TYPE "OfferCloseReason"        AS ENUM ('rejected_by_property','rejected_by_customer','competing_offer_won',
                                               'listing_unavailable','requirement_closed','customer_withdrew',
                                               'ghost_exit','ttl_elapsed');
CREATE TYPE "ShowingStatusV2"         AS ENUM ('requested','confirmed','in_progress','completed','cancelled','no_show');
CREATE TYPE "ShowingOutcomeV2"        AS ENUM ('interested','not_interested','needs_follow_up');
CREATE TYPE "ShowingCancelReason"     AS ENUM ('customer_cancelled','owner_cancelled','executor_unavailable',
                                               'listing_unavailable','requirement_closed','bypassed');
```

**`V2` suffix.** Postgres cannot drop enum values in place. The `V2` types sit beside the old ones during expand. Stage 5.3 drops the old types and renames `…V2` → the canonical name.

**`CallDisposition`.** Moves from a TypeScript-only list to a DB enum, because `activities.disposition` stores it. `call-disposition.ts` then derives its list from the Prisma enum.

### Removal
None yet. `call_center_agent`, `direct_owner` and the old enums are removed in Stage 5.3.

### Dependencies
1.0.

### Acceptance criteria
- Migration applies on the replica and on production.
- `pnpm db:generate` succeeds.
- `verify-schema-drift.sh` is green.

---

## Phase 1.2: Customer

**Status:** Applied to the replica 2026-10-02 (`20261002140000_workflow_customers`); production apply pending. See `runbook.md`.

### Objective
One canonical person record. Contacts are unique **across** channels.

### Schema (CREATE)

```sql
CREATE TABLE customers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name          text,                                   -- required before a requirement can go active (enforced in _transition_requirement)
  status             "CustomerStatus" NOT NULL DEFAULT 'active',
  blocked_reason     text,
  preferred_language "PreferredLanguage",
  preferred_channel  "CustomerContactChannel",               -- phone | whatsapp | telegram (existing enum)
  profile_id         uuid UNIQUE REFERENCES profiles(id) ON DELETE SET NULL,
  merged_into_id     uuid REFERENCES customers(id),
  created_by_id      uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_customer_blocked_reason CHECK (status <> 'blocked' OR blocked_reason IS NOT NULL),
  CONSTRAINT ck_customer_merged_inactive CHECK (merged_into_id IS NULL OR status = 'inactive'),
  CONSTRAINT ck_customer_not_self_merged CHECK (merged_into_id IS DISTINCT FROM id)
);

CREATE TABLE customer_contacts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind        "ContactKind" NOT NULL,
  value       text NOT NULL,          -- normalized: +251XXXXXXXXX | lower(email) | lower(telegram handle, no @)
  is_whatsapp boolean NOT NULL DEFAULT false,
  is_primary  boolean NOT NULL DEFAULT false,
  verified_at timestamptz,            -- set only from an OTP-verified profile phone / verified email
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_customer_contact_kind_value UNIQUE (kind, value),       -- ONE number → ONE customer (D7)
  CONSTRAINT ck_whatsapp_is_phone CHECK (NOT is_whatsapp OR kind = 'phone'),
  CONSTRAINT ck_phone_normalized CHECK (kind <> 'phone' OR value ~ '^\+251[0-9]{9}$'),
  CONSTRAINT ck_email_normalized CHECK (kind <> 'email' OR value = lower(value))
);
CREATE UNIQUE INDEX uq_customer_primary_contact ON customer_contacts(customer_id, kind) WHERE is_primary;
CREATE INDEX ix_customer_contacts_customer ON customer_contacts(customer_id);
```

**Prisma.** Model `Customer` (`@@map("customers")`) and model `CustomerContact` (`@@map("customer_contacts")`). Add the `Profile.customer Customer?` back-relation.

**Normalization.** Single source: `packages/core-sdk` `normalizeMsisdn` (already shared, Phase 6 of the REST migration). The SQL function `_normalize_phone(text)` in Phase 1.7 must produce byte-identical output. A shared fixture test in Phase 1.7 asserts this.

> **Correction (found in 1.2, resolved in 1.7: the reference is the new core-sdk `normalizeEthiopianPhone`).** `normalizeMsisdn` returns the SMS-gateway form `2519XXXXXXXX` (no `+`, no validation, never null). The stored form, `ck_phone_normalized` and `profiles.phone_number` are `+251XXXXXXXXX`, which is what `packages/api/src/public/auth-core.ts` `normalizePhone` produces. `_link_customer_profile` matches contacts against `profiles.phone_number`, so the parity reference for `_normalize_phone` must be `normalizePhone` (restricted to Ethiopian numbers: it also accepts foreign `+E.164`, which `ck_phone_normalized` rejects), or a new core-sdk function with that exact output. See `runbook.md` §Phase 1.2.

### RBAC
- Table: deny-all.
- Reads come through domain functions in Stage 2.

### Migration
None in this phase. Phase 1.8 populates it.

### Removal (later, Stage 5.3)
- `customer_identities` and `customer_contact_points` (0 production rows).
- `packages/api/src/customer-identity.ts`, `customer-identity-keys.ts`. The normalizers move to `domain/customers.ts`, built on `core-sdk`.

### Dependencies
1.1.

### Acceptance criteria
Inserting the same `+2519…` twice, even under different customers, fails with `uq_customer_contact_kind_value`.

---

## Phase 1.3: Requirement, shortlist, advisor history

**Status:** Applied to the replica 2026-10-02 (`20261002150000_workflow_requirements`); production apply pending. See `runbook.md`.

### Objective
The central customer-work object, with its single owner field and its property interactions.

### Schema (CREATE)

```sql
CREATE TABLE property_requirements (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id         uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  status              "RequirementStatus" NOT NULL DEFAULT 'new',

  -- criteria (typed; moved verbatim from property_requests + lead qualification)
  purpose             "ListingPurpose",
  property_types      "PropertyType"[] NOT NULL DEFAULT '{}',
  city_id             uuid NOT NULL REFERENCES cities(id),          -- scoping for intake queues
  primary_sub_city_id uuid REFERENCES sub_cities(id) ON DELETE SET NULL,  -- advisor routing
  budget_min          numeric(15,2),
  budget_max          numeric(15,2),
  bedrooms_min        int,
  bathrooms_min       int,
  area_min            int,
  area_max            int,
  move_in_from        date,
  move_in_to          date,
  occupant_count      int,
  notes               text,

  -- ownership: THE ONLY current-owner field in the system
  current_advisor_id  uuid REFERENCES profiles(id) ON DELETE RESTRICT,

  qualified_at        timestamptz,
  qualified_by_id     uuid REFERENCES profiles(id) ON DELETE SET NULL,
  last_activity_at    timestamptz NOT NULL DEFAULT now(),          -- drives expiry
  closed_at           timestamptz,
  closed_by_id        uuid REFERENCES profiles(id) ON DELETE SET NULL,
  close_reason        "RequirementCloseReason",
  close_note          text,
  merged_into_id      uuid REFERENCES property_requirements(id),
  fulfilled_deal_id   uuid UNIQUE,                                  -- FK added in 1.5 (listing_transactions)
  created_by_id       uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_requirement_id_customer UNIQUE (id, customer_id),  -- target of composite FKs
  CONSTRAINT ck_req_owner_when_live   CHECK (status NOT IN ('active','paused') OR current_advisor_id IS NOT NULL),
  CONSTRAINT ck_req_purpose_when_live CHECK (status NOT IN ('active','paused') OR purpose IS NOT NULL),
  CONSTRAINT ck_req_fulfilled_has_deal CHECK (status <> 'fulfilled' OR fulfilled_deal_id IS NOT NULL),
  CONSTRAINT ck_req_closed_fields CHECK (
      (status IN ('fulfilled','cancelled','expired')) = (closed_at IS NOT NULL)),
  CONSTRAINT ck_req_cancel_reason CHECK (status <> 'cancelled' OR close_reason IS NOT NULL),
  CONSTRAINT ck_req_other_needs_note CHECK (close_reason IS DISTINCT FROM 'other' OR close_note IS NOT NULL),
  CONSTRAINT ck_req_merged CHECK (merged_into_id IS NULL OR (status = 'cancelled' AND close_reason = 'merged')),
  CONSTRAINT ck_req_budget CHECK (budget_min IS NULL OR budget_max IS NULL OR budget_min <= budget_max)
);
CREATE INDEX ix_req_customer_status ON property_requirements(customer_id, status);
CREATE INDEX ix_req_advisor_status  ON property_requirements(current_advisor_id, status);
CREATE INDEX ix_req_city_status     ON property_requirements(city_id, status, created_at);  -- intake queue
CREATE INDEX ix_req_expiry          ON property_requirements(status, last_activity_at);

CREATE TABLE requirement_areas (                 -- additional preferred areas beyond primary_sub_city_id
  requirement_id uuid NOT NULL REFERENCES property_requirements(id) ON DELETE CASCADE,
  sub_city_id    uuid NOT NULL REFERENCES sub_cities(id) ON DELETE CASCADE,
  PRIMARY KEY (requirement_id, sub_city_id)
);

CREATE TABLE requirement_advisor_events (        -- append-only history; never "current"
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id  uuid NOT NULL REFERENCES property_requirements(id) ON DELETE CASCADE,
  from_advisor_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  to_advisor_id   uuid REFERENCES profiles(id) ON DELETE SET NULL,
  reason          "AdvisorChangeReason" NOT NULL,
  note            text,
  actor_id        uuid REFERENCES profiles(id) ON DELETE SET NULL,   -- null = system resolver
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_manual_reassign_note CHECK (reason <> 'manual_reassignment' OR note IS NOT NULL)
);
CREATE INDEX ix_req_adv_events ON requirement_advisor_events(requirement_id, created_at);

CREATE TABLE requirement_listings (              -- the shortlist / "property interactions"
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id uuid NOT NULL REFERENCES property_requirements(id) ON DELETE CASCADE,
  listing_id     uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  status         "RequirementListingStatus" NOT NULL DEFAULT 'suggested',
  source         "RequirementListingSource" NOT NULL,
  note           text,                         -- staff-only
  added_by_id    uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_requirement_listing UNIQUE (requirement_id, listing_id)
);
CREATE INDEX ix_req_listings_listing ON requirement_listings(listing_id);
```

**Why a shortlist table and not a mirror.** `requirement_listings` holds facts that exist nowhere else:
- an advisor recommended a property;
- the customer rejected it;
- the property turned out to be unavailable for this requirement.

Showings and offers do **not** duplicate their state into it. They only upsert the row's existence (source `showing`/`offer`) so the shortlist is complete. Listing availability itself stays a listing fact (`listings.last_verified_at` + `ListerVerificationTask`), not a requirement stage.

**Duplicate active intent.** This cannot be expressed as a unique index: a customer may legitimately have two rent requirements, say an office and an apartment. It is guarded by:
1. the D5 attach rule inside `_find_or_create_requirement`, serialized with `pg_advisory_xact_lock(hashtext('req:'||customer_id))`;
2. `merge_requirements` for corrections.

### Removal (later)
- Table `leads` and its enums (Stage 5.3).
- `qualification_source_lead_id` carry-forward: the code is deleted in Stage 2.

### Dependencies
1.2.

### Acceptance criteria
- Setting `status='active'` with a null advisor fails `ck_req_owner_when_live`.
- Composite FK target `(id, customer_id)` exists.

---

## Phase 1.4: Inquiry, activity, follow-up

**Status:** Applied to the replica 2026-10-02 (`20261002160000_workflow_inquiries_activities`); production apply pending. See `runbook.md`.

### Objective
- A lightweight record of what caused contact.
- One append-only activity log.
- One follow-up task table.

### Schema (CREATE)

```sql
CREATE TABLE inquiries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel         "InquiryChannel" NOT NULL,
  listing_id      uuid REFERENCES listings(id) ON DELETE SET NULL,
  customer_id     uuid REFERENCES customers(id) ON DELETE SET NULL,     -- null until identified (guest dial tap)
  requirement_id  uuid,
  profile_id      uuid REFERENCES profiles(id) ON DELETE SET NULL,      -- the signed-in submitter, if any
  device_id       text,
  contact_value   text,                                                 -- normalized, for rate limiting + identification
  contact_name    text,
  saved_search_id uuid REFERENCES saved_searches(id) ON DELETE SET NULL,
  message         text,                                                 -- the customer's own words (web form, legacy lead message)
  terms_accepted_at timestamptz,                                        -- consent record (legacy leads.tc_accepted_at; web forms that show T&C)
  ip              text,
  expires_at      timestamptz,                                          -- dial taps only (system_configuration.contact_attempt_ttl_hours)
  handled_at      timestamptz,
  handled_by_id   uuid REFERENCES profiles(id) ON DELETE SET NULL,      -- null = system (auto-linked / expired)
  outcome         "InquiryOutcome",
  outcome_note    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_inquiry_requirement FOREIGN KEY (requirement_id, customer_id)
      REFERENCES property_requirements(id, customer_id) ON DELETE SET NULL (requirement_id),
  CONSTRAINT ck_inquiry_handled CHECK ((handled_at IS NULL) = (outcome IS NULL)),
  CONSTRAINT ck_inquiry_linked  CHECK (outcome IS DISTINCT FROM 'linked' OR requirement_id IS NOT NULL),
  CONSTRAINT ck_inquiry_listing_channels CHECK (channel NOT IN ('contact_property','send_offer') OR listing_id IS NOT NULL),
  CONSTRAINT ck_inquiry_unreachable_note CHECK (outcome IS DISTINCT FROM 'unreachable' OR outcome_note IS NOT NULL),
  CONSTRAINT ck_inquiry_requirement_has_customer CHECK (requirement_id IS NULL OR customer_id IS NOT NULL)  -- added in 1.4, see below
);
CREATE INDEX ix_inquiries_open      ON inquiries(created_at) WHERE handled_at IS NULL;   -- intake inbox
CREATE INDEX ix_inquiries_customer  ON inquiries(customer_id, created_at);
CREATE INDEX ix_inquiries_listing   ON inquiries(listing_id, created_at);
CREATE INDEX ix_inquiries_device    ON inquiries(device_id, created_at);                 -- velocity guard
CREATE INDEX ix_inquiries_contact   ON inquiries(contact_value, created_at);            -- velocity guard
CREATE INDEX ix_inquiries_ip        ON inquiries(ip, created_at);

CREATE TABLE activities (                          -- append-only; no UPDATE/DELETE grants via any function
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id    uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  requirement_id uuid,
  inquiry_id     uuid REFERENCES inquiries(id) ON DELETE SET NULL,
  listing_id     uuid REFERENCES listings(id) ON DELETE SET NULL,
  offer_id       uuid REFERENCES offers(id) ON DELETE SET NULL,
  showing_id     uuid REFERENCES showing_requests(id) ON DELETE SET NULL,
  type           "ActivityType" NOT NULL,
  direction      "ActivityDirection",
  disposition    "CallDisposition",
  body           text,                             -- staff-only; never shown to customer or property side
  actor_id       uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_activity_requirement FOREIGN KEY (requirement_id, customer_id)
      REFERENCES property_requirements(id, customer_id) ON DELETE SET NULL (requirement_id),
  CONSTRAINT ck_activity_call_disposition CHECK (type <> 'call' OR disposition IS NOT NULL),
  CONSTRAINT ck_activity_outreach_offer   CHECK (type <> 'owner_outreach' OR (offer_id IS NOT NULL OR listing_id IS NOT NULL)),
  CONSTRAINT ck_activity_legacy_body      CHECK (type <> 'legacy_event' OR body IS NOT NULL)
);
CREATE INDEX ix_activities_customer    ON activities(customer_id, created_at DESC);
CREATE INDEX ix_activities_requirement ON activities(requirement_id, created_at DESC);
CREATE INDEX ix_activities_offer       ON activities(offer_id, created_at);
CREATE INDEX ix_activities_actor       ON activities(actor_id, created_at DESC);

CREATE TABLE follow_ups (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id    uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  requirement_id uuid,
  inquiry_id     uuid REFERENCES inquiries(id) ON DELETE CASCADE,   -- CASCADE, not SET NULL: see below
  reason         "FollowUpReason" NOT NULL,
  due_at         timestamptz NOT NULL,
  notes          text,
  status         "FollowUpStatus" NOT NULL DEFAULT 'scheduled',
  completed_at   timestamptz,
  assigned_to_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_by_id  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_follow_up_requirement FOREIGN KEY (requirement_id, customer_id)
      REFERENCES property_requirements(id, customer_id) ON DELETE CASCADE,
  CONSTRAINT ck_follow_up_one_context CHECK (num_nonnulls(requirement_id, inquiry_id) = 1),
  CONSTRAINT ck_follow_up_other_note  CHECK (reason <> 'other' OR notes IS NOT NULL),
  CONSTRAINT ck_follow_up_terminal    CHECK ((status = 'scheduled') = (completed_at IS NULL))
);
CREATE INDEX ix_follow_ups_assignee ON follow_ups(assigned_to_id, status, due_at);
CREATE INDEX ix_follow_ups_due      ON follow_ups(status, due_at);
```

**Corrections made while implementing 1.4.**
- `ck_inquiry_requirement_has_customer` is new. `inquiries.customer_id` is nullable, and with the default `MATCH SIMPLE` a composite FK is skipped when any column is NULL. Without the CHECK, `(requirement_id = X, customer_id = NULL)` would bypass `fk_inquiry_requirement` and could reference any requirement, or a nonexistent one. `activities` and `follow_ups` don't need it, because their `customer_id` is NOT NULL.
- `follow_ups.inquiry_id` is `ON DELETE CASCADE`. The original `SET NULL` cannot succeed: an inquiry-context follow-up has `requirement_id IS NULL`, so nulling `inquiry_id` always violates `ck_follow_up_one_context`. Every inquiry with a follow-up would then be undeletable, and the error would be a CHECK error rather than an FK error. CASCADE matches the requirement context.

### What these replace
| Replaces | By | Notes |
|---|---|---|
| `contact_attempts` | `inquiries` (channel `contact_property`) | |
| `property_requests` | `inquiries` (channel `find_me`) + its requirement | |
| `lead_submission_log` | velocity indexes on `inquiries` | |
| `offer_advisor_actions` | `activities` (type `owner_outreach`/`note`) | |
| `callbacks` | `follow_ups` | |
| `call-center-interactions.ts`'s four-table union | `activities` | |

The ghost-ladder **call-attempt count** stays derived from `on_behalf_actions` rows of type `ghost_call_attempt`. It is unchanged.

### Dependencies
1.3.

### Acceptance criteria
- A follow-up with both or neither context fails `ck_follow_up_one_context`.
- An activity whose `requirement_id` belongs to another customer fails the composite FK.

---

## Phase 1.5: Offer / showing / agreement / deal reshape (additive)

**Status:** Applied to the replica 2026-10-02 (`20261002170000_workflow_offer_showing_deal_reshape`); production apply pending. See `runbook.md`.

### Objective
Add the target columns and constraints to existing tables **nullable**, so old code keeps working until Stage 2. Tightening to NOT NULL happens in Stage 5.3.

### Schema (MODIFY)

```sql
-- offers
ALTER TABLE offers
  ADD COLUMN customer_id    uuid REFERENCES customers(id) ON DELETE RESTRICT,
  ADD COLUMN requirement_id uuid,
  ADD COLUMN status_v2      "OfferStatusV2",
  ADD COLUMN close_reason   "OfferCloseReason",
  ADD CONSTRAINT fk_offer_requirement FOREIGN KEY (requirement_id, customer_id)
      REFERENCES property_requirements(id, customer_id) ON DELETE RESTRICT,
  ADD CONSTRAINT uq_offer_id_listing UNIQUE (id, listing_id);     -- target of the deal composite FK
CREATE UNIQUE INDEX uq_offer_one_open_per_customer_listing
  ON offers(customer_id, listing_id) WHERE status_v2 IN ('draft','submitted','countered');
CREATE INDEX ix_offers_requirement ON offers(requirement_id, status_v2);

-- showing_requests
ALTER TABLE showing_requests
  ADD COLUMN customer_id     uuid REFERENCES customers(id) ON DELETE RESTRICT,
  ADD COLUMN requirement_id  uuid,
  ADD COLUMN requested_by_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  ADD COLUMN status_v2       "ShowingStatusV2",
  ADD COLUMN outcome_v2      "ShowingOutcomeV2",
  ADD COLUMN cancel_reason   "ShowingCancelReason",
  ADD COLUMN executed_by_id  uuid REFERENCES profiles(id) ON DELETE SET NULL,   -- who actually ran it (D6)
  ADD CONSTRAINT fk_showing_requirement FOREIGN KEY (requirement_id, customer_id)
      REFERENCES property_requirements(id, customer_id) ON DELETE RESTRICT;
-- assigned_rep_id is already the uniform executor field (any profile: advisor, broker,
-- subcity/city admin); it is renamed to executor_id in 5.3. executed_by_id is stamped by
-- start_broker_showing and must equal the executor at that moment (trigger below).
CREATE INDEX ix_showings_requirement ON showing_requests(requirement_id, status_v2);
CREATE INDEX ix_showings_executed_by ON showing_requests(executed_by_id);

-- agreements (D10): keyed by the offer ONLY. Requirement and customer are derived through
-- the offer, so no second link can disagree (diagnosis §9). NOT NULL for new rows is enforced
-- by save_agreement_draft in Stage 2 and tightened in 5.3.
ALTER TABLE agreements
  ADD COLUMN offer_id uuid REFERENCES offers(id) ON DELETE RESTRICT;
CREATE INDEX ix_agreements_offer ON agreements(offer_id);

-- agreement_codes (D10): the binding step between capture and close
ALTER TABLE agreement_codes
  ADD COLUMN bound_at    timestamptz,
  ADD COLUMN bound_by_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  ADD CONSTRAINT ck_code_bound CHECK (
    (status IN ('bound_to_agreement','consumed_on_deal')) = (agreement_id IS NOT NULL));
-- today agreement_id is set only at consumption; from Stage 2 it is set at binding (photo step)

-- listing_transactions (the Deal)
ALTER TABLE listing_transactions
  ADD CONSTRAINT fk_deal_offer_listing FOREIGN KEY (offer_id, listing_id)
      REFERENCES offers(id, listing_id) ON DELETE RESTRICT;  -- deal's offer must be ON this listing
ALTER TABLE property_requirements
  ADD CONSTRAINT fk_req_fulfilled_deal FOREIGN KEY (fulfilled_deal_id)
      REFERENCES listing_transactions(id) ON DELETE RESTRICT;
-- NOTE: the listing_id UNIQUE constraint is dropped in Phase 2.8 together with the
-- close_broker_deal / closeListingDeal rewrite (they rely on it for duplicate detection).

-- lister_verification_tasks
ALTER TABLE lister_verification_tasks
  ADD COLUMN requirement_id uuid REFERENCES property_requirements(id) ON DELETE SET NULL;

-- intake city scope (the table is renamed in Stage 5.3; here only the comment/semantics change)
```

**Corrections made while implementing 1.5.**
- `ck_offer_requirement_has_customer` and `ck_showing_requirement_has_customer` are new (`requirement_id IS NULL OR customer_id IS NOT NULL`). This is the same hole as 1.4's inquiries. `customer_id` is nullable on both tables during expand, and with `MATCH SIMPLE` a NULL `customer_id` skips `fk_offer_requirement` / `fk_showing_requirement`. Without the CHECK, the acceptance criterion below would hold only when the writer happened to set `customer_id`.
- `fk_deal_offer_listing` is `ON UPDATE NO ACTION`, not CASCADE. A cascade would silently rewrite a closed deal's `listing_id`, and `trg_lock_txn_financials` does not guard that column.
- **For Stage 2:** once codes are bound, voiding a `bound_to_agreement` code must clear `agreement_id` in the same UPDATE, or `ck_code_bound` rejects it. Today's `voidCode` only refuses `consumed_on_deal`.

**Status mapping.** Phase 1.8 backfills it; the Stage 2 RPCs maintain it.

| Old offer status | `status_v2` | `close_reason` |
|---|---|---|
| `awaiting_owner` | `submitted` | none |
| `awaiting_tenant` | `countered` | none |
| `ghost` | `submitted` or `countered` from `last_actor_role` (ghost = `ghost_at IS NOT NULL`) | none |
| `accepted` | `accepted` | none |
| `declined` | `rejected` | `rejected_by_property` / `rejected_by_customer` from `last_actor_role` |
| `auto_declined` | `rejected` | `competing_offer_won` |
| `withdrawn` | `withdrawn` | `customer_withdrew` |
| `expired` | `expired` | `ghost_exit` if `ghost_at` set, else `ttl_elapsed` |
| `fell_through` | `fell_through` | none |

| Old showing status (+ outcome) | `status_v2` | `cancel_reason` |
|---|---|---|
| `requested` | `requested` | none |
| `dispatched` / `scheduled` / `confirmed` | `confirmed` | none |
| `in_progress` | `in_progress` | none |
| `completed` + outcome `tenant_did_not_attend` | `no_show` | none |
| `completed` (other outcome) | `completed` | none |
| `cancelled` + outcome `owner_cancelled` | `cancelled` | `owner_cancelled` |
| `cancelled` (otherwise) | `cancelled` | `customer_cancelled` |
| `bypassed` | `cancelled` | `bypassed` (`is_suspicious_bypass = true` kept) |

### Removal (later, Stage 5.3)
- `offers.tenant_id`, `offers.assigned_advisor_id`, `offers.lead_id`, old `status`.
- `showing_requests.client_id`, `.lead_id`, `.assigned_subcity_admin_id`, `.assigned_broker_id`, `.owner_confirmed`, old `status`/`outcome`.
- `agreements.lead_id`.
- `listing_transactions.lead_id`.
- `lister_verification_tasks.lead_id`.

### Dependencies
1.4.

### Acceptance criteria
- Old code paths still pass `pnpm test` and `verify-phase3.sh` (nothing they write is constrained yet).
- An offer whose `requirement_id` belongs to another customer is rejected.

---

## Phase 1.6: Transition guards and integrity triggers

**Status:** Applied to the replica 2026-10-02 (`20261002180000_workflow_transition_guards`); production apply pending. See `runbook.md`.

### Objective
Make "no module mutates status directly" a database fact, for Prisma and SQL writers alike.

### Mechanism
- One table-driven guard trigger per entity, `BEFORE UPDATE OF status` (or `status_v2` during expand).
- It raises `illegal_transition` unless:
  1. `(OLD.status, NEW.status)` is a row in the entity's transition table; **and**
  2. the session variable `gezalink.transition` equals the entity name.

  The variable is set with `set_config('gezalink.transition', '<entity>', true)` **only** inside the sanctioned `_transition_*` functions (Phase 1.7).
- A direct `UPDATE … SET status` from anywhere else fails loudly.
- Terminal states have no outgoing rows, so they are immutable by construction.

```sql
CREATE TABLE workflow_transitions (            -- reference data, seeded by this migration, read-only
  entity text NOT NULL,                        -- 'requirement' | 'offer' | 'showing' | 'customer'
  from_status text NOT NULL,
  to_status text NOT NULL,
  PRIMARY KEY (entity, from_status, to_status)
);
```

### Transition tables (seeded)

**Requirement**

| from | allowed to |
|---|---|
| `new` | `qualifying`, `active`, `cancelled`, `expired` (abandoned intake, Phase 2.9) |
| `qualifying` | `active`, `cancelled`, `expired` (abandoned intake, Phase 2.9) |
| `active` | `paused`, `fulfilled`, `cancelled`, `expired` |
| `paused` | `active`, `fulfilled`, `cancelled`, `expired` |
| `fulfilled` / `cancelled` / `expired` | none (terminal; a returning customer gets a **new** requirement) |

**Offer** (`status_v2`)

| from | allowed to |
|---|---|
| `draft` | `submitted`, `withdrawn` |
| `submitted` | `countered`, `accepted`, `rejected`, `withdrawn`, `expired` |
| `countered` | `submitted` (customer counters back), `accepted`, `rejected`, `withdrawn`, `expired` |
| `accepted` | `fell_through` |
| `rejected` / `withdrawn` / `expired` / `fell_through` | none |

Turn semantics: `submitted` means the ball is in the **property side's** court; `countered` means it is in the **customer's** court. `ghost` is not a status: `ghost_at IS NOT NULL` on a `submitted`/`countered` offer.

**Showing** (`status_v2`)

| from | allowed to |
|---|---|
| `requested` | `confirmed`, `cancelled` |
| `confirmed` | `in_progress`, `cancelled` (rescheduling changes `scheduled_at`, not status) |
| `in_progress` | `completed`, `no_show`, `cancelled` (owner cancelled at the door) |
| `completed` / `cancelled` / `no_show` | none |

**Customer**: `active` ↔ `inactive`, `active` ↔ `blocked`, `inactive` ↔ `blocked`.

### Other integrity triggers

| Trigger | Rule |
|---|---|
| `trg_offer_advisor_consistency` | none needed: there is no advisor column on offers. |
| `trg_showing_executor_rules` | `BEFORE UPDATE` on `showing_requests`. (a) The executor (`assigned_rep_id` → `executor_id`) may change only while status is `requested`/`confirmed`; once `in_progress` or terminal it is frozen (`executor_frozen`). (b) `executed_by_id` may be set only on the transition into `in_progress`, and only to the current executor (`executed_by_mismatch`). (c) Once set, `executed_by_id` never changes. (d) Every executor change writes `audit_logs` `showing_executor_changed` (old/new executor, actor from `gezalink.actor`). **None of these touch `property_requirements`.** |
| `trg_requirement_touch` | `AFTER INSERT` on `activities`, `inquiries`, `showing_requests`, `offer_events` → `property_requirements.last_activity_at = greatest(last_activity_at, NEW.created_at)`. The expiry clock lives in one place. `greatest(…, NEW.created_at)` rather than `now()` so back-dated history from the backfill keeps its real recency (diagnosis §8.4). |
| `trg_audit_legacy_actions` | `BEFORE INSERT` on `audit_logs`: rejects the deprecated legacy `AuditAction` values (`lead_*`, `contact_attempt_*`, `property_request_*`, `callback_*`) once Stage 2 is live (`legacy_audit_action`). Historical rows keep them **unchanged** (diagnosis D9 principle 4). Enabled in Stage 2, not here, so old code keeps working during expand. |
| `trg_agreement_rules` | `BEFORE UPDATE` on `agreements`: `filled_by_id` and `offer_id` never change once set (`agreement_frozen_field`). This closes the `client_draft_id` hijack (diagnosis §6 item 12). |
| `trg_customer_merged_readonly` | Rejects new `property_requirements`/`inquiries`/`offers` for a customer with `merged_into_id IS NOT NULL`. |
| `trg_customer_blocked` | Rejects **self-serve** creation of requirements/offers for a `blocked` customer. Detected as: the session var `gezalink.actor_kind = 'customer'`, set by consumer RPCs. |

**Corrections made while implementing 1.6.**
- **Unchanged writes and NULL twins.** The guard triggers carry `WHEN (OLD.<col> IS DISTINCT FROM NEW.<col>)`, so a write that leaves the status unchanged (`SET status = status`, a full-record Prisma update) is not a transition.
  - `offers.status_v2` and `showing_requests.status_v2` start NULL during expand. NULL → any status is allowed, but only with the session variable set (Phase 1.8 backfill, Stage 2 RPCs).
  - Un-setting a status (→ NULL) is always `illegal_transition`.
- **`_transition_*` must reset the variable.** `set_config(…, true)` lasts for the whole transaction. Every `_transition_*` function in 1.7 must therefore reset `gezalink.transition` to `''` right after its UPDATE. Otherwise it would license every later status write to that entity in the same transaction.
- **Customer status needs a sanctioned writer** (resolved in 1.7: `_transition_customer`). Phase 1.7 lists no `_transition_customer`, but the customer guard needs one to set `gezalink.transition = 'customer'`. Add `_transition_customer` in 1.7, or set the variable inside Stage 2's block/merge functions.
- **Executor freeze during expand.** The freeze is judged on `status_v2` **or** the legacy `status`, OLD or NEW. Changing the executor in the same statement that starts the showing is also frozen. Today `assigned_rep_id` is written only on INSERT, so no current code path is affected.
- **`executed_by_id` rules.**
  - It may also be set while `gezalink.backfill = 'on'`, still only to the executor. Phase 1.8 step 9 stamps showings that started long ago, which is not a transition into `in_progress`.
  - New code `executed_by_frozen` for rule (c).
- **Frozen columns still follow their own FK.** "Frozen once set" exempts the column's own FK action (`ON DELETE SET NULL` / `ON UPDATE CASCADE` on `fk_showing_rep`, `fk_showing_executed_by`, `fk_agreement_filled_by`, `fk_agreement_offer`). A change is exempt only when the OLD referenced row no longer exists. Without this, deleting a profile would fail with a trigger error.
- **The executor audit is a separate AFTER trigger** (`trg_showing_executor_audit`). It records the final row, and only for a statement that succeeded. Actor: `gezalink.actor`, else `auth.uid()`, else NULL.
- **Customer write guards.**
  - `trg_customer_merged_readonly` also fires on `UPDATE OF customer_id`, because the 1.8 backfill attaches customers to existing offers by UPDATE. Its error code is `customer_merged`.
  - `trg_customer_blocked` raises `customer_blocked`.
  - Both read the customer `FOR SHARE`, so a concurrent merge or block cannot slip in between the check and the write.
- **`trg_audit_legacy_actions` is created DISABLED.** Stage 2 runs `ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_legacy_actions`. Its regex matches 17 legacy labels.
- **Intended behaviour change:** `trg_agreement_rules` rejects today's `save_agreement_draft` / `saveAgreementDraft` when a **different** actor re-saves an existing `client_draft_id`. That is the hijack this trigger exists to close.
- **For 1.7** (resolved in 1.7: the value was added): `_find_or_create_customer`'s `customer_merge_review` is not an `AuditAction` value. The existing value is `customer_identity_merge_review`. Add the new value in 1.7's migration or reuse the existing one.

### Tests (add to `packages/api/src/__tests__/` and run under `verify-phase3.sh` with a DB)
- `transition-guards.db.test.ts`:
  - every allowed edge succeeds through `_transition_*`;
  - every disallowed edge raises `illegal_transition`;
  - a raw `prisma.$executeRaw('UPDATE property_requirements SET status=…')` raises `illegal_transition`.

  As implemented:
  - The matrix is exhaustive: every ordered pair of enum labels, read from `pg_enum`.
  - Until 1.7 lands, "through `_transition_*`" means the same three steps those functions will run: set the variable, UPDATE, reset.
- `integrity-triggers.db.test.ts` (added) covers every other trigger in the table above.
- Both suites share `db-harness.ts`: one transaction, always rolled back, with a savepoint per expectation.
- `verify-phase3.sh` now asserts that the `*.db.test.ts` suites ran and none skipped.

### Dependencies
1.5.

### Acceptance criteria
The test file is green against the self-hosted replica.

---

## Phase 1.7: SQL core functions

**Status:** Applied to the replica 2026-10-02 (`20261002190000_workflow_sql_core`); production apply pending. See `runbook.md`.

### Objective
The single implementations every write path in Stage 2 calls.

### Functions (CREATE; all `SECURITY DEFINER`, `search_path=public`)

| Function | Contract |
|---|---|
| `_normalize_phone(text) → text` | E.164 `+251…`, or null. Byte-identical to `core-sdk` `normalizeEthiopianPhone` (see the 1.2 correction; not `normalizeMsisdn`); enforced by a shared fixture test (`packages/core-sdk/src/__fixtures__/msisdn.json`, read by both a vitest test and a SQL test). |
| `_find_or_create_customer(p_profile_id uuid, p_phone text, p_whatsapp text, p_telegram text, p_email text, p_name text, p_actor uuid) → uuid` | (1) Normalize. (2) `pg_advisory_xact_lock(hashtext('cust:'||key))` for every key, in sorted order (no deadlock). (3) Look up by `profile_id`, then by contact keys. (4) If **one** customer matches → add any missing contacts and fill a null name. If **none** → create the customer and its contacts. If **two or more** → return the strongest (profile > phone > email > telegram), write an `audit_logs` `customer_merge_review` row, and do **not** attach the conflicting contact. (5) Never returns null when at least one key or a profile is given; a failure raises. Replaces the "fails soft" resolver. |
| `_link_customer_profile(p_profile_id uuid) → uuid` | Called after sign-in or phone verification. Attaches `customers.profile_id` **only** via contacts equal to the profile's **verified** phone (`ba_user` phone-verified flag) or verified email. Marks those contacts `verified_at`. Sets `inquiries.profile_id` on the customer's guest inquiries. Replaces `adopt_guest_activity` and `public/adoption-sync.ts`. |
| `_find_or_create_requirement(p_customer uuid, p_listing uuid, p_channel "InquiryChannel", p_actor uuid) → uuid` | D5 rule under `pg_advisory_xact_lock(hashtext('req:'||customer))`. When creating, seeds purpose, property type, `city_id`, `primary_sub_city_id` and a budget band (listing price ±20%) from the listing. Upserts `requirement_listings(source='inquiry')`. |
| `_transition_requirement(p_id uuid, p_to "RequirementStatus", p_actor uuid, p_reason "RequirementCloseReason" DEFAULT NULL, p_note text DEFAULT NULL, p_deal uuid DEFAULT NULL) → void` | Sets the session var. Validates preconditions: `active` needs advisor + purpose + customer `full_name`; `fulfilled` needs `p_deal`; `cancelled` needs a reason. Stamps `closed_*`. Runs the **cascade** (Phase 2.9) for terminal targets. Writes `audit_logs` (`requirement_status_changed`). |
| `_transition_offer(p_id, p_to, p_actor, p_close_reason DEFAULT NULL) → void` | Session var + `updated_at`. Called only from offer RPCs. |
| `_transition_showing(p_id, p_to, p_actor, p_cancel_reason DEFAULT NULL) → void` | Session var + calendar-slot release on `cancelled`/`no_show`. Called only from showing RPCs. |
| `_assign_requirement_advisor(p_requirement uuid, p_advisor uuid, p_reason "AdvisorChangeReason", p_actor uuid, p_note text DEFAULT NULL, p_expected_current uuid DEFAULT NULL) → void` | `UPDATE … SET current_advisor_id = p_advisor WHERE id = p_requirement AND current_advisor_id IS NOT DISTINCT FROM p_expected_current`. Zero rows → raises `assignment_conflict` (this is the "two people reassign at once" guard). Validates the advisor is role `advisor` with `assignment_status='active'`. Inserts `requirement_advisor_events`. Notifies (in-app) the new advisor. |
| `resolve_requirement_advisor(p_requirement uuid) → uuid` | Tiers: (0) continuity, an active advisor already owning another **live** requirement of this customer; (1) advisor in `primary_sub_city_id`; (2) the requirement's city; (3) platform. Ties → lowest live-requirement load, then random. **No legacy `call_center_agent` tier.** Returns null only if zero active advisors exist; callers then leave the requirement in `new` and surface it in the intake inbox as "no advisor available". |
| `_require_staff(p_roles text[]) → uuid` | Generic actor gate: `auth.uid()` has one of the roles and `assignment_status <> 'revoked'`. Replaces `_require_call_center_agent`, which is deleted in Stage 5. |
| `_executor_candidates(p_requirement uuid, p_listing uuid) → table(profile_id uuid, kind text, tier int, is_default boolean, fallback_reason text)` | The D6 executor pool, all `assignment_status='active'`. Tiers: `current_advisor` (tier 0); `premium_broker` (the listing's premium `local_broker_id`); `subcity_admin` (the listing's sub-city); `city_admin` (the listing's city); `cover_advisor` (other active advisors whose `assigned_sub_city` is in the listing's city). `is_default` marks the delegate the existing cascade would choose (Premium Broker → SubCity Admin → City Admin, with the same blocked-skip semantics and `fallback_reason` as `resolveAssignmentChain`), so the UI can offer "I'll attend" vs. "Delegate to <default>". |
| `_require_showing_executor(p_showing uuid) → uuid` | Replaces `_require_scheduler` for showing execution. Returns `auth.uid()` iff it equals the showing's executor **and** the profile is active with role in (`advisor`, `local_broker`, `subcity_admin`, `city_admin`). Otherwise raises `not_executor`. **Role does not grant execution; assignment does.** Together with the agreement gates below, this leaves `_require_scheduler` with no callers; it is deleted in Stage 2. |
| `_designated_closer(p_listing uuid) → uuid` | SQL port of `resolveDealCloser` / `resolveAssignmentChain` (Premium Broker → SubCity Admin → City Admin, skipping blocked or revoked, the same `fallback_reason` semantics). The single closer authority for both the portal and partner-app. A parity test against the TS resolver runs until the TS copy is deleted in Stage 2. |
| `_agreement_capturers(p_offer uuid) → table(profile_id uuid, basis text)` | D10 rule 1. Active profiles that are: the offer's requirement's `current_advisor_id` (`basis='advisor'`); the `executed_by_id` of a `completed` showing with the same requirement and listing (`'showing_executor'`); `_designated_closer(listing)` (`'closer'`). Requires the offer to be `accepted` with `backup_queued_at IS NULL` (`offer_not_accepted`). Never includes `super_admin` or intake agents. |
| `_require_agreement_capturer(p_agreement uuid, p_step text) → uuid` | D10 rule 3. `p_step='create'`: `auth.uid()` ∈ `_agreement_capturers(offer)`. `'edit'` / `'tenant_signed'`: `auth.uid() = filled_by_id`. `'owner_signed'` / `'photo'`: `auth.uid() = filled_by_id` or `= _designated_closer(listing)`. Otherwise raises `not_agreement_capturer`. |
| `_bind_agreement_code(p_agreement uuid, p_serial text, p_actor uuid) → uuid` | D10 rule 3 (photo step). Locks the code row. Errors: `unknown_code`, `code_voided`, `code_already_consumed` (also when it is already bound to another agreement), and `wrong_owner` (unless `allocated_to_id = agreements.filled_by_id`). Sets `status='bound_to_agreement'`, `agreement_id`, `bound_at/by`, plus an `agreement_events` `code_bound` row. |
| `_assign_showing_executor(p_showing uuid, p_executor uuid, p_actor uuid, p_slot_start timestamptz DEFAULT NULL) → void` | Validates that `p_executor` is in `_executor_candidates` for the showing's requirement and listing (`executor_not_eligible`) and that the status is `requested`/`confirmed`. Moves or creates the `calendar_slots` row on the new executor's calendar (`uq_calendar_slot_owner_start` → `slot_taken`). Sets the executor and notifies the old and new executors. **Never writes `property_requirements`.** |
| `_actor_customer() → uuid` | The customer whose `profile_id = auth.uid()`. Raises `not_a_customer` if none (it calls `_link_customer_profile` first). |

**Corrections made while implementing 1.7.** The migration header lists them as deviations 1–12.
- **Phone reference.** `_normalize_phone` matches a new core-sdk `normalizeEthiopianPhone`, which returns `+251XXXXXXXXX` or null and agrees with `auth-core.ts#normalizePhone` wherever it accepts a number (a test holds all three to the fixture). `normalizeMsisdn` stays the SMS wire form.
- **New `AuditAction` values:** `customer_merge_review` and `customer_status_changed`.
- **Added functions.**
  - `_transition_customer(p_id, p_to, p_actor, p_reason)`: the 1.6 correction. `blocked` needs a reason (`block_reason_required`), and a merged customer can only be `inactive` (`customer_merged`).
  - Internal helpers: `_profile_active`, `_active_advisor`, `_customer_survivor`, `_profile_verified_contacts`, `_assignment_chain` (the cascade, shared by `_designated_closer` and `_executor_candidates`) and `_requirement_terminal_cascade`.
  - All of them get the same grants as the 18: `service_role` only.
- **A profile is the strongest customer key.** When `_find_or_create_customer` gets a profile, it first links it through `_link_customer_profile` (verified contacts only). If the profile still has no customer, it creates one for the profile. Any customer matched only through a **typed** contact is reported (`customer_merge_review`), never linked. Linking it would be the `adopt_guest_activity` hijack again (D7).
- **`_actor_customer` is strict.** It raises `not_a_customer` when the profile has no customer. Consumer RPCs that **create** work (Stage 2.3 `create_inquiry`, Stage 2.7 `submit_offer`) must call `_find_or_create_customer(auth.uid(), <verified phone/email>, …, <profile name>, auth.uid())` instead, or a first-time user's first offer fails.
- **The terminal cascade (Phase 2.9's table) is implemented here,** in `_requirement_terminal_cascade`, which `_transition_requirement` calls. It covers:
  - both blocking raises;
  - open offers → `withdrawn(requirement_closed)`;
  - other accepted offers → `fell_through`, with `report_fall_through`'s listing reopen (B3 guard, backup-queue revival);
  - unstarted showings → `cancelled(requirement_closed)` with slot release;
  - follow-ups → `cancelled`;
  - the cascade's in-app notifications, using existing template ids.

  It works on `status_v2` only: legacy `offers.status` / `showing_requests.status` are **not** mirrored, and Stage 2.7 decides how the compatibility window keeps them. The cascade is **skipped while `gezalink.backfill = 'on'`**, because Phase 1.8 sets each child row's own historical status.
- **`_transition_showing` stamps `executed_by_id`** (= the executor) in the same UPDATE that enters `in_progress`. `trg_showing_executor_rules` accepts the stamp only on that transition, so Stage 2.6's `start_broker_showing` must not try to set it separately. With no executor, it raises `executor_required`, except under backfill.
- **Same-state calls raise `illegal_transition`.** For example `_transition_offer(x, 'accepted')` on an accepted offer. Not-found codes:
  - `offer_not_found` / `showing_not_found` (existing);
  - `requirement_not_found` / `customer_not_found` (new).
- **Argument rules.**
  - `_transition_offer` requires `p_close_reason` for `rejected`/`withdrawn`/`expired` (`close_reason_required`) and refuses it otherwise (`invalid_input`).
  - `_transition_showing` requires `p_cancel_reason` for `cancelled` (`cancel_reason_required`).
  - `_transition_requirement` takes a reason only for `cancelled`/`expired`, and a deal only for `fulfilled`. It needs a note for `cancelled(other)` (`close_note_required`). It refuses a deal whose offer belongs to another requirement (`deal_requirement_mismatch`). An offer-less legacy deal is accepted, for Phase 1.8 step 11.
  - The `active` preconditions raise `advisor_required`, `purpose_required` and `customer_name_required`.
- **`_require_agreement_capturer('create')` checks a draft that already exists.** `save_agreement_draft` inserts it, then calls the gate; a raise rolls the insert back. Every step also requires the offer to be accepted and not backup-queued (`offer_not_accepted`), and the caller to be active.
- **`_bind_agreement_code`:**
  - requires `photo_uploaded` (`agreement_not_ready`, Stage 2.8's code);
  - is idempotent for the same form and agreement;
  - refuses a second code on one agreement (`agreement_already_bound`);
  - treats a code bound to another agreement as `code_already_consumed`.
- **`_assign_showing_executor`:**
  - mirrors the executor into the legacy `assigned_broker_id` / `assigned_subcity_admin_id`. Old `start_broker_showing` still accepts `assigned_broker_id = caller`, so a stale value would let a replaced broker start the showing;
  - also moves the time when given `p_slot_start` on the same executor, with no audit row;
  - does not notify the actor about their own change.
- **`_assign_requirement_advisor`:**
  - moves the requirement's open follow-ups from the old advisor to the new one (stage-2.md §2.5);
  - is a no-op (no event, no notification) when the advisor is unchanged;
  - raises `advisor_not_eligible`, `reassignment_note_required` and `requirement_closed`.
- **`_require_staff`** raises `unauthenticated` with no caller and `forbidden` otherwise. Blocked staff pass, because blocked means read-only and writes are gated by `assertActiveAssignment`.
- **"Active" means both status columns.** For advisors, and for the cascade's roles inside `_executor_candidates`, both the `profiles.assignment_status` mirror and the per-role row must be `active`. `_assignment_chain` itself reads only the per-role row, exactly like `resolveAssignmentChain` (parity).
- **Dependency:** `_link_customer_profile` reads `public.ba_user` (Better Auth's verification flags), which migration `20260928120000_better_auth_identity` creates. That migration is not on production yet (runbook §Phase 1.0, item 5).

### Tests
- `agreement-authority.db.test.ts` (D10):
  - an advisor who executed the completed showing creates, fills, records the tenant signature and the photo, and binds a code allocated to them;
  - a premium broker unrelated to the offer gets `not_agreement_capturer` on every step (this is today's hole);
  - the designated closer may record the owner signature and the photo on an advisor-captured agreement, but cannot edit its fields;
  - binding a code allocated to someone other than `filled_by_id` gives `wrong_owner`;
  - binding to an agreement whose offer is not accepted, or is backup-queued, gives `offer_not_accepted`;
  - `filled_by_id` / `offer_id` update attempts give `agreement_frozen_field`.
- `designated-closer.db.test.ts`: parity with `resolveAssignmentChain` across the blocked, revoked and missing-broker fixtures.
- `showing-executor.db.test.ts`:
  - the advisor (current owner) is in the candidate pool and can be assigned;
  - a non-candidate → `executor_not_eligible`;
  - after the showing starts, an executor change → `executor_frozen`;
  - `executed_by_id` ≠ executor → `executed_by_mismatch`;
  - no candidate operation changes `current_advisor_id`.
- `sql-core.db.test.ts`:
  - 20 parallel `_find_or_create_customer` for one phone → one row;
  - phone-vs-WhatsApp of the same number → one customer;
  - ambiguity → audit row, no merge;
  - unverified profile phone → **no** link;
  - D5 attach versus create;
  - `assignment_conflict` on a stale expected-current.
- Fixture parity test for `_normalize_phone`.

  As implemented:
  - 117 database tests across the six `*.db.test.ts` suites, all green on the replica: `sql-core` 32, `showing-executor` 14, `agreement-authority` 9, `designated-closer` 18, plus 1.6's 44.
  - `sql-core.db.test.ts` also drives every ordered pair of states through the **real** `_transition_*` functions (1.6's matrix used the harness stand-in). It checks that each call leaves `gezalink.transition` reset, and it covers the cascade, the resolver tiers, `_require_staff`, `_actor_customer` and the grants.
  - `designated-closer.db.test.ts` **commits** its fixtures, because the TS resolver reads through its own Prisma pool, and deletes them in `afterAll`. Its 16 scenarios reach every outcome `resolveAssignmentChain` has.
  - The concurrency test in `sql-core` commits 20 sessions and deletes the one customer they create.
  - The fixture is also read by core-sdk `phone.test.ts` and, for the `normalizePhone` agreement, by `auth-core.test.ts`.

### Dependencies
1.6.

### Acceptance criteria
All of the above green on the replica. `pnpm generate:api` is still green (these functions are internal; none are added to `http-map.ts` yet).

---

## Phase 1.8: Backfill script (history-preserving)

**Status:** Built and rehearsed 2026-10-02 (`20261002200000_workflow_legacy_map`, `scripts/backfill-workflow-v2.ts`, `infra/scripts/verify-workflow-backfill.sh`); applied to the replica, production apply and the first real run pending. See `runbook.md`.

### Objective
A deterministic, idempotent, re-runnable mapping that carries the **meaning** of every legacy CRM row into the new model and leaves a permanent trail from every old record to its new record(s) (`workflow_diagnosis.md` D9, §8). It runs in Stage 2 (initial) and Stage 5.1 (final delta).

### Scope
- New file `scripts/backfill-workflow-v2.ts`, run with `tsx --conditions=react-server`, the same way as `apps/api`.
- `infra/scripts/verify-workflow-backfill.sh`.
- Two **permanent** tables (in this phase's migration):

```sql
CREATE TABLE legacy_record_map (               -- permanent; never dropped (replaces workflow_backfill_map)
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_table text NOT NULL,
  source_id    uuid NOT NULL,
  target_table text NOT NULL,                  -- 'customers' | 'property_requirements' | 'requirement_listings' | 'inquiries'
                                               -- | 'activities' | 'requirement_advisor_events' | 'follow_ups' | <same table> | 'none'
  target_id    uuid,                           -- null only for relation = 'archived_only'
  relation     text NOT NULL CHECK (relation IN ('customer','requirement','inquiry','interaction','timeline',
                                                 'advisor_history','same_row','follow_up','archived_only')),
  note         text,
  migrated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_archived_only_note CHECK (relation <> 'archived_only' OR (note IS NOT NULL AND target_id IS NULL)),
  CONSTRAINT ck_target_present     CHECK (relation = 'archived_only' OR target_id IS NOT NULL)
);
CREATE UNIQUE INDEX uq_legacy_map ON legacy_record_map
  (source_table, source_id, target_table, relation, coalesce(target_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX ix_legacy_map_target ON legacy_record_map(target_table, target_id);

CREATE TABLE legacy_crm_archive (              -- permanent, append-only JSON snapshot of dropped rows/columns
  source_table text NOT NULL,
  source_id    uuid NOT NULL,
  row_data     jsonb NOT NULL,
  archived_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_table, source_id, archived_at)
);
-- Both: RLS enabled, no policies. Read only via get_legacy_record(source_table, source_id) (super_admin).
```

### Mapping (the complete old → new map is `workflow_diagnosis.md` §8.2–8.3; this is the execution order)

| Step | Source | Target(s) | Map relation(s) |
|---|---|---|---|
| 0 | every row of `leads`, `contact_attempts`, `property_requests`, `callbacks`, `offer_advisor_actions`, `lead_submission_log`, `customer_identities`, `customer_contact_points`; the to-be-dropped columns of `offers`, `showing_requests`, `agreements`, `listing_transactions`, `lister_verification_tasks` | `legacy_crm_archive` | none (snapshot; re-taken in 5.1, older snapshots kept) |
| 1 | each distinct person across `leads` (`authenticated_prospect_id`, `prospect_contact`, `prospect_email`, `prospect_name`), `offers.tenant_id`, `showing_requests.client_id`, `contact_attempts` with a contact or a profile; `customer_identities` (0) | `_find_or_create_customer` (actor = system). `full_name` from `prospect_name` / `profiles.full_name` | `customer` |
| 2 | `leads` grouped by `(customer, listing.purpose)`; `property_requests` (0) | one `property_requirements` per group. Criteria from the listing + lead qualification (§8.3). Status: `converted` → `fulfilled` if a verified deal exists, else `cancelled(other, 'legacy: converted without a verified deal')`; all leads `archived` → `cancelled` (reason per §8.3); `new/unlocked/contacted` → `new`; `qualified` and later → `active` | `requirement` |
| 3 | each lead's advisor history: `initial_assignment` at `leads.created_at`, then every `audit_logs` row `lead_advisor_reassigned` for that lead, in time order | `requirement_advisor_events` (back-dated `created_at`, original actor and note); final `current_advisor_id` = the last advisor if still an active `advisor`, else `resolve_requirement_advisor` + an `advisor_unavailable` event | `advisor_history` |
| 4 | each lead (its listing) | `requirement_listings` (status per §8.3, `note` = `closure_note`) | `interaction` |
| 5 | `contact_attempts` (**all 27**) | `inquiries` (`contact_property`; outcome per §8.3; converted rows linked to the converted lead's requirement) | `inquiry` |
| 6 | each lead **without** a converted contact attempt pointing at it | a synthesized originating `inquiries` row (channel from `source`, `message`, `terms_accepted_at = tc_accepted_at`, outcome `linked`, `created_at` = the lead's) | `inquiry` |
| 7 | lead lifecycle facts with no target column: legacy pipeline stage, unlocked, qualified (with per-lead qualification values), SLA breached, escalated, closed with reason and note, SubCity Admin assigned; an offer's differing original `assigned_advisor_id`; a showing's differing original `assigned_broker_id` / `assigned_subcity_admin_id` | `activities` `type='legacy_event'`, `created_at` = the original timestamp, `actor_id` = the original actor where known | `timeline` |
| 8 | `offers` (2) | same row: `customer_id`, `requirement_id` (via the lead, else D5), `status_v2` / `close_reason` (Phase 1.5 table); shortlist upsert (source `offer`). `offer_events` are not touched. | `same_row` |
| 9 | `showing_requests` (3) | same row: `customer_id`, `requirement_id`, `status_v2` / `outcome_v2` / `cancel_reason`, `executed_by_id = assigned_rep_id` where `started_at IS NOT NULL`; shortlist upsert (source `showing`) | `same_row` |
| 10 | `agreements` (0) | same row: `offer_id` = the requirement's accepted offer on that listing (exact). Ambiguous → stop for review. | `same_row` |
| 11 | `listing_transactions` (1) | **financial columns untouched**; requirement `fulfilled_deal_id` + `fulfilled` if `verification_status='verified'` | `same_row` (records the `lead_id` → requirement link) |
| 12 | `lister_verification_tasks` (0) | same row: `requirement_id` | `same_row` |
| 13 | `callbacks` (0) → `follow_ups`; `offer_advisor_actions` (0) → `activities`; `lead_submission_log` (1) → linked to the matching lead's inquiry, else `archived_only` | as stated | `follow_up` / `timeline` / `inquiry` / `archived_only` |
| 14 | requirements left in `new/qualifying/active/paused` | `last_activity_at = greatest(historical, now())` + a `legacy_event` "Migrated — expiry clock restarted" | `timeline` |

### Rules
- Status writes go through the Phase 1.7 functions. **No raw status updates**; the guards would reject them, which is the point. The only backfill-only privileges are inserting `legacy_event` activities and back-dating `created_at` on history rows. Both are written with `set_config('gezalink.backfill','on',true)`, and a trigger rejects either outside that flag.
- **Idempotent:** `legacy_record_map` is checked before every insert, so re-running produces zero new rows.
- **Never touched:** `audit_logs`, `offer_events`, `notification_logs`, `in_app_notifications`, `invoices`, `transaction_ledger_entries`, `payout_requests`, `legal_documents`, and the financial columns of `listing_transactions`.
- The run produces a report: counts per step, the old → new pairs for **every** production row (pilot scale makes a full listing feasible), and every row needing human review. Store it as `docs/new/implementation_plan/backfill-report-<date>.md`.

**Corrections made while implementing 1.8.** The script header lists them; the ones that change what the plan said:

- **`tsx`, not `tsx --conditions=react-server`.** That flag exists for entry points that import `packages/api`'s `server-only`-carrying files (`docs/api/phase-9-findings.md` §0.1). The backfill imports neither `@Gezalink/api` nor Next.js — only `@prisma/client`, `pg` and `@Gezalink/core-sdk` — so it runs as plain `tsx`, like `scripts/migrate-auth-users.ts`. Exposed as `pnpm backfill:workflow-v2`; **dry run by default** (one transaction, always rolled back, every write exercised), `--apply` commits, `--reset-archive` re-takes the snapshots for Stage 5.1.
- **Two new backfill-only guard triggers** (`fn_guard_backfill_only`, on `activities`, `requirement_advisor_events`, `inquiries`). stage-1.md's Rules asked for "a trigger rejects either outside that flag" without defining it. Rejects a `legacy_event` activity, and any `created_at` more than a minute behind the clock, unless `gezalink.backfill = 'on'` (`backfill_only_write`). Live code never writes `created_at` explicitly, so it cannot fire on an ordinary write.
- **`get_legacy_record(source_table, source_id)` returns one `jsonb`** holding both the map rows and the newest archive snapshot, gated by `_require_staff(ARRAY['super_admin'])`, `service_role`-only EXECUTE like 1.7's functions. Nothing calls it yet; Stage 6's legacy-URL redirect is its first caller.
- **Requirement status is walked edge by edge.** `property_requirements.status` starts at `new` and is guarded by `workflow_transitions` with **no** backfill bypass (unlike the two `_v2` twins, whose NULL start accepts any first value). So `fulfilled` is reached as `new → active → fulfilled`, each hop a real `_transition_requirement` call. `REQUIREMENT_PATHS` in the script is that table.
- **`offers.status_v2` / `showing_requests.status_v2` go through `_transition_offer` / `_transition_showing`.** The 1.6 guard requires `gezalink.transition` to name the entity even for the first (NULL → X) write, so a plain `UPDATE … SET status_v2` raises `illegal_transition`. The unguarded columns (`customer_id`, `requirement_id`, `outcome_v2`, `executed_by_id`) are written by a separate plain UPDATE.
- **The `fulfilled` transition happens in step 11, not step 2.** `_transition_requirement`'s `fulfilled` precondition reads the DEAL's OFFER's `requirement_id` whenever the deal has an `offer_id` (`deal_requirement_mismatch` otherwise), and that column is only populated by step 8. Step 2 therefore decides only the negative case — a `converted` lead with **no** verified deal is cancelled immediately (`other`, "legacy: converted without a verified deal").
- **Steps 1–3 are folded per requirement group.** The "ensure a customer exists" half of step 1 moves into whichever step consumes the result (step 5 for contact attempts, 8/9 for offers/showings — §8.2 gives those sources no `customer` map row of their own); only leads get an explicit `customer` map row, so only they need their own pass. Steps 2 and 3 run together, because a requirement cannot legally reach `active` before its advisor is assigned (`ck_req_owner_when_live`).
- **`initial_assignment` is reconstructed from the audit trail, not from `leads.owning_advisor_id`.** That column holds only the CURRENT value; using it as the initial one contradicts itself whenever a reassignment happened. The initial value is `audit_logs`' first `lead_advisor_reassigned` row's `old_value`, falling back to `owning_advisor_id` when there was no reassignment.
- **The group's final advisor is the most-recently-created lead's own `owning_advisor_id`,** not the chronologically last merged event's `to_advisor_id`. Leads are created and reassigned independently, so an older lead's untouched `initial_assignment` can sort after a genuinely newer reassignment on another lead. Merged per-lead histories are kept verbatim and can therefore show a `from_advisor_id` that is not the previous row's `to_advisor_id`; `requirement_advisor_events` has no continuity constraint, and this is a reconstruction of several independent trails, not one linear one.
- **`current_advisor_id` is set by a plain UPDATE, not `_assign_requirement_advisor`.** The sanctioned function stamps `created_at = now()` on the event it writes, which would lose the historical date of the very event being reconstructed; nothing in the database guards that column (unlike status). The function stays the only writer for live code.
- **A composite-FK guard on steps 8/9.** An offer whose tenant profile has no **verified** contact resolves (correctly, per D7) to its own customer rather than the lead's, which would violate `fk_offer_requirement`. The script leaves `requirement_id` unset and reports the row for review instead of crashing; `_find_or_create_customer` has already filed the `customer_merge_review` audit row.
- **`property_requests`, `customer_identities` and `customer_contact_points` are asserted to be 0 rows** and the run **aborts** if any is not, rather than silently skipping them (§8.2's "Rule defined; count asserted" for exactly these three). `callbacks`, `offer_advisor_actions` and `lead_submission_log` are fully implemented even though they are also 0 today.

### Acceptance criteria (`verify-workflow-backfill.sh`)
- **No orphans:** for every legacy table, `count(*)` = `count(distinct source_id)` in `legacy_record_map` for that table = `count(distinct source_id)` in `legacy_crm_archive`. Every `archived_only` row has a note.
- Every `contact_attempts` row maps to exactly one inquiry. Every lead maps to exactly one customer, one requirement, one shortlist row and at least one inquiry.
- Every `offers` and `showing_requests` row has `customer_id`, `requirement_id`, `status_v2`.
  - **As implemented:** `customer_id` and `status_v2` unconditionally; `requirement_id` for every row that **has a `lead_id`**. A legacy offer or showing that never had a lead has no requirement to point at, and nulling is the correct answer rather than a fabricated link.
- No requirement is `active`/`paused` without an advisor. Every requirement with an advisor has at least one `requirement_advisor_events` row.
- `audit_logs`, `offer_events` and the finance tables have checksums identical before and after the run.
  - **Correction:** an exact whole-table checksum cannot hold for `audit_logs`. `_transition_requirement` writes a `requirement_status_changed` row on every hop, and `_find_or_create_customer` / `_transition_customer` write `customer_merge_review` / `customer_status_changed` — that is those functions' documented contract (§1.7), and the backfill is required to go through them. D9 principle 4 is about **not rewriting or losing** history, so the gate checks the right thing instead: every row present before the run is still present, byte-identical (per-row `id` + `md5(row)`), while new append-only rows are allowed. `offer_events` and the six finance/notification tables are expected to be untouched outright, and are checked the same way.
- Row counts reconcile with the report. Re-running produces zero new rows.
  - **As implemented:** section F re-runs the script as a **dry run** (it rolls back, so there is nothing to clean up and the real run's report file is never clobbered) and requires every step's `Mapped` count to be 0.

---

## Stage 1 summary

| | |
|---|---|
| **CREATE** | 14 enums; tables `customers`, `customer_contacts`, `property_requirements`, `requirement_areas`, `requirement_advisor_events`, `requirement_listings`, `inquiries`, `activities`, `follow_ups`, `workflow_transitions`, and the **permanent** `legacy_record_map` + `legacy_crm_archive`; guard triggers + executor-rules, agreement-rules and legacy-audit triggers; 18 SQL core functions (incl. `_executor_candidates`, `_require_showing_executor`, `_assign_showing_executor`, `_designated_closer`, `_agreement_capturers`, `_require_agreement_capturer`, `_bind_agreement_code`); `get_legacy_record` + the `fn_guard_backfill_only` triggers (1.8); backfill script + verifier |
| **MODIFY** | `offers`, `showing_requests` (incl. `executed_by_id`), `agreements` (`offer_id`), `agreement_codes` (`bound_at/by`), `listing_transactions`, `lister_verification_tasks` (additive columns and constraints); `UserRole` (+`intake_agent`), `AgreementCodeStatus` (+`bound_to_agreement`), `AgreementEventType` (+`code_bound`); `schema.prisma` |
| **MIGRATE** | Script built and rehearsed; first production run in Stage 2 |
| **REMOVE** | Nothing yet (expand stage). Removal targets are listed per phase for Stage 5. |
