-- dec-22 phase 1.2: was SEC-01 used? READ ONLY (the transaction refuses any write). Run against production only with the owner's go-ahead:
--   docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -v ON_ERROR_STOP=1 < docs/dec_22/sec01_production_check.sql
-- A row is a CANDIDATE for a moderator to look at, not proof. No phone numbers, emails or names are selected.
BEGIN TRANSACTION READ ONLY;
\pset footer on

\echo '== 1. v1 renew (free re-ranking). owner_renew_listing alone writes this notice with deep_link /owner. A deleted notice hides a call.'
SELECT payload ->> 'listing_id' AS listing_id, recipient_id AS owner_id, count(*) AS calls, min(created_at) AS first, max(created_at) AS last
FROM public.in_app_notifications
WHERE template_id = 'listing_renewed' AND deep_link = '/owner' AND created_at >= '2026-12-02'
GROUP BY 1, 2 ORDER BY calls DESC, last DESC;

\echo '== 2. live content that differs from what was reviewed, with no revision waiting (title, text, type, purpose, location)'
SELECT l.id, l.owner_id, l.status, l.updated_at
FROM public.listings l
WHERE l.status IN ('active', 'under_offer', 'paused') AND l.deleted_at IS NULL
  AND l.reviewed_hash IS DISTINCT FROM public._listing_content_hash(l)
  AND NOT EXISTS (SELECT 1 FROM public.listing_revisions r WHERE r.listing_id = l.id AND r.status = 'pending')
ORDER BY l.updated_at DESC;

\echo '== 3. price changes on a listing already published, made by its owner, with no applied revision around them'
SELECT h.listing_id, h.changed_by AS owner_id, h.old_price, h.new_price, h.changed_at
FROM public.listing_price_history h
JOIN public.listings l ON l.id = h.listing_id AND l.owner_id = h.changed_by
WHERE h.changed_at >= '2026-12-02'
  AND NOT EXISTS (SELECT 1 FROM public.listing_revisions r WHERE r.listing_id = h.listing_id AND r.status = 'applied'
                    AND r.reviewed_at BETWEEN h.changed_at - interval '1 minute' AND h.changed_at + interval '1 minute')
ORDER BY h.changed_at DESC;

\echo '== 4. submitted with no check run ever recorded (the v2 submit always records one; a posting-fee order still being reviewed is not v1)'
SELECT l.id, l.owner_id, l.status, l.created_at, l.updated_at
FROM public.listings l
WHERE l.status IN ('pending_review', 'active', 'under_offer', 'paused', 'rejected') AND l.deleted_at IS NULL AND l.created_at >= '2026-12-02'
  AND NOT EXISTS (SELECT 1 FROM public.listing_moderation_checks c WHERE c.listing_id = l.id)
ORDER BY l.created_at DESC;

\echo '== 5. avatars that are not a key in the owner''s own folder (SEC-02)'
SELECT id AS profile_id, left(avatar_url, 60) AS avatar_url_start
FROM public.profiles
WHERE avatar_url IS NOT NULL AND avatar_url !~ ('^avatars/' || id::text || '/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$')
ORDER BY 1;

ROLLBACK;
