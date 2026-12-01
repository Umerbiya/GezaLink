-- v2 S2.3: the data move (docs/nov_30/spec/data-model.md section 4).
--
-- This file is the single source of the row mapping. It is embedded VERBATIM in
-- packages/database/prisma/migrations_archive/20261201120000_v2_core_identity_listings/migration.sql, between the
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
