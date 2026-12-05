-- v2 S6.6: SEO and closed-listing handling (docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.6).
--
-- A closed listing stays on the web for 30 days with a "No longer available" note and similar listings, then its URL answers 410. That
-- needs one fact nothing recorded: WHEN the listing closed. `updated_at` moves on every edit, and the status history is the audit log,
-- which the public site cannot read. So `listings.closed_at` is stamped by a trigger (like `review_queued_at` in S3.3), which means every
-- way into a closed status sets it: the lister's `markClosed`, the expiry cron, a take-down, the legacy RPCs of shipped builds.
--
-- "Closed" here is the five statuses a customer can no longer act on and that the lister cannot simply switch back:
-- rented, sold, expired, removed, archived. A pause is not closed (it is a lister's choice and `resume` undoes it), and the renewal of an
-- expired listing leaves the set, which clears the stamp.
--
-- Nothing in this file moves a status, adds a door or touches a grant: `closed_at` is a plain column the trigger writes.

ALTER TABLE public.listings ADD COLUMN closed_at timestamptz;

COMMENT ON COLUMN public.listings.closed_at IS
  'S6.6: when the listing entered rented, sold, expired, removed or archived; NULL while it is in any other status. Stamped by trg_listings_closed_at, never by application code. The public page of a rented, sold or expired listing is up for 30 days from here, then 410.';

CREATE OR REPLACE FUNCTION public.fn_stamp_listing_closed()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_closed constant text[] := ARRAY['rented', 'sold', 'expired', 'removed', 'archived'];
BEGIN
  IF NEW.status::text = ANY (v_closed) THEN
    -- closed to closed (a take-down of an expired listing) keeps the first date: the 30 days run from when it stopped being available
    NEW.closed_at := COALESCE(CASE WHEN OLD.status::text = ANY (v_closed) THEN OLD.closed_at END, now());
  ELSE
    NEW.closed_at := NULL;
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER trg_listings_closed_at
  BEFORE UPDATE OF status ON public.listings
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_stamp_listing_closed();

-- Listings that closed before this migration: an expired one closed at its expiry date; the others at their last change.
UPDATE public.listings
   SET closed_at = COALESCE(CASE WHEN status = 'expired' THEN expires_at END, updated_at)
 WHERE status IN ('rented', 'sold', 'expired', 'removed', 'archived')
   AND closed_at IS NULL;
