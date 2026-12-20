-- Removes exactly what seed-prod-realistic-listings.sql inserted (matched by the ids it derives).
-- Listings take their metadata, media and price history with them (ON DELETE CASCADE); the
-- agency pages go with their profiles. Anything a real person did to these listings meanwhile
-- (a conversation, a favourite) cascades away too, so run it before the listings are shown to users.
--
--   ssh 161.97.86.152 'docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -v ON_ERROR_STOP=1' \
--     < infra/scripts/seed-prod-realistic-listings.down.sql
BEGIN;
DELETE FROM listings
 WHERE owner_id IN (SELECT md5('gezalink-seed-2026-12:profile:' || k)::uuid
                      FROM unnest(ARRAY['hana','dawit','selam','yonas','meron','kebede','sheger','habesha','prime']) AS k)
   AND id IN (SELECT md5('gezalink-seed-2026-12:listing:' || n)::uuid FROM generate_series(1, 36) AS n);
DELETE FROM profiles
 WHERE id IN (SELECT md5('gezalink-seed-2026-12:profile:' || k)::uuid
                FROM unnest(ARRAY['hana','dawit','selam','yonas','meron','kebede','sheger','habesha','prime']) AS k);
COMMIT;
