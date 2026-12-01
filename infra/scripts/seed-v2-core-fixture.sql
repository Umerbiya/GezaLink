-- v2 S2.3 rehearsal fixture: makes the synthetic rows of seed-v2-rehearsal-data.sql PRODUCTION-SHAPED for the §4 row mapping.
--
--   psql postgres://gezalink:devpassword@localhost:55432/gezalink_s23 -X -v ON_ERROR_STOP=1 -f infra/scripts/seed-v2-core-fixture.sql
--   (run AFTER seed-v2-rehearsal-data.sql and BEFORE the S2.2 migration, i.e. against the v1 schema)
--
-- Why: the generic seed gives every timestamp column a value, so every profile is soft-deleted, nobody holds a staff role, and
-- no listing is private. A rehearsal in which half the mapping rules match zero rows proves nothing about those rules. This
-- file sets deterministic values (by row order) so that EVERY rule in infra/scripts/v2-migrate-data.sql matches at least one
-- row, including the awkward ones: a revoked and a blocked account, a staff account that owns a listing, two brokers with the
-- same company name, a broker with no local_broker_profiles row, an active listing that is not public, a verified profile with
-- no document row, a duplicate bank account across the two tables.
--
-- Local scratch databases only, like the seed. It never touches row counts (the seed's counts are production's); it only
-- rewrites values, with triggers off (session_replication_role = replica).

\set ON_ERROR_STOP on
DO $guard$
BEGIN
  IF inet_server_addr() IS NOT NULL AND NOT inet_server_addr() <<= '127.0.0.0/8'::inet AND NOT inet_server_addr() <<= '172.16.0.0/12'::inet AND NOT inet_server_addr() <<= '192.168.0.0/16'::inet THEN
    RAISE EXCEPTION 'seed-v2-core-fixture: refusing to run against a non-local server (%)', inet_server_addr();
  END IF;
  IF current_database() IN ('gezalink', 'postgres') THEN
    RAISE EXCEPTION 'seed-v2-core-fixture: refusing to touch the long-lived database %', current_database();
  END IF;
  IF to_regclass('public.customers') IS NULL OR to_regclass('archive_v1._manifest') IS NOT NULL THEN
    RAISE EXCEPTION 'seed-v2-core-fixture: needs the v1 schema, before S2.2';
  END IF;
  IF (SELECT count(*) FROM public.profiles) < 23 OR (SELECT count(*) FROM public.listings) < 54 THEN
    RAISE EXCEPTION 'seed-v2-core-fixture: run seed-v2-rehearsal-data.sql first';
  END IF;
END
$guard$;
SET session_replication_role = replica;

-- ---- profiles (23): 1-2 super_admin, 3-4 city_admin, 5 city_finance, 6 subcity_admin, 7 intake_agent, 8 advisor,
--      9-11 local_broker, 12-23 tenant (12-14 is_owner; 15 owns listings without the flag; 16-22 neither; 23 soft-deleted)
WITH n AS (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM public.profiles)
UPDATE public.profiles p SET
  role = (CASE WHEN n.rn <= 2 THEN 'super_admin' WHEN n.rn <= 4 THEN 'city_admin' WHEN n.rn = 5 THEN 'city_finance'
               WHEN n.rn = 6 THEN 'subcity_admin' WHEN n.rn = 7 THEN 'intake_agent' WHEN n.rn = 8 THEN 'advisor'
               WHEN n.rn <= 11 THEN 'local_broker' ELSE 'tenant' END)::"UserRole",
  is_owner = (n.rn BETWEEN 12 AND 14),
  assignment_status = (CASE WHEN n.rn IN (4, 10) THEN 'blocked' WHEN n.rn IN (7, 22) THEN 'revoked' ELSE 'active' END)::"AssignmentStatus",
  deleted_at = CASE WHEN n.rn = 23 THEN now() - interval '30 days' END,
  identity_verification_status = (CASE WHEN n.rn IN (12, 13, 16) THEN 'verified' WHEN n.rn = 14 THEN 'pending' ELSE 'unverified' END)::"VerificationStatus",
  identity_verified_at = CASE WHEN n.rn IN (12, 13, 16) THEN now() - interval '40 days' END
FROM n WHERE n.id = p.id;

-- ---- listings (54), in id order
--   1-26 active+public, 27-28 active NOT public, 29-30 under_offer, 31 reserved, 32-33 draft, 34-35 pending_verification,
--   36 rented, 37 rented_outside_platform, 38 sold, 39 sold_outside_platform, 40 expired, 41-42 closed (lister-owned),
--   43 unavailable (lister-owned), 44 temporarily_closed (lister-owned), 45 closed owned by a former staff account,
--   46-54 active+public
-- owners: tenants 12-15 (the P6 ones) and brokers 9-10 (the two with a local_broker_profiles row: the FK is honoured so a
-- pg_restore can re-add it), except 45 (subcity_admin, profile 6)
CREATE TEMP TABLE _p AS SELECT id, row_number() OVER (ORDER BY id) AS rn FROM public.profiles;
CREATE TEMP TABLE _l AS SELECT id, row_number() OVER (ORDER BY id) AS rn FROM public.listings;
UPDATE public.listings l SET
  status = (CASE
    WHEN n.rn <= 26 THEN 'active' WHEN n.rn <= 28 THEN 'active' WHEN n.rn <= 30 THEN 'under_offer' WHEN n.rn = 31 THEN 'reserved'
    WHEN n.rn <= 33 THEN 'draft' WHEN n.rn <= 35 THEN 'pending_verification' WHEN n.rn = 36 THEN 'rented'
    WHEN n.rn = 37 THEN 'rented_outside_platform' WHEN n.rn = 38 THEN 'sold' WHEN n.rn = 39 THEN 'sold_outside_platform'
    WHEN n.rn = 40 THEN 'expired' WHEN n.rn <= 42 THEN 'closed' WHEN n.rn = 43 THEN 'unavailable'
    WHEN n.rn = 44 THEN 'temporarily_closed' WHEN n.rn = 45 THEN 'closed' ELSE 'active' END)::"ListingStatus",
  is_public = NOT (n.rn BETWEEN 27 AND 28) AND n.rn NOT IN (32, 33),
  owner_id = (SELECT id FROM _p WHERE rn = CASE WHEN n.rn = 45 THEN 6
                                                WHEN n.rn BETWEEN 9 AND 14 THEN 9 + (n.rn % 2)
                                                ELSE 12 + (n.rn % 4) END),
  local_broker_id = CASE WHEN n.rn BETWEEN 9 AND 14 THEN (SELECT id FROM _p WHERE rn = 9 + (n.rn % 2)) END,
  price = 150000 + n.rn * 1000,
  activated_at = CASE WHEN n.rn NOT IN (32, 33, 34, 35) THEN now() - interval '1 day' * (60 - n.rn) END,
  last_renewed_at = CASE WHEN n.rn % 3 = 0 THEN now() - interval '10 days' END,
  expires_at = now() + interval '5 days',
  deleted_at = CASE WHEN n.rn = 54 THEN now() - interval '2 days' END
FROM _l n WHERE n.id = l.id;

-- ---- owner price drops (production has 2): one real drop, one "promotion" at a higher price (not a drop)
WITH x AS (SELECT lp.id, row_number() OVER (ORDER BY lp.id) AS k FROM public.listing_promotions lp)
UPDATE public.listing_promotions lp SET
  listing_id = (SELECT id FROM _l WHERE rn = x.k),
  price = (SELECT price FROM public.listings WHERE id = (SELECT id FROM _l WHERE rn = x.k)) * CASE WHEN x.k = 1 THEN 0.9 ELSE 1.1 END,
  starts_at = now() - interval '3 days', ends_at = now() + interval '20 days'
FROM x WHERE x.id = lp.id;

-- ---- the live boost (production has 1): confirmed and still running
UPDATE public.listing_boost_records SET
  listing_id = (SELECT id FROM _l WHERE rn = 3), requested_by_id = (SELECT id FROM _p WHERE rn = 12),
  status = 'confirmed', approved_at = now() - interval '2 days', expires_at = now() + interval '12 days';

-- ---- brokers: profiles 9 and 10 share a company name; 11 has no local_broker_profiles row (production has 2 rows)
DELETE FROM public.local_broker_profiles;
INSERT INTO public.local_broker_profiles (id, primary_sub_city_id, managed_by_subcity_admin_id, additional_info)
SELECT (SELECT id FROM _p WHERE rn = r), (SELECT id FROM public.sub_cities ORDER BY id LIMIT 1), (SELECT id FROM public.subcity_admin_profiles ORDER BY id LIMIT 1),
       jsonb_build_object('company_name', 'Habesha Homes', 'license_number', 'LIC-00' || r)
FROM generate_series(9, 10) r;

-- ---- identity documents (production has 0; the rows below exercise V1): 12 has two approved rows, 13 one, 14 pending, 15 rejected
INSERT INTO public.identity_verifications (profile_id, status, document_url, reviewed_by_id, reviewed_at, rejection_reason)
SELECT (SELECT id FROM _p WHERE rn = v.rn), v.st::"VerificationStatus", 'verifications/' || v.rn || '-' || v.k || '.jpg',
       CASE WHEN v.st IN ('verified', 'rejected') THEN (SELECT id FROM _p WHERE rn = 1) END,
       CASE WHEN v.st IN ('verified', 'rejected') THEN now() - interval '1 day' * (40 - v.k) END,
       CASE WHEN v.st = 'rejected' THEN 'blurry' END
FROM (VALUES (12, 'verified', 1), (12, 'verified', 2), (13, 'verified', 1), (14, 'pending', 1), (15, 'rejected', 1)) v(rn, st, k);

-- ---- Better Auth: phone verified for even-numbered profiles 2..16; three live sessions with v1 stamps
INSERT INTO public.ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "updatedAt")
SELECT p.id, 'fx ' || p.rn, 'fx' || p.rn || '@example.test', true, '+2519000000' || lpad(p.rn::text, 2, '0'),
       CASE WHEN p.rn % 2 = 0 THEN true WHEN p.rn % 3 = 0 THEN false END, now()
FROM _p p WHERE p.rn <= 16
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.ba_session (token, "expiresAt", "userId", "portalRole", "assignmentStatus", "updatedAt")
SELECT 'fx-token-' || _p.rn, now() + interval '7 days', p.id, p.role::text, p.assignment_status::text, now()
FROM public.profiles p JOIN _p ON _p.id = p.id WHERE _p.rn IN (1, 4, 6, 7, 12);

-- ---- payment accounts: production has 3 boost accounts and 0 company accounts; add two company ones, one a duplicate
DELETE FROM public.company_payment_accounts;
UPDATE public.boost_bank_accounts b SET account_number = '10000' || x.k
  FROM (SELECT id, row_number() OVER (ORDER BY id) AS k FROM public.boost_bank_accounts) x WHERE x.id = b.id;
INSERT INTO public.company_payment_accounts (city_id, kind, provider_name, account_name, account_number, sort_order)
SELECT (SELECT id FROM public.cities ORDER BY id LIMIT 1), 'bank', 'Dup Bank', 'Gezalink PLC', a, 0
FROM (VALUES ('100002'), ('200001')) v(a);

-- ---- v1 workflow graphs and a violation, to show they are archived and then emptied
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('requirement', 'open', 'qualified'), ('listing', 'draft', 'active'), ('offer', 'sent', 'accepted');
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('listing', 'log'), ('offer', 'enforce');
INSERT INTO public.workflow_transition_violations (entity, row_id, from_status, to_status, reason)
VALUES ('listing', (SELECT id FROM _l WHERE rn = 1), 'draft', 'active', 'unsanctioned_writer');

-- Every single-column foreign key must hold: the triggers were off, so nothing else checked it, and a pg_restore of
-- the pre-migration dump (the rehearsal's rollback drill) re-adds each FK and fails on a row that breaks it.
DO $fk$
DECLARE k record; n bigint; bad text := '';
BEGIN
  FOR k IN
    SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS parent, a.attname AS ccol, pa.attname AS pcol, c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND array_length(c.conkey, 1) = 1
  LOOP
    EXECUTE format('SELECT count(*) FROM %s c WHERE c.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM %s p WHERE p.%I = c.%I)',
                   k.child, k.ccol, k.parent, k.pcol, k.ccol) INTO n;
    IF n > 0 THEN bad := bad || format(' %s(%s rows)', k.conname, n); END IF;
  END LOOP;
  IF bad <> '' THEN RAISE EXCEPTION 'seed-v2-core-fixture: foreign keys violated:%', bad; END IF;
END $fk$;

DROP TABLE _p, _l;
