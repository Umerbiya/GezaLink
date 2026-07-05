-- Phase 8: Listing Lifecycle Triggers & Cron Setup

-- 1. Trigger to block updates transitioning away from 'closed' status
CREATE OR REPLACE FUNCTION prevent_closed_listing_reopen()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status = 'closed' AND NEW.status != 'closed' THEN
    RAISE EXCEPTION 'A closed listing is terminal and cannot be reopened.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_closed_listing_reopen ON public.listings;

CREATE TRIGGER trg_prevent_closed_listing_reopen
  BEFORE UPDATE ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION prevent_closed_listing_reopen();

-- 2. Supabase pg_cron jobs for lifecycle management
-- Requires pg_cron extension to be enabled in Supabase.
-- Note: Supabase UI or edge functions might be preferred, but pg_cron is natively supported.

-- Enable extension if not exists (Requires Postgres superuser, usually enabled in Supabase)
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Schedule 30-day demotion (runs daily at midnight)
SELECT cron.schedule('listing_demotion_30d', '0 0 * * *', $$
  UPDATE public.listings 
  SET is_demoted = true
  WHERE status = 'active'
    AND last_renewed_at < NOW() - INTERVAL '30 days'
    AND is_demoted = false 
    AND deleted_at IS NULL;
$$);

-- Schedule 60-day soft delete (runs daily at 1 AM)
SELECT cron.schedule('listing_soft_delete_60d', '0 1 * * *', $$
  UPDATE public.listings 
  SET deleted_at = NOW(), status = 'expired'
  WHERE status = 'active'
    AND last_renewed_at < NOW() - INTERVAL '60 days'
    AND deleted_at IS NULL;
$$);

-- Schedule 90-day cold archive (runs daily at 2 AM)
SELECT cron.schedule('listing_archive_90d', '0 2 * * *', $$
  UPDATE public.listings 
  SET archived_at = NOW()
  WHERE status = 'expired'
    AND deleted_at < NOW() - INTERVAL '90 days'
    AND archived_at IS NULL;
$$);

-- Schedule Boost expiry (runs hourly)
SELECT cron.schedule('listing_boost_expiry', '0 * * * *', $$
  UPDATE public.listings l
  SET is_boosted = false
  FROM public.listing_boost_records b
  WHERE l.id = b.listing_id
    AND l.is_boosted = true
    AND b.expires_at < NOW()
    AND NOT EXISTS (
      -- Make sure there isn't another active boost record
      SELECT 1 FROM public.listing_boost_records b2 
      WHERE b2.listing_id = l.id AND (b2.expires_at > NOW() OR b2.expires_at IS NULL)
    );
$$);
