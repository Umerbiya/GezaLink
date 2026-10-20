-- Phase 7: Make listing_source immutable via a Postgres trigger.
-- Once a listing row is created, the listing_source column can never be updated.
-- This enforces the hard rule: listing_source is set at creation and never mutated.

CREATE OR REPLACE FUNCTION prevent_listing_source_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.listing_source IS DISTINCT FROM NEW.listing_source THEN
    RAISE EXCEPTION 'listing_source is immutable and cannot be changed after creation.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_listing_source ON public.listings;

CREATE TRIGGER trg_immutable_listing_source
  BEFORE UPDATE ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION prevent_listing_source_change();
