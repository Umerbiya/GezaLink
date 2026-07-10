-- Frozen anti-leakage classification for listings (pr.web-portal §0, §1.3).
-- Hand-applied: Prisma db push does not manage triggers or backfills. Idempotent.

-- 1) Freeze is_high_value at PUBLICATION (first transition into status='active'),
--    from the current (latest) anti-leakage threshold. Fires on INSERT-as-active
--    and on the draft/other -> active transition, so every publication path
--    (portal approveListing, mobile owner RPC, etc.) is covered uniformly. It
--    deliberately does NOT fire on active->active UPDATEs, so the Super Admin
--    Re-classify-all job (which UPDATEs is_high_value directly) is never clobbered.
CREATE OR REPLACE FUNCTION public.set_listing_high_value()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  thr numeric;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.status::text = 'active')
     OR (TG_OP = 'UPDATE' AND NEW.status::text = 'active' AND OLD.status IS DISTINCT FROM NEW.status) THEN
    SELECT anti_leakage_threshold_etb INTO thr
      FROM public.system_configuration
      ORDER BY created_at DESC
      LIMIT 1;
    NEW.is_high_value := (NEW.price >= COALESCE(thr, 30000));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_listing_high_value ON public.listings;
CREATE TRIGGER trg_set_listing_high_value
  BEFORE INSERT OR UPDATE ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.set_listing_high_value();

-- 2) Backfill every existing listing from the current threshold. Already-published
--    listings get their correct classification now; drafts are harmless (re-frozen
--    on publish). Historical thresholds aren't retained, so "current" is the best
--    available basis for the one-time backfill.
UPDATE public.listings
SET is_high_value = (
  price >= (
    SELECT anti_leakage_threshold_etb
    FROM public.system_configuration
    ORDER BY created_at DESC
    LIMIT 1
  )
);
