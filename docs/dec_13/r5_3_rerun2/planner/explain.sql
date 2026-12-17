SET enable_seqscan = off;
SET plan_cache_mode = force_generic_plan;
PREPARE q1(text,text,text) AS SELECT id FROM public.listings WHERE status IN (CAST($1::text AS "ListingStatus"), CAST($2::text AS "ListingStatus")) AND deleted_at IS NULL AND purpose = CAST($3::text AS "ListingPurpose") ORDER BY ranked_at DESC NULLS LAST, quality_score DESC, activated_at DESC NULLS LAST, id LIMIT 25;
EXPLAIN EXECUTE q1('active','under_offer','rent');
