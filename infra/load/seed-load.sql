-- S7.2 load-test fixture. NEVER run against production or a database anyone else uses.
--
-- Builds a launch-sized marketplace on a scratch database made the CI way (roles.sql + prisma migrate deploy):
--   3 cities x 10 sub-cities, 5,000 listers, 2,000 seekers (each with a Better Auth bearer session `load-seeker-<n>`),
--   50,000 discoverable listings (1 to 5 photos and metadata each), 300 live Premium boosts, 60 live Featured boosts,
--   one open conversation per seeker with 20 messages of history, and 1,000,000 listing_events over the last 90 days.
--
-- Rows are written as the superuser with triggers off (session_replication_role = replica): this is a fixture, so the
-- status doors and the audit triggers are deliberately bypassed. The load test then exercises the real doors
-- (`_send_message`) through apps/api.
--
--   psql "$LOAD_DB_URL" -v ON_ERROR_STOP=1 -f infra/load/seed-load.sql
\set ON_ERROR_STOP on
SET session_replication_role = replica;
SET client_min_messages = warning;
SELECT setseed(0.72);

BEGIN;

INSERT INTO public.system_configuration (id) VALUES ('GLOBAL_SETTINGS') ON CONFLICT (id) DO NOTHING;

-- geography -----------------------------------------------------------------------------------------------------------------
INSERT INTO public.cities (id, name)
SELECT ('00000000-0000-4000-8000-0000000000c' || c)::uuid, (ARRAY['Addis Ababa', 'Adama', 'Hawassa'])[c]
  FROM generate_series(1, 3) c;
INSERT INTO public.sub_cities (id, city_id, name, slug)
SELECT ('00000000-0000-4000-8001-' || lpad((c * 100 + s)::text, 12, '0'))::uuid,
       ('00000000-0000-4000-8000-0000000000c' || c)::uuid, 'Area ' || c || '-' || s, 'area-' || c || '-' || s
  FROM generate_series(1, 3) c, generate_series(1, 10) s;

-- people: 5,000 listers (1 to 5,000) and 2,000 seekers (5,001 to 7,000) -----------------------------------------------------------
CREATE TEMP TABLE load_people AS
SELECT n, ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid AS id, n > 5000 AS seeker
  FROM generate_series(1, 7000) n;

INSERT INTO public.ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "createdAt", "updatedAt")
SELECT id, 'Load ' || n, 'load-' || n || '@load.gezalink.invalid', true,
       '+2519' || lpad(n::text, 8, '0'), true, now() - interval '200 days', now()
  FROM load_people;
INSERT INTO public.profiles (id, full_name, phone_number, email, role, status, account_type, created_at, updated_at)
SELECT id, 'Load ' || n, '+2519' || lpad(n::text, 8, '0'), 'load-' || n || '@load.gezalink.invalid', 'user', 'active',
       CASE WHEN NOT seeker AND n % 10 = 0 THEN 'agency'::"AccountType" WHEN NOT seeker THEN 'individual'::"AccountType" END,
       now() - interval '200 days', now()
  FROM load_people;
-- Bearer sessions: the bearer() plugin accepts the raw session token. Seven days (the full expiresIn) so Better Auth does not
-- refresh them (an UPDATE per request) during the run; a session less than a day from new is left alone (updateAge).
INSERT INTO public.ba_session (token, "expiresAt", "userId", "portalRole", "portalStatus", "createdAt", "updatedAt")
SELECT 'load-' || CASE WHEN seeker THEN 'seeker-' || (n - 5000) ELSE 'lister-' || n END,
       now() + interval '7 days', id, 'user', 'active', now(), now()
  FROM load_people;
-- Phone verifications: sending a message needs one, and the views derive the trust badges per row from this table.
INSERT INTO public.verifications (profile_id, kind, status, reviewed_at, created_at)
SELECT id, 'phone', 'approved', now() - interval '100 days', now() - interval '100 days'
  FROM load_people;
-- Identity verifications for a tenth of the listers (Verified Owner).
INSERT INTO public.verifications (profile_id, kind, status, document_type, reviewed_at, created_at)
SELECT id, 'identity', 'approved', 'national_id', now() - interval '90 days', now() - interval '95 days'
  FROM load_people WHERE NOT seeker AND n % 10 = 3;

-- listings -----------------------------------------------------------------------------------------------------------------------
CREATE TEMP TABLE load_listings AS
SELECT n,
       ('00000000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid AS id,
       ('00000000-0000-4000-9000-' || lpad((1 + (n % 5000))::text, 12, '0'))::uuid AS owner_id,
       1 + (n % 3) AS city,
       1 + ((n / 3) % 10) AS sub,
       (ARRAY['apartment', 'house', 'condo', 'commercial', 'land'])[1 + (n % 5)]::"PropertyType" AS property_type,
       CASE WHEN n % 3 = 0 THEN 'sale' ELSE 'rent' END::"ListingPurpose" AS purpose,
       now() - (random() * interval '60 days') AS published_at,
       (random() * 100)::smallint AS quality
  FROM generate_series(1, 50000) n;

INSERT INTO public.listings (id, title, description, price, property_type, purpose, sub_city_id, owner_id, status,
                             activated_at, published_at, ranked_at, expires_at, lat, lng, show_map,
                             quality_score, created_at, updated_at)
SELECT id, 'Load listing ' || n, repeat('A bright, quiet home close to the main road. ', 6),
       CASE WHEN purpose = 'rent' THEN 5000 + (n % 200) * 500 ELSE 2000000 + (n % 300) * 100000 END,
       property_type, purpose,
       ('00000000-0000-4000-8001-' || lpad((city * 100 + sub)::text, 12, '0'))::uuid, owner_id,
       CASE WHEN n % 50 = 0 THEN 'under_offer' ELSE 'active' END::"ListingStatus",
       published_at, published_at, published_at + (random() * interval '5 days'), now() + interval '30 days',
       9.0 + random() * 0.1, 38.7 + random() * 0.1, n % 4 = 0,
       quality, published_at - interval '1 day', now()
  FROM load_listings;

INSERT INTO public.property_metadata (id, bedrooms, bathrooms, area_sqm, floor_count, has_parking, is_furnished)
SELECT id, 1 + n % 5, 1 + n % 3, 40 + n % 400, 1 + n % 10, n % 2 = 0, n % 3 = 0 FROM load_listings;

INSERT INTO public.listing_media (listing_id, storage_url, upload_source, is_primary, sort_order, uploaded_by_id, status)
SELECT l.id, 'listings/' || l.id || '/' || k || '.jpg', 'owner_upload', k = 0, k, l.owner_id, 'ready'
  FROM load_listings l, generate_series(0, 4) k
 WHERE k <= l.n % 5;

-- A few price cuts, so the price_reduced badge's subquery finds rows.
INSERT INTO public.listing_price_history (listing_id, old_price, new_price, changed_at, changed_by)
SELECT l.id, li.price * 1.1, li.price, now() - interval '3 days', l.owner_id
  FROM load_listings l JOIN public.listings li ON li.id = l.id WHERE l.n % 40 = 0;

-- boosts: 300 live Premium, 20 live Featured per city ------------------------------------------------------------------------------
CREATE TEMP TABLE load_boosts AS
SELECT l.id AS listing_id, l.owner_id, l.city, CASE WHEN l.n % 7 = 0 THEN 'premium' ELSE 'featured' END AS kind, gen_random_uuid() AS ent_id
  FROM load_listings l
 WHERE l.n % 50 <> 0 AND ((l.n % 7 = 0 AND l.n <= 2100 * 1) OR (l.n % 7 = 1 AND l.n <= 420));

INSERT INTO public.entitlements (id, user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at)
SELECT ent_id, owner_id, CASE kind WHEN 'premium' THEN 'boost_premium' ELSE 'boost_featured' END::"EntitlementKind", 7, 'grant',
       'consumed', listing_id, now() - interval '1 day'
  FROM load_boosts;
INSERT INTO public.listing_boosts (listing_id, kind, entitlement_id, city_id, duration_days, starts_at, ends_at, status)
SELECT listing_id, kind::"BoostKind", ent_id,
       CASE WHEN kind = 'featured' THEN ('00000000-0000-4000-8000-0000000000c' || city)::uuid END,
       7, now() - interval '1 day', now() + interval '6 days', 'active'
  FROM load_boosts;

-- conversations: seeker k talks to the lister of listing k*20 -------------------------------------------------------------------
CREATE TEMP TABLE load_threads AS
SELECT s.n - 5000 AS k, s.id AS seeker_id, l.id AS listing_id, l.owner_id AS lister_id,
       ('00000000-0000-4000-b000-' || lpad((s.n - 5000)::text, 12, '0'))::uuid AS id
  FROM load_people s
  JOIN load_listings l ON l.n = (s.n - 5000) * 20 + 1
 WHERE s.seeker;

INSERT INTO public.conversations (id, listing_id, seeker_id, lister_id, status, last_message_at)
SELECT id, listing_id, seeker_id, lister_id, 'open', now() - interval '1 hour' FROM load_threads;
INSERT INTO public.conversation_participants (conversation_id, profile_id)
SELECT id, seeker_id FROM load_threads UNION ALL SELECT id, lister_id FROM load_threads;
INSERT INTO public.messages (conversation_id, sender_id, kind, body, created_at)
SELECT t.id, CASE WHEN i % 2 = 1 THEN t.seeker_id ELSE t.lister_id END, 'text', 'History message ' || i,
       now() - interval '1 day' + i * interval '1 minute'
  FROM load_threads t, generate_series(1, 20) i;

COMMIT;

-- analytics events: 1,000,000 over 90 days (partitions first, so nothing lands in the default partition) -------------------------
SET session_replication_role = origin;
SELECT public._ensure_listing_event_partitions(2);
DO $$
DECLARE m date;
BEGIN
  -- the two months before the ones `_ensure_listing_event_partitions` makes
  FOR i IN 2 .. 3 LOOP
    m := (date_trunc('month', now() AT TIME ZONE 'UTC') - make_interval(months => i))::date;
    EXECUTE format('CREATE TABLE IF NOT EXISTS public.%I PARTITION OF public.listing_events FOR VALUES FROM (%L) TO (%L)',
                   format('listing_events_y%sm%s', to_char(m, 'YYYY'), to_char(m, 'MM')),
                   (m::timestamp AT TIME ZONE 'UTC'), ((m + interval '1 month')::timestamp AT TIME ZONE 'UTC'));
  END LOOP;
END $$;
SET session_replication_role = replica;
INSERT INTO public.listing_events (listing_id, kind, source, actor_id, session_id, at)
SELECT ('00000000-0000-4000-a000-' || lpad((1 + (g % 50000))::text, 12, '0'))::uuid,
       (ARRAY['impression', 'impression', 'impression', 'impression', 'view', 'view', 'favorite', 'reveal', 'conversation'])[1 + (g % 9)]::"ListingEventKind",
       'organic', NULL, gen_random_uuid(), now() - random() * interval '89 days'
  FROM generate_series(1, 1000000) g;
SET session_replication_role = origin;

ANALYZE;
