-- scratch database only. Synthetic rows to see how the planner's choice depends on statistics.
BEGIN;
SET LOCAL session_replication_role = replica;   -- no FKs / triggers: these rows are only here to give the planner statistics
INSERT INTO public.listings (title, price, property_type, purpose, sub_city_id, owner_id, updated_at, status, ranked_at, quality_score, activated_at, published_at)
SELECT 't'||g, 1000+g, 'apartment', (ARRAY['rent','sale'])[1+g%2]::"ListingPurpose", gen_random_uuid(), gen_random_uuid(), now(),
       (ARRAY['draft','draft','draft','draft','active','active','rejected','archived'])[1+g%8]::"ListingStatus",
       now() - (g||' minutes')::interval, g%100, now() - (g||' minutes')::interval, now() - (g||' minutes')::interval
FROM generate_series(1, :n) g;
ANALYZE public.listings;
SET LOCAL enable_seqscan = off;
SET LOCAL plan_cache_mode = force_generic_plan;
PREPARE q1(text,text,text) AS SELECT id FROM public.listings WHERE status IN (CAST($1::text AS "ListingStatus"), CAST($2::text AS "ListingStatus")) AND deleted_at IS NULL AND purpose = CAST($3::text AS "ListingPurpose") ORDER BY ranked_at DESC NULLS LAST, quality_score DESC, activated_at DESC NULLS LAST, id LIMIT 25;
EXPLAIN EXECUTE q1('active','under_offer','rent');
ROLLBACK;
