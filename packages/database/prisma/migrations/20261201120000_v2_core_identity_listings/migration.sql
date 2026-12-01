-- v2 S2.3: core identity and listings (docs/nov_30/implementation_plan/stage-2-data-model.md §S2.3, spec/data-model.md §1, §2, §4).
--
-- ONE transaction, no down migration (rollback is the pre-migration pg_dump, drilled in rehearse-v2-core.sh). Because it is one
-- transaction, the enum swap of each table (profiles, listings, audit_logs) is atomic with the data move and with the rest.
-- Order: A. preconditions, drop what depends on the old shapes, add the new shapes (nullable, beside the old).
--        B. the data move (infra/scripts/v2-migrate-data.sql, embedded verbatim).
--        C. constraints, drop the old columns and types, rewrite the kept SQL, seed the v2 state machines.
-- S2.2 (20261201100000_v2_archive) must have run: this migration reads archive_v1.

-- =========================================================================================================
-- A. Preconditions
-- =========================================================================================================
DO $$
BEGIN
  IF to_regclass('archive_v1._manifest') IS NULL THEN
    RAISE EXCEPTION 'v2_core: archive_v1 is missing; 20261201100000_v2_archive must be applied first';
  END IF;
  IF to_regtype('public."AccountType"') IS NOT NULL THEN
    RAISE EXCEPTION 'v2_core: already applied (type AccountType exists)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
                  WHERE t.typname = 'UserRole' AND e.enumlabel = 'super_admin') THEN
    RAISE EXCEPTION 'v2_core: profiles.role is not the v1 UserRole enum';
  END IF;
END $$;

-- the tables the data move reads and writes must not change under it
LOCK TABLE public.profiles, public.listings, public.audit_logs, public.ba_session IN ACCESS EXCLUSIVE MODE;

-- =========================================================================================================
-- A1. Drop what depends on the old columns and types (all of it is recreated in part C)
-- =========================================================================================================
DROP VIEW IF EXISTS public.mobile_listing_media;
DROP VIEW IF EXISTS public.mobile_listings;

DROP TRIGGER IF EXISTS trg_listing_transition_guard ON public.listings;   -- recreated in C; it must not fire during the move
DROP TRIGGER IF EXISTS trg_set_listing_high_value ON public.listings;
DROP FUNCTION IF EXISTS public.set_listing_high_value();
DROP FUNCTION IF EXISTS public.owner_get_single_unit(uuid);
DROP FUNCTION IF EXISTS public.owner_set_single_unit(uuid, boolean);

-- the Supabase-era signup hook (production still has it; the self-hosted target never did). identity.ts creates profiles in TypeScript.
DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.handle_new_user();

-- these take the old enum or the old p_is_public parameter in their signature
DROP FUNCTION IF EXISTS public.listing_is_discoverable(boolean, public."ListingStatus", timestamptz);
DROP FUNCTION IF EXISTS public.listing_accepts_offers(boolean, public."ListingStatus", timestamptz);
DROP FUNCTION IF EXISTS public._transition_listing(uuid, public."ListingStatus", public."ListingStatus");
DROP FUNCTION IF EXISTS public._transition_listings(uuid[], public."ListingStatus", public."ListingStatus");

-- =========================================================================================================
-- A2. New enums. The three that change shape are renamed to *_v1 (dropped in C) and recreated.
-- =========================================================================================================
CREATE TYPE public."AccountType"      AS ENUM ('individual', 'agency');
CREATE TYPE public."ProfileStatus"    AS ENUM ('active', 'suspended', 'deleted');
CREATE TYPE public."ListingCategory"  AS ENUM ('residential', 'commercial', 'land');
CREATE TYPE public."VerificationKind" AS ENUM ('phone', 'identity', 'business_license');

ALTER TYPE public."UserRole"           RENAME TO "UserRole_v1";
ALTER TYPE public."ListingStatus"      RENAME TO "ListingStatus_v1";
ALTER TYPE public."VerificationStatus" RENAME TO "VerificationStatus_v1";

CREATE TYPE public."UserRole"           AS ENUM ('admin', 'moderator', 'finance', 'user');
CREATE TYPE public."VerificationStatus" AS ENUM ('submitted', 'approved', 'rejected', 'revoked');
CREATE TYPE public."ListingStatus" AS ENUM (
  'draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer',
  'rented', 'sold', 'expired', 'rejected', 'removed', 'archived');

-- =========================================================================================================
-- A3. audit_logs.action: enum -> text (old rows keep their value), so the v2 action names need no enum migration
-- =========================================================================================================
ALTER TABLE public.audit_logs ALTER COLUMN action TYPE text USING action::text;
ALTER TABLE public.audit_logs
  ADD CONSTRAINT audit_logs_action_format CHECK (action ~ '^[a-z][a-z0-9_]*$');

-- =========================================================================================================
-- A4. profiles and listings: the new columns beside the old ones
-- =========================================================================================================
ALTER TABLE public.profiles ALTER COLUMN role DROP DEFAULT;
ALTER TABLE public.profiles RENAME COLUMN role TO role_v1;
ALTER TABLE public.profiles
  ADD COLUMN role         public."UserRole",
  ADD COLUMN account_type public."AccountType",
  ADD COLUMN status       public."ProfileStatus";

ALTER TABLE public.listings ALTER COLUMN status DROP DEFAULT;
ALTER TABLE public.listings RENAME COLUMN status TO status_v1;
ALTER TABLE public.listings
  ADD COLUMN status             public."ListingStatus",
  ADD COLUMN published_at       timestamptz,
  ADD COLUMN ranked_at          timestamptz,
  ADD COLUMN neighborhood       text,
  ADD COLUMN agent_display_name text,
  -- generated from property_type, so it can never disagree with it
  ADD COLUMN category           public."ListingCategory" GENERATED ALWAYS AS (
    CASE WHEN property_type IN ('house', 'apartment', 'condo') THEN 'residential'::public."ListingCategory"
         WHEN property_type = 'commercial'                     THEN 'commercial'::public."ListingCategory"
         ELSE 'land'::public."ListingCategory" END) STORED;

-- the auth projection stamped on live sessions: the stamped status is now profiles.status, not assignment_status
ALTER TABLE public.ba_session RENAME COLUMN "assignmentStatus" TO "portalStatus";

-- =========================================================================================================
-- A5. New tables
-- =========================================================================================================
CREATE TABLE public.agency_profiles (
  profile_id     uuid        PRIMARY KEY REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  business_name  text        NOT NULL,
  slug           text        NOT NULL,
  logo_key       text,
  cover_key      text,
  about_en       text,
  about_am       text,
  office_address text,
  sub_city_id    uuid        REFERENCES public.sub_cities (id) ON UPDATE CASCADE ON DELETE SET NULL,
  office_phone   text,
  website        text,
  languages      text[]      NOT NULL DEFAULT ARRAY[]::text[],
  license_number text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agency_profiles_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT agency_profiles_business_name_nonblank CHECK (btrim(business_name) <> '')
);
CREATE UNIQUE INDEX agency_profiles_slug_key ON public.agency_profiles (slug);
CREATE INDEX agency_profiles_sub_city_id_idx ON public.agency_profiles (sub_city_id);

CREATE TABLE public.verifications (
  id            uuid                      PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id    uuid                      NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind          public."VerificationKind" NOT NULL,
  status        public."VerificationStatus" NOT NULL,
  document_type text,
  document_no   text,
  evidence_keys text[]                    NOT NULL DEFAULT ARRAY[]::text[],   -- private bucket keys
  expires_on    date,
  reviewed_by   uuid                      REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  reviewed_at   timestamptz,
  reason_code   text,
  note          text,
  created_at    timestamptz               NOT NULL DEFAULT now(),
  updated_at    timestamptz               NOT NULL DEFAULT now(),
  CONSTRAINT verifications_reason_format CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_]*$')
);
CREATE INDEX verifications_profile_kind_status_idx ON public.verifications (profile_id, kind, status);
-- one open submission and one approval per (profile, kind), spec §2
CREATE UNIQUE INDEX verifications_one_submitted_key ON public.verifications (profile_id, kind) WHERE status = 'submitted';
CREATE UNIQUE INDEX verifications_one_approved_key  ON public.verifications (profile_id, kind) WHERE status = 'approved';

CREATE TABLE public.listing_price_history (
  id         uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid          NOT NULL REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE CASCADE,
  old_price  numeric(15,2) NOT NULL,
  new_price  numeric(15,2) NOT NULL,
  changed_at timestamptz   NOT NULL DEFAULT now(),
  changed_by uuid          REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  note       text,
  CONSTRAINT listing_price_history_amounts CHECK (old_price >= 0 AND new_price >= 0),
  CONSTRAINT listing_price_history_changed CHECK (old_price <> new_price)
);
CREATE INDEX listing_price_history_listing_idx ON public.listing_price_history (listing_id, changed_at DESC);

ALTER TABLE public.agency_profiles       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verifications         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_price_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_profiles, public.verifications, public.listing_price_history FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.agency_profiles, public.verifications, public.listing_price_history TO service_role;

-- provenance and the Stage 4 handoff. Closed like the rest of archive_v1: hardened at the end of part C.
CREATE TABLE archive_v1.v2_migration_map (
  rule         text NOT NULL,
  entity       text NOT NULL,
  row_id       uuid NOT NULL,
  source_value text,
  target_value text,
  PRIMARY KEY (entity, row_id)
);
CREATE TABLE archive_v1.v2_handoff_migration_slots (
  listing_id  uuid PRIMARY KEY,
  owner_id    uuid NOT NULL,
  category    text NOT NULL,
  valid_until timestamptz NOT NULL
);
CREATE TABLE archive_v1.v2_handoff_featured_boosts (
  source_id       uuid PRIMARY KEY,
  listing_id      uuid NOT NULL,
  requested_by_id uuid,
  duration_days   integer,
  starts_at       timestamptz,
  valid_until     timestamptz
);
CREATE TABLE archive_v1.v2_handoff_bank_accounts (
  account_number text PRIMARY KEY,
  bank_name      text,
  account_name   text,
  is_active      boolean NOT NULL,
  sort_order     integer NOT NULL,
  source_tables  text[] NOT NULL
);

-- =========================================================================================================
-- B. The data move
-- =========================================================================================================
-- BEGIN DATA MOVE
-- v2 S2.3: the data move (docs/nov_30/spec/data-model.md section 4).
--
-- This file is the single source of the row mapping. It is embedded VERBATIM in
-- packages/database/prisma/migrations/20261201120000_v2_core_identity_listings/migration.sql, between the
-- `-- BEGIN DATA MOVE` and `-- END DATA MOVE` markers; `infra/scripts/verify-v2-migration.sh plan` fails if the two differ.
-- It never runs on its own: it needs the state the migration's part A leaves behind (the v1 columns renamed to
-- role_v1 / status_v1, the new nullable columns and tables, archive_v1 from S2.2) and it runs in the migration's
-- transaction, so a failure anywhere (a NOT NULL on an unmapped row, a unique index, a CHECK) rolls everything back.
--
-- Every rule writes one row per source row into archive_v1.v2_migration_map(rule, entity, row_id, source, target):
-- that is both the audit trail ("why did this profile become a moderator") and what verify-v2-migration.sh counts
-- to prove that every profile and every listing was mapped by exactly one rule.
--
-- Rules (rule ids are stable; verify-v2-migration.sh reads them):
--   profile.role     P1 super_admin -> admin             P2 city_admin -> moderator       P3 city_finance -> finance
--                    P4 subcity_admin | intake_agent | advisor -> user, no account type (audit row written)
--                    P5 local_broker -> user + agency (+ agency_profiles)
--                    P6 tenant that is_owner or has listings -> user + individual         P7 other tenant -> user
--   profile.status   S0 active   S1 blocked -> suspended   S2 revoked -> deleted   S3 soft-deleted -> deleted
--   verification     V1 identity_verifications approved   V2 profile flagged verified with no row   V3 phone verified in Better Auth
--   agency           A1 one agency_profiles row per broker
--   listing.status   L1 active+public -> active (grace)   L2 under_offer | reserved -> active (grace)   L3 draft
--                    L4 pending_verification -> pending_review   L5 rented*   L6 sold*   L7 expired
--                    L8 closed | unavailable | temporarily_closed, owned by a lister -> paused
--                    L9 the same, owned by a former staff account -> archived     L10 active but not public -> paused
--   listing.price    H1 listing_promotions price drop -> listing_price_history
--   handoff          B1 confirmed, unexpired listing_boost_records -> archive_v1.v2_handoff_featured_boosts
--                    B2 boost_bank_accounts U company_payment_accounts -> archive_v1.v2_handoff_bank_accounts
--                    G1 every migrated active listing -> archive_v1.v2_handoff_migration_slots
--   (B1, B2 and G1 land in archive_v1 because their target tables, company_bank_accounts, listing_boosts and entitlements,
--    are built in Stage 4; S4.1/S4.3/S4.5 read the handoff tables.)

-- ---------------------------------------------------------------------------------------------------------
-- profiles: role and account type
-- ---------------------------------------------------------------------------------------------------------
INSERT INTO archive_v1.v2_migration_map (rule, entity, row_id, source_value, target_value)
SELECT CASE p.role_v1::text
         WHEN 'super_admin'   THEN 'P1'
         WHEN 'city_admin'    THEN 'P2'
         WHEN 'city_finance'  THEN 'P3'
         WHEN 'subcity_admin' THEN 'P4'
         WHEN 'intake_agent'  THEN 'P4'
         WHEN 'advisor'       THEN 'P4'
         WHEN 'local_broker'  THEN 'P5'
         WHEN 'tenant'        THEN CASE WHEN p.is_owner OR EXISTS (SELECT 1 FROM public.listings l WHERE l.owner_id = p.id)
                                        THEN 'P6' ELSE 'P7' END
       END,
       'profile.role', p.id, p.role_v1::text,
       CASE p.role_v1::text
         WHEN 'super_admin'   THEN 'admin'
         WHEN 'city_admin'    THEN 'moderator'
         WHEN 'city_finance'  THEN 'finance'
         WHEN 'local_broker'  THEN 'user/agency'
         WHEN 'tenant'        THEN CASE WHEN p.is_owner OR EXISTS (SELECT 1 FROM public.listings l WHERE l.owner_id = p.id)
                                        THEN 'user/individual' ELSE 'user' END
         ELSE 'user'
       END
  FROM public.profiles p;

UPDATE public.profiles p
   SET role = CASE m.rule WHEN 'P1' THEN 'admin'::"UserRole" WHEN 'P2' THEN 'moderator'::"UserRole"
                          WHEN 'P3' THEN 'finance'::"UserRole" ELSE 'user'::"UserRole" END,
       account_type = CASE m.rule WHEN 'P5' THEN 'agency'::"AccountType" WHEN 'P6' THEN 'individual'::"AccountType" END
  FROM archive_v1.v2_migration_map m
 WHERE m.entity = 'profile.role' AND m.row_id = p.id;

-- P4: staff access removed. The audit row is what the S2.6 notification run reads.
INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
SELECT 'staff_access_removed', 'profile', m.row_id, NULL,
       jsonb_build_object('role', m.source_value), jsonb_build_object('role', 'user'),
       'v2 migration (R8): ' || m.source_value || ' has no v2 staff equivalent; the account is now a plain user'
  FROM archive_v1.v2_migration_map m
 WHERE m.rule = 'P4';

-- ---------------------------------------------------------------------------------------------------------
-- profiles: status (replaces assignment_status and staff_assignments)
--   S1 blocked -> suspended  (reads kept, writes refused: what blocked always meant)
--   S2 revoked -> deleted    (everything refused: what revoked always meant, and what the S1.6 read-time mapping
--                             enforced in production already; mapping it to suspended would quietly give a revoked
--                             account read access back. data-model.md section 4 says suspended: see stage_2_status.md)
--   S3 soft-deleted          -> deleted
-- ---------------------------------------------------------------------------------------------------------
INSERT INTO archive_v1.v2_migration_map (rule, entity, row_id, source_value, target_value)
SELECT CASE WHEN p.deleted_at IS NOT NULL THEN 'S3'
            WHEN p.assignment_status::text = 'revoked' THEN 'S2'
            WHEN p.assignment_status::text = 'blocked' THEN 'S1'
            WHEN p.assignment_status::text = 'active'  THEN 'S0' END,
       'profile.status', p.id,
       p.assignment_status::text || CASE WHEN p.deleted_at IS NOT NULL THEN '+deleted_at' ELSE '' END,
       CASE WHEN p.deleted_at IS NOT NULL OR p.assignment_status::text = 'revoked' THEN 'deleted'
            WHEN p.assignment_status::text = 'blocked' THEN 'suspended'
            ELSE 'active' END
  FROM public.profiles p;

UPDATE public.profiles p
   SET status = m.target_value::"ProfileStatus"
  FROM archive_v1.v2_migration_map m
 WHERE m.entity = 'profile.status' AND m.row_id = p.id;

-- ---------------------------------------------------------------------------------------------------------
-- verifications
-- ---------------------------------------------------------------------------------------------------------
-- V1: approved identity documents (the newest approved row per profile; the evidence key is carried over)
INSERT INTO public.verifications (profile_id, kind, status, evidence_keys, reviewed_by, reviewed_at, created_at, note)
SELECT DISTINCT ON (iv.profile_id)
       iv.profile_id, 'identity', 'approved',
       CASE WHEN iv.document_url IS NOT NULL THEN ARRAY[iv.document_url] ELSE ARRAY[]::text[] END,
       (SELECT r.id FROM public.profiles r WHERE r.id = iv.reviewed_by_id),
       iv.reviewed_at, coalesce(iv.submitted_at, iv.created_at, now()),
       'v2 migration V1: identity_verifications ' || iv.id::text
  FROM archive_v1.identity_verifications_v1 iv
  JOIN public.profiles p ON p.id = iv.profile_id
 WHERE iv.status = 'verified'
 ORDER BY iv.profile_id, iv.reviewed_at DESC NULLS LAST, iv.created_at DESC NULLS LAST;

-- V2: a profile flagged verified whose document row is gone or never existed. Its badge must not silently vanish.
INSERT INTO public.verifications (profile_id, kind, status, reviewed_at, created_at, note)
SELECT p.id, 'identity', 'approved', p.identity_verified_at, coalesce(p.identity_verified_at, p.created_at),
       'v2 migration V2: profiles.identity_verification_status was verified with no identity_verifications row'
  FROM public.profiles p
 WHERE p.identity_verification_status::text = 'verified'
   AND NOT EXISTS (SELECT 1 FROM public.verifications v WHERE v.profile_id = p.id AND v.kind = 'identity');

-- V3: phone numbers Better Auth has verified
INSERT INTO public.verifications (profile_id, kind, status, reviewed_at, created_at, note)
SELECT p.id, 'phone', 'approved', u."updatedAt", u."createdAt", 'v2 migration V3: ba_user.phoneNumberVerified'
  FROM public.profiles p
  JOIN public.ba_user u ON u.id = p.id
 WHERE u."phoneNumberVerified" IS TRUE;

-- ---------------------------------------------------------------------------------------------------------
-- agency_profiles: one per broker (A1). The business name is the company name the broker gave, else their own name.
-- ---------------------------------------------------------------------------------------------------------
INSERT INTO public.agency_profiles (profile_id, business_name, slug, sub_city_id, license_number, created_at)
SELECT s.id, s.name,
       CASE WHEN s.base <> '' AND s.base <> 'agency' AND s.n_same = 1 THEN s.base
            ELSE coalesce(nullif(s.base, ''), 'agency') || '-' || substr(replace(s.id::text, '-', ''), 1, 6) END,
       s.sub_city_id, s.license_number, s.created_at
  FROM (
    SELECT p.id, p.created_at,
           coalesce(nullif(trim(lb.additional_info ->> 'company_name'), ''),
                    nullif(trim(lb.additional_info ->> 'business_name'), ''),
                    nullif(trim(p.full_name), ''), 'Agency') AS name,
           trim(BOTH '-' FROM regexp_replace(lower(coalesce(nullif(trim(lb.additional_info ->> 'company_name'), ''),
                    nullif(trim(lb.additional_info ->> 'business_name'), ''), nullif(trim(p.full_name), ''), 'agency')),
                    '[^a-z0-9]+', '-', 'g')) AS base,
           count(*) OVER (PARTITION BY trim(BOTH '-' FROM regexp_replace(lower(coalesce(nullif(trim(lb.additional_info ->> 'company_name'), ''),
                    nullif(trim(lb.additional_info ->> 'business_name'), ''), nullif(trim(p.full_name), ''), 'agency')),
                    '[^a-z0-9]+', '-', 'g'))) AS n_same,
           (SELECT sc.id FROM public.sub_cities sc WHERE sc.id = lb.primary_sub_city_id) AS sub_city_id,
           nullif(trim(lb.additional_info ->> 'license_number'), '') AS license_number
      FROM public.profiles p
      LEFT JOIN archive_v1.local_broker_profiles lb ON lb.id = p.id
     WHERE p.role_v1::text = 'local_broker'
  ) s;

INSERT INTO archive_v1.v2_migration_map (rule, entity, row_id, source_value, target_value)
SELECT 'A1', 'agency_profile', a.profile_id, 'local_broker', a.slug FROM public.agency_profiles a;

-- ---------------------------------------------------------------------------------------------------------
-- listings: status and the new columns
-- ---------------------------------------------------------------------------------------------------------
INSERT INTO archive_v1.v2_migration_map (rule, entity, row_id, source_value, target_value)
SELECT s.rule, 'listing.status', s.id, s.status_v1 || CASE WHEN s.is_public THEN '+public' ELSE '' END, s.target
  FROM (
    SELECT l.id, l.status_v1::text AS status_v1, l.is_public,
           CASE
             WHEN l.status_v1::text = 'active' AND l.is_public     THEN 'L1'
             WHEN l.status_v1::text = 'active'                      THEN 'L10'
             WHEN l.status_v1::text IN ('under_offer', 'reserved')  THEN 'L2'
             WHEN l.status_v1::text = 'draft'                       THEN 'L3'
             WHEN l.status_v1::text = 'pending_verification'        THEN 'L4'
             WHEN l.status_v1::text IN ('rented', 'rented_outside_platform') THEN 'L5'
             WHEN l.status_v1::text IN ('sold', 'sold_outside_platform')     THEN 'L6'
             WHEN l.status_v1::text = 'expired'                     THEN 'L7'
             WHEN l.status_v1::text IN ('closed', 'unavailable', 'temporarily_closed')
                  THEN CASE WHEN o.role_v1::text IN ('tenant', 'local_broker') THEN 'L8' ELSE 'L9' END
           END AS rule,
           CASE
             WHEN l.status_v1::text = 'active' AND l.is_public     THEN 'active'
             WHEN l.status_v1::text = 'active'                      THEN 'paused'
             WHEN l.status_v1::text IN ('under_offer', 'reserved')  THEN 'active'
             WHEN l.status_v1::text = 'draft'                       THEN 'draft'
             WHEN l.status_v1::text = 'pending_verification'        THEN 'pending_review'
             WHEN l.status_v1::text IN ('rented', 'rented_outside_platform') THEN 'rented'
             WHEN l.status_v1::text IN ('sold', 'sold_outside_platform')     THEN 'sold'
             WHEN l.status_v1::text = 'expired'                     THEN 'expired'
             WHEN l.status_v1::text IN ('closed', 'unavailable', 'temporarily_closed')
                  THEN CASE WHEN o.role_v1::text IN ('tenant', 'local_broker') THEN 'paused' ELSE 'archived' END
           END AS target
      FROM public.listings l
      JOIN public.profiles o ON o.id = l.owner_id
  ) s;

UPDATE public.listings l
   SET status       = m.target_value::"ListingStatus",
       published_at = l.activated_at,
       ranked_at    = coalesce(l.last_renewed_at, l.activated_at),
       -- D16: a listing that is live at the cut-over gets the free grace period (60 days, Q4), whatever clock it had
       expires_at   = CASE WHEN m.target_value = 'active' THEN now() + interval '60 days' ELSE l.expires_at END
  FROM archive_v1.v2_migration_map m
 WHERE m.entity = 'listing.status' AND m.row_id = l.id;

-- G1: the migration slot each live listing consumes. The entitlements table is built in S4.3, which reads this.
INSERT INTO archive_v1.v2_handoff_migration_slots (listing_id, owner_id, category, valid_until)
SELECT l.id, l.owner_id, l.category::text, l.expires_at
  FROM public.listings l
 WHERE l.status = 'active';

-- H1: an owner price drop is a price-history row (R4). Only a real drop: a promotion at or above the list price is not one.
INSERT INTO public.listing_price_history (listing_id, old_price, new_price, changed_at, note)
SELECT lp.listing_id, l.price, lp.price, coalesce(lp.starts_at, lp.created_at, now()),
       'v2 migration H1: listing_promotions ' || lp.id::text
  FROM archive_v1.listing_promotions lp
  JOIN public.listings l ON l.id = lp.listing_id
 WHERE lp.price IS NOT NULL AND lp.price >= 0 AND lp.price < l.price;

-- ---------------------------------------------------------------------------------------------------------
-- handoff to Stage 4 (the target tables do not exist yet)
-- ---------------------------------------------------------------------------------------------------------
-- B1: a confirmed (approved) boost that has not ended becomes a featured boost plus a migration entitlement (S4.5)
INSERT INTO archive_v1.v2_handoff_featured_boosts (source_id, listing_id, requested_by_id, duration_days, starts_at, valid_until)
SELECT b.id, b.listing_id, b.requested_by_id, b.duration_days, b.approved_at, b.expires_at
  FROM archive_v1.listing_boost_records b
  JOIN public.listings l ON l.id = b.listing_id
 WHERE b.status = 'confirmed' AND b.expires_at > now();

-- B2: the payment accounts, de-duplicated by account number (S4.1)
INSERT INTO archive_v1.v2_handoff_bank_accounts (account_number, bank_name, account_name, is_active, sort_order, source_tables)
SELECT a.account_number, (array_agg(a.bank_name ORDER BY a.src, a.sort_order))[1],
       (array_agg(a.account_name ORDER BY a.src, a.sort_order))[1],
       bool_or(coalesce(a.is_active, false)), min(coalesce(a.sort_order, 0)), array_agg(DISTINCT a.src ORDER BY a.src)
  FROM (
    SELECT btrim(account_number) AS account_number, bank_name, account_name, is_active, sort_order, 'boost_bank_accounts' AS src
      FROM archive_v1.boost_bank_accounts
    UNION ALL
    SELECT btrim(account_number), provider_name, account_name, is_active, sort_order, 'company_payment_accounts'
      FROM archive_v1.company_payment_accounts
  ) a
 WHERE a.account_number IS NOT NULL AND a.account_number <> ''
 GROUP BY a.account_number;

-- ---------------------------------------------------------------------------------------------------------
-- the auth projection: live sessions carry the role and status stamped at sign-in. Re-stamp them in v2 terms so
-- nobody is signed out by the migration, and nobody keeps a stale v1 role.
-- ---------------------------------------------------------------------------------------------------------
UPDATE public.ba_session s
   SET "portalRole" = p.role::text, "portalStatus" = p.status::text
  FROM public.profiles p
 WHERE p.id = s."userId";

UPDATE public.ba_session s SET "portalRole" = NULL, "portalStatus" = NULL
 WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = s."userId");

-- ---------------------------------------------------------------------------------------------------------
-- the v1 workflow tables: keep the history, then empty them. S2.3 seeds the v2 graphs in the migration itself.
-- ---------------------------------------------------------------------------------------------------------
CREATE TABLE archive_v1.v2_workflow_transitions_v1 AS TABLE public.workflow_transitions;
CREATE TABLE archive_v1.v2_workflow_guard_mode_v1 AS TABLE public.workflow_guard_mode;
CREATE TABLE archive_v1.v2_workflow_transition_violations_v1 AS TABLE public.workflow_transition_violations;
DELETE FROM public.workflow_transitions;
DELETE FROM public.workflow_guard_mode;
DELETE FROM public.workflow_transition_violations;
-- END DATA MOVE


-- =========================================================================================================
-- C1. profiles: constraints, then drop the v1 columns
-- =========================================================================================================
ALTER TABLE public.profiles
  ALTER COLUMN role   SET NOT NULL,
  ALTER COLUMN role   SET DEFAULT 'user',
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'active';
-- staff cannot list (roles-and-permissions §1): an account type is a lister's presentation, so only a `user` has one
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_account_type_users_only CHECK (role = 'user' OR account_type IS NULL);
ALTER TABLE public.profiles
  DROP COLUMN role_v1,
  DROP COLUMN is_owner,
  DROP COLUMN assignment_status,
  DROP COLUMN identity_verification_status,
  DROP COLUMN identity_verified_at;
CREATE INDEX profiles_role_idx   ON public.profiles (role) WHERE role <> 'user';
CREATE INDEX profiles_status_idx ON public.profiles (status) WHERE status <> 'active';

-- =========================================================================================================
-- C2. listings: constraints, then drop the v1 columns (their indexes go with them)
-- =========================================================================================================
ALTER TABLE public.listings
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'draft';
ALTER TABLE public.listings ADD CONSTRAINT listings_price_nonnegative CHECK (price >= 0);
ALTER TABLE public.listings
  DROP COLUMN status_v1,
  DROP COLUMN listing_tier,
  DROP COLUMN is_public,
  DROP COLUMN is_boosted,
  DROP COLUMN boosted_at,
  DROP COLUMN listing_source,
  DROP COLUMN is_high_value,
  DROP COLUMN ownership_verification_status,
  DROP COLUMN ownership_verified_at,
  DROP COLUMN is_demoted,
  DROP COLUMN last_verified_at,
  DROP COLUMN last_owner_contact_at,
  DROP COLUMN reverification_flagged_at,
  DROP COLUMN sourcing_admin_id,
  DROP COLUMN local_broker_id,
  DROP COLUMN is_single_unit;
CREATE INDEX listings_status_ranked_at_idx ON public.listings (status, ranked_at DESC NULLS LAST);
CREATE INDEX listings_sub_city_id_status_idx ON public.listings (sub_city_id, status);
CREATE INDEX listings_category_status_idx ON public.listings (category, status);
CREATE INDEX listings_owner_id_status_idx ON public.listings (owner_id, status);

-- =========================================================================================================
-- C3. the brokerage knobs. system_configuration_v1 / cities_v1 in archive_v1 hold the values.
-- =========================================================================================================
ALTER TABLE public.cities DROP COLUMN anti_leakage_threshold_etb;
ALTER TABLE public.system_configuration
  DROP COLUMN anti_leakage_threshold_etb,
  DROP COLUMN reserve_ttl_hours,
  DROP COLUMN lease_renewal_lead_days,
  DROP COLUMN requirement_budget_band_pct,
  DROP COLUMN variance_tolerance_pct,
  -- the nine S2.1 deferred (decision A.6): v1 intake / requirement / offer-ghosting knobs with no v2 reader
  DROP COLUMN fomo_duration_days,
  DROP COLUMN contact_attempt_ttl_hours,
  DROP COLUMN intake_sla_minutes,
  DROP COLUMN requirement_expiry_days,
  DROP COLUMN intake_abandon_days,
  DROP COLUMN offer_reminder_hours,
  DROP COLUMN offer_ghost_hours,
  DROP COLUMN ghost_exit_calls,
  DROP COLUMN ghost_exit_days;

CREATE OR REPLACE FUNCTION public._cfg(p_key text) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v numeric;
BEGIN
  -- the whitelist is the point: a typo must be an error, not a silent default. Stage 3-5 add their keys here.
  IF p_key NOT IN ('offer_counter_cap') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT s.offer_counter_cap INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 10 END);
END
$$;

-- =========================================================================================================
-- C4. the v1 identity table (rows archived in identity_verifications_v1, approved ones moved to verifications) and the old types
-- =========================================================================================================
DROP TABLE public.identity_verifications;

DROP TYPE public."UserRole_v1";
DROP TYPE public."ListingStatus_v1";
DROP TYPE public."VerificationStatus_v1";
DROP TYPE public."AssignmentStatus";
DROP TYPE public."ListingTier";
DROP TYPE public."ListingSource";
DROP TYPE public."AuditAction";

-- =========================================================================================================
-- C5. state machines: the doors, the guard triggers, the graphs (spec/listing-lifecycle.md §1, §3), guard mode enforce
-- =========================================================================================================
CREATE FUNCTION public._transition_listing(p_id uuid, p_to public."ListingStatus", p_from public."ListingStatus" DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cur public."ListingStatus";
BEGIN
  SELECT l.status INTO v_cur FROM public.listings l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET status = p_to, updated_at = now() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$$;

CREATE FUNCTION public._transition_listings(p_ids uuid[], p_to public."ListingStatus", p_from public."ListingStatus")
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET status = p_to, updated_at = now()
   WHERE id = ANY (p_ids) AND status = p_from AND p_from IS DISTINCT FROM p_to;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN v_n;
END
$$;

CREATE FUNCTION public._transition_verification(p_id uuid, p_to public."VerificationStatus", p_from public."VerificationStatus" DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cur public."VerificationStatus";
BEGIN
  SELECT v.status INTO v_cur FROM public.verifications v WHERE v.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'verification_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'verification', true);
  UPDATE public.verifications SET status = p_to, updated_at = now() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public._transition_listing(uuid, public."ListingStatus", public."ListingStatus"),
                       public._transition_listings(uuid[], public."ListingStatus", public."ListingStatus"),
                       public._transition_verification(uuid, public."VerificationStatus", public."VerificationStatus")
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._transition_listing(uuid, public."ListingStatus", public."ListingStatus"),
                          public._transition_listings(uuid[], public."ListingStatus", public."ListingStatus"),
                          public._transition_verification(uuid, public."VerificationStatus", public."VerificationStatus")
  TO service_role;

CREATE TRIGGER trg_listing_transition_guard
  BEFORE UPDATE OF status ON public.listings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('listing', 'status');
CREATE TRIGGER trg_verification_transition_guard
  BEFORE UPDATE OF status ON public.verifications
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('verification', 'status');

-- The v1 CHECKs pin `entity` to the nine v1 names, which would refuse `verification` (and every later phase's entity).
-- A shape check replaces them: each phase seeds its own graph and its own guard mode row.
ALTER TABLE public.workflow_transitions DROP CONSTRAINT IF EXISTS ck_workflow_transition_entity;
ALTER TABLE public.workflow_guard_mode  DROP CONSTRAINT IF EXISTS ck_workflow_guard_mode_entity;
ALTER TABLE public.workflow_transitions ADD CONSTRAINT ck_workflow_transition_entity CHECK (entity ~ '^[a-z][a-z_]*$');
ALTER TABLE public.workflow_guard_mode  ADD CONSTRAINT ck_workflow_guard_mode_entity CHECK (entity ~ '^[a-z][a-z_]*$');

-- Listing graph. Non-terminal: draft, pending_payment, pending_review, active, paused, under_offer, expired, rejected.
-- Terminal: rented, sold, removed, archived (no way out).
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('listing', 'draft',           'pending_payment'),
  ('listing', 'draft',           'pending_review'),
  ('listing', 'pending_payment', 'pending_review'),
  ('listing', 'pending_payment', 'draft'),
  ('listing', 'pending_review',  'active'),
  ('listing', 'pending_review',  'rejected'),
  ('listing', 'rejected',        'pending_review'),
  ('listing', 'active',          'paused'),
  ('listing', 'paused',          'active'),
  ('listing', 'active',          'under_offer'),
  ('listing', 'under_offer',     'active'),
  ('listing', 'active',          'rented'),
  ('listing', 'active',          'sold'),
  ('listing', 'under_offer',     'rented'),
  ('listing', 'under_offer',     'sold'),
  ('listing', 'active',          'expired'),
  ('listing', 'paused',          'expired'),
  ('listing', 'under_offer',     'expired'),
  ('listing', 'expired',         'pending_payment'),
  ('listing', 'expired',         'pending_review'),
  ('listing', 'expired',         'active');   -- renewal with unchanged content skips re-review (§1)
INSERT INTO public.workflow_transitions (entity, from_status, to_status)
SELECT 'listing', s, t
  FROM unnest(ARRAY['draft','pending_payment','pending_review','active','paused','under_offer','expired','rejected']) AS s,
       unnest(ARRAY['removed','archived']) AS t;
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('verification', 'submitted', 'approved'),
  ('verification', 'submitted', 'rejected'),
  ('verification', 'approved',  'revoked');
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('listing', 'enforce'), ('verification', 'enforce');

-- =========================================================================================================
-- C6. the kept SQL, rewritten against v2 (S2.1 verdicts "rewrite, S2.3")
-- =========================================================================================================
-- The two predicates lose p_is_public. Their semantics are S2.4's (active + under_offer); until then they keep v1's.
CREATE FUNCTION public.listing_is_discoverable(p_status public."ListingStatus", p_deleted_at timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT p_status = 'active' AND p_deleted_at IS NULL $$;
CREATE FUNCTION public.listing_accepts_offers(p_status public."ListingStatus", p_deleted_at timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT p_status IN ('active', 'under_offer') AND p_deleted_at IS NULL $$;
GRANT EXECUTE ON FUNCTION public.listing_is_discoverable(public."ListingStatus", timestamptz),
                          public.listing_accepts_offers(public."ListingStatus", timestamptz)
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._profile_active(p_profile uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_profile AND p.status = 'active' AND p.deleted_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION public._require_staff(p_roles text[]) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v     uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.id INTO v FROM public.profiles p
   WHERE p.id = v_uid AND p.role::text = ANY (p_roles) AND p.status <> 'deleted' AND p.deleted_at IS NULL;
  IF v IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  RETURN v;
END
$$;

-- Installed marketplace-app builds switch on the v1 status strings. The two RPCs they read a status from say the old word
-- for the new state. Dropped with the compatibility window (master_plan §8).
CREATE FUNCTION public._legacy_listing_status(p_status public."ListingStatus") RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_status
    WHEN 'pending_review'  THEN 'pending_verification'
    WHEN 'pending_payment' THEN 'pending_verification'
    WHEN 'paused'          THEN 'closed'
    WHEN 'archived'        THEN 'closed'
    WHEN 'removed'         THEN 'closed'
    WHEN 'rejected'        THEN 'draft'
    ELSE p_status::text END
$$;

CREATE OR REPLACE FUNCTION public.notify_saved_search_matches() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  r record;
  v_count integer;
  v_notified integer := 0;
  v_types text[];
begin
  for r in select * from public.saved_searches loop
    v_types := case when jsonb_typeof(r.filters -> 'types') = 'array'
                    then array(select lower(jsonb_array_elements_text(r.filters -> 'types'))) end;

    select count(*) into v_count
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    left join public.property_metadata pm on pm.id = l.id
    where public.listing_is_discoverable(l.status, l.deleted_at)
      and (r.last_notified_at is null or l.created_at > r.last_notified_at)
      and (v_types is null or array_length(v_types, 1) is null or l.property_type::text = any (v_types))
      and (r.filters ->> 'purpose' is null or l.purpose::text = (r.filters ->> 'purpose'))
      and ((r.filters ->> 'priceMin') is null or l.price >= (r.filters ->> 'priceMin')::numeric)
      and ((r.filters ->> 'priceMax') is null or l.price <= (r.filters ->> 'priceMax')::numeric)
      and ((r.filters ->> 'minBeds') is null or coalesce(pm.bedrooms, 0) >= (r.filters ->> 'minBeds')::int)
      and ((r.filters ->> 'subcity') is null or sc.name ilike '%' || (r.filters ->> 'subcity') || '%');

    if v_count > 0 then
      insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        r.profile_id, 'saved_search_match',
        jsonb_build_object('saved_search_id', r.id, 'match_count', v_count),
        'New matches for “' || r.name || '”',
        v_count || ' new ' || case when v_count = 1 then 'listing matches' else 'listings match' end || ' your saved search.',
        '/saved-searches'
      );
      update public.saved_searches set last_notified_at = now() where id = r.id;
      v_notified := v_notified + 1;
    end if;
  end loop;
  return jsonb_build_object('notified', v_notified);
end; $$;

CREATE OR REPLACE FUNCTION public.get_my_listings() RETURNS json
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      l.id, l.title, l.price::text as price, l.purpose::text as purpose,
      l.property_type::text as property_type, public._legacy_listing_status(l.status) as status,
      -- the keys installed builds read; v2 has no tier, boost flag or owner price drop on the listing row
      (l.status = 'active') as is_public, false as is_boosted, false as is_demoted, l.created_at,
      l.last_renewed_at, l.activated_at,
      null::text as deal_price, null::timestamptz as deal_expires_at,
      sc.name as subcity_name,
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id
        order by m.is_primary desc, m.created_at asc
        limit 1
      ) as cover_url
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;

CREATE OR REPLACE FUNCTION public.owner_get_listing(p_id uuid) RETURNS json
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  select row_to_json(t)
  from (
    select
      l.id, l.title, l.description, l.price::text as price,
      l.property_type::text as property_type, l.purpose::text as purpose,
      l.sub_city_id, public._legacy_listing_status(l.status) as status,
      l.lat::text as lat, l.lng::text as lng,
      l.is_negotiable,
      l.construction_status::text as construction_status,
      null::text as deal_price, null::timestamptz as deal_expires_at,
      pm.bedrooms, pm.bathrooms, pm.kitchens, pm.area_sqm::text as area_sqm,
      pm.floor_count, pm.woreda,
      pm.nearby_schools, pm.nearby_hospitals, pm.nearby_markets,
      pm.is_furnished, pm.has_parking, pm.has_generator, pm.has_water_tank,
      pm.has_elevator, pm.has_security_guard, pm.has_balcony_terrace
    from public.listings l
    left join public.property_metadata pm on pm.id = l.id
    where l.id = p_id and l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;

CREATE OR REPLACE FUNCTION public.owner_submit_listing(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  v_owner uuid;
  v_status public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;
  if v_status not in ('draft', 'rejected') then
    raise exception 'invalid_status';
  end if;

  perform public._transition_listing(p_id, 'pending_review', v_status);

  return public._legacy_listing_status('pending_review');
end;
$$;

CREATE OR REPLACE FUNCTION public.owner_renew_listing(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  v_owner  uuid;
  v_status public."ListingStatus";
  v_title  text;
begin
  select owner_id, status, title into v_owner, v_status, v_title
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;
  if v_status <> 'active' then
    raise exception 'invalid_status';
  end if;

  update public.listings
    set last_renewed_at = now(), ranked_at = now(), updated_at = now()
    where id = p_id;

  perform public.owner_notify_self(
    'listing_renewed',
    'Listing renewed',
    '“' || v_title || '” is renewed and back in top placement for the next 30 days.',
    '/owner',
    jsonb_build_object('listing_id', p_id)
  );

  return 'renewed';
end;
$$;

CREATE OR REPLACE FUNCTION public.owner_delete_listing(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  v_owner  uuid;
  v_status public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;

  -- a terminal listing (rented, sold, removed, archived) has no way out, so it is only soft-deleted
  if v_status not in ('rented', 'sold', 'removed', 'archived') then
    perform public._transition_listing(p_id, 'archived', v_status);
  end if;

  update public.listings set deleted_at = now(), updated_at = now() where id = p_id;
end;
$$;

CREATE OR REPLACE FUNCTION public.owner_create_listing(p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role     public."UserRole";
  v_status   public."ProfileStatus";
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  -- v2: any signed-in user may list; staff accounts cannot (roles-and-permissions §1); a suspended one cannot write.
  select role, status into v_role, v_status from public.profiles where id = auth.uid() and deleted_at is null;
  if v_role is null or v_role <> 'user' then
    raise exception 'not_an_owner';
  end if;
  if v_status <> 'active' then
    raise exception 'account_suspended';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;

  insert into public.listings (
    title, description, price, property_type, purpose, sub_city_id,
    is_negotiable, construction_status,
    lat, lng,
    status, owner_id,
    last_renewed_at, created_at, updated_at
  ) values (
    trim(p_title),
    nullif(trim(coalesce(p_description, '')), ''),
    p_price,
    p_property_type::public."PropertyType",
    p_purpose::public."ListingPurpose",
    p_sub_city_id,
    coalesce(p_is_negotiable, false),
    coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    p_lat, p_lng,
    'draft', auth.uid(),
    now(), now(), now()
  )
  returning id into v_id;

  -- the account type stays null until the first listing (roles-and-permissions §1)
  update public.profiles set account_type = 'individual' where id = auth.uid() and account_type is null;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    v_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  );

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.owner_update_listing(p_id uuid, p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner            uuid;
  v_status           public."ListingStatus";
  v_new              public."ListingStatus";
  v_old_price        numeric;
  begin
  select owner_id, status, price
    into v_owner, v_status, v_old_price
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;
  if v_status not in ('draft', 'pending_review', 'active', 'paused', 'rejected') then
    raise exception 'invalid_status';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;

  -- v2: a live listing stays live while an edit waits for review (spec listing-lifecycle §1, listing_revisions, S3.1), so an
  -- edit no longer moves the status. v1 sent an edited active listing back to review.
  v_new := v_status;

  update public.listings set
    title                = trim(p_title),
    description          = nullif(trim(coalesce(p_description, '')), ''),
    price                = p_price,
    property_type        = p_property_type::public."PropertyType",
    purpose              = p_purpose::public."ListingPurpose",
    sub_city_id          = p_sub_city_id,
    is_negotiable        = coalesce(p_is_negotiable, false),
    construction_status  = coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    lat                  = p_lat,
    lng                  = p_lng,
    
    updated_at           = now()
  where id = p_id;

  if p_price is distinct from v_old_price then
    insert into public.listing_price_history (listing_id, old_price, new_price, changed_by)
    values (p_id, v_old_price, p_price, auth.uid());
  end if;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    p_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  )
  on conflict (id) do update set
    bedrooms              = excluded.bedrooms,
    bathrooms             = excluded.bathrooms,
    kitchens              = excluded.kitchens,
    area_sqm              = excluded.area_sqm,
    floor_count           = excluded.floor_count,
    is_furnished          = excluded.is_furnished,
    woreda                = excluded.woreda,
    nearby_schools        = excluded.nearby_schools,
    nearby_hospitals      = excluded.nearby_hospitals,
    nearby_markets        = excluded.nearby_markets,
    has_parking           = excluded.has_parking,
    has_generator         = excluded.has_generator,
    has_water_tank        = excluded.has_water_tank,
    has_elevator          = excluded.has_elevator,
    has_security_guard    = excluded.has_security_guard,
    has_balcony_terrace   = excluded.has_balcony_terrace,
    updated_at            = now();

  return public._legacy_listing_status(v_new);
end;
$function$;

-- =========================================================================================================
-- C7. the mobile views. The column list and order are unchanged for installed builds (the compatibility window):
-- is_boosted, is_demoted, listing_tier and ownership_verification_status stay as derived values, deal_* stay typed NULLs.
-- S2.4 drops them after the window and adds the badge columns.
-- =========================================================================================================
CREATE VIEW public.mobile_listings AS
 SELECT l.id,
    l.title,
    l.description,
    l.price,
    l.property_type,
    l.purpose,
    false AS is_boosted,
    false AS is_demoted,
    'tier_1_free'::text AS listing_tier,
    CASE WHEN EXISTS (SELECT 1 FROM public.verifications v
                       WHERE v.profile_id = l.owner_id AND v.kind = 'identity' AND v.status = 'approved')
         THEN 'verified' ELSE 'unverified' END AS ownership_verification_status,
    l.construction_status,
    l.is_negotiable,
    l.show_map,
        CASE
            WHEN (l.show_map OR (l.lat IS NULL)) THEN (l.lat)::double precision
            ELSE ((l.lat)::double precision + ((j.dist_m * cos(j.angle)) / (111320.0)::double precision))
        END AS lat,
        CASE
            WHEN (l.show_map OR (l.lng IS NULL) OR (l.lat IS NULL)) THEN (l.lng)::double precision
            ELSE ((l.lng)::double precision + ((j.dist_m * sin(j.angle)) / ((111320.0)::double precision * cos(radians((l.lat)::double precision)))))
        END AS lng,
    l.activated_at,
    l.last_renewed_at,
    l.created_at,
    sc.name AS subcity_name,
    c.name AS city_name,
    pm.bedrooms,
    pm.bathrooms,
    pm.kitchens,
    pm.area_sqm,
    pm.floor_count,
    pm.woreda,
    pm.nearby_schools,
    pm.nearby_hospitals,
    pm.nearby_markets,
    pm.has_parking,
    pm.has_generator,
    pm.has_water_tank,
    pm.has_elevator,
    pm.has_security_guard,
    pm.has_balcony_terrace,
    pm.is_furnished,
    o.full_name AS owner_name,
        CASE
            WHEN (l.price < (40000)::numeric) THEN o.phone_number
            ELSE NULL::text
        END AS owner_phone,
    NULL::numeric AS deal_price,
    NULL::timestamp with time zone AS deal_expires_at
   FROM (((((public.listings l
     JOIN public.sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN public.cities c ON ((c.id = sc.city_id)))
     LEFT JOIN public.property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN public.profiles o ON ((o.id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE public.listing_is_discoverable(l.status, l.deleted_at);

CREATE VIEW public.mobile_listing_media AS
 SELECT lm.listing_id,
    lm.storage_url,
    lm.is_primary,
    lm.sort_order,
    lm.media_type
   FROM (public.listing_media lm
     JOIN public.listings l ON ((l.id = lm.listing_id)))
  WHERE (public.listing_is_discoverable(l.status, l.deleted_at) AND (lm.status = 'ready'::public."MediaAssetStatus"));

GRANT SELECT ON public.mobile_listings, public.mobile_listing_media TO anon, authenticated;
GRANT ALL ON public.mobile_listings, public.mobile_listing_media TO service_role;

-- =========================================================================================================
-- C8. archive_v1: close what this migration added (same hardening as S2.2: RLS, one read policy, no other grant)
-- =========================================================================================================
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c
            WHERE c.relnamespace = 'archive_v1'::regnamespace AND c.relkind = 'r' AND c.relname LIKE 'v2\_%' ESCAPE '\'
  LOOP
    EXECUTE format('ALTER TABLE archive_v1.%I ENABLE ROW LEVEL SECURITY', r.relname);
    EXECUTE format('REVOKE ALL ON archive_v1.%I FROM PUBLIC, anon, authenticated', r.relname);
    EXECUTE format('GRANT SELECT ON archive_v1.%I TO archive_reader', r.relname);
    EXECUTE format('CREATE POLICY archive_reader_select ON archive_v1.%I FOR SELECT TO archive_reader USING (true)', r.relname);
  END LOOP;
END $$;

-- =========================================================================================================
-- C9. post-conditions: the migration refuses to commit a half-mapped database
-- =========================================================================================================
DO $$
DECLARE
  n_prof int; n_list int; bad text;
BEGIN
  SELECT count(*) INTO n_prof FROM public.profiles;
  SELECT count(*) INTO n_list FROM public.listings;
  IF (SELECT count(*) FROM archive_v1.v2_migration_map WHERE entity = 'profile.role')   <> n_prof
  OR (SELECT count(*) FROM archive_v1.v2_migration_map WHERE entity = 'profile.status') <> n_prof THEN
    RAISE EXCEPTION 'v2_core: not every profile was mapped exactly once (% profiles)', n_prof;
  END IF;
  IF (SELECT count(*) FROM archive_v1.v2_migration_map WHERE entity = 'listing.status') <> n_list THEN
    RAISE EXCEPTION 'v2_core: not every listing was mapped exactly once (% listings)', n_list;
  END IF;
  IF EXISTS (SELECT 1 FROM archive_v1.v2_migration_map WHERE rule IS NULL) THEN
    RAISE EXCEPTION 'v2_core: a row matched no rule';
  END IF;
  IF (SELECT count(*) FROM public.agency_profiles) <> (SELECT count(*) FROM archive_v1.v2_migration_map WHERE rule = 'P5') THEN
    RAISE EXCEPTION 'v2_core: every broker must have exactly one agency_profiles row';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE role <> 'user' AND account_type IS NOT NULL) THEN
    RAISE EXCEPTION 'v2_core: a staff account has an account type';
  END IF;
  SELECT string_agg(c.relname, ', ') INTO bad FROM pg_class c
   WHERE c.relnamespace = 'archive_v1'::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'v2_core: archive_v1 tables without RLS: %', bad;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
              WHERE table_schema = 'archive_v1' AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'v2_core: archive_v1 is open to anon, authenticated or PUBLIC';
  END IF;
  IF (SELECT count(*) FROM public.workflow_guard_mode WHERE mode = 'enforce' AND entity IN ('listing', 'verification')) <> 2 THEN
    RAISE EXCEPTION 'v2_core: the listing and verification guards are not in enforce mode';
  END IF;
END $$;
