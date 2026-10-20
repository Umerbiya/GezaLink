-- Hand-run log mirror of Prisma migration 20261021140000_listing_withdrawal (P3.2). Apply the Prisma migrations first.
-- Oct-19 plan P3.2: withdrawing or deleting a listing closes the demand side (audit A1).
--
-- Before: owner_delete_listing and delete_broker_listing set deleted_at and is_public=false and
-- nothing else, so a deleted listing kept live offers, confirmed showings and shortlist rows. The
-- admin delete in TS already moved the listing to `closed` first, which fires the existing
-- trg_listing_unavailable_cascade, but that cascade ignored ACCEPTED offers.
--
-- Now:
--   * _assert_listing_withdrawable(listing) raises listing_has_live_deal while the listing is
--     `reserved` or has a deal awaiting verification or correction. A withdrawal cannot be done
--     safely there: abandon the deal first (P3.1).
--   * both SQL deletes move the listing to `closed` through _transition_listing BEFORE setting
--     deleted_at, so the cascade fires for every delete path.
--   * the cascade also ends ACCEPTED offers that never became a deal (-> fell_through, the
--     customer is told), and releases an open reservation.
--   * offers_listing_id_fkey is RESTRICT: a listing with offers can no longer be hard-deleted.
-- New error code: listing_has_live_deal (existing codes unchanged; the broker delete keeps
-- listing_has_active_deal for deals that are already verified).

CREATE FUNCTION public._assert_listing_withdrawable(p_listing uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.listings l WHERE l.id = p_listing AND l.status = 'reserved')
     OR EXISTS (SELECT 1 FROM public.listing_transactions t
                 WHERE t.listing_id = p_listing
                   AND t.verification_status IN ('pending_financial_verification', 'correction_requested')) THEN
    RAISE EXCEPTION 'listing_has_live_deal' USING ERRCODE = 'P0003';
  END IF;
END
$function$;

-- The cascade, with the accepted-offer step added after the open-offer step.
CREATE OR REPLACE FUNCTION public._listing_unavailable_cascade(p_listing uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r       record;
  v_title text;
  v_reqs  uuid[] := ARRAY[]::uuid[];
BEGIN
  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = p_listing;

  -- Shortlist rows -> unavailable. A customer's own `rejected` is a fact about the
  -- customer's taste and stays.
  FOR r IN
    UPDATE public.requirement_listings rl
       SET status = 'unavailable', updated_at = now()
     WHERE rl.listing_id = p_listing AND rl.status IN ('suggested', 'interested')
    RETURNING rl.requirement_id
  LOOP
    v_reqs := v_reqs || r.requirement_id;
  END LOOP;

  -- Open offers -> rejected(listing_unavailable).
  FOR r IN
    SELECT o.id, o.requirement_id
      FROM public.offers o
     WHERE o.listing_id = p_listing AND o.status IN ('draft', 'submitted', 'countered')
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'rejected', p_actor, 'listing_unavailable');
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
  END LOOP;

  -- Accepted offers that never became a deal -> fell_through; the customer is told. An accepted
  -- offer that HAS a deal keeps its status: the deal is the record (a verified deal's listing
  -- closes out through this same cascade when the FOMO window ends).
  FOR r IN
    SELECT o.id, o.requirement_id, c.profile_id AS customer_profile
      FROM public.offers o
      LEFT JOIN public.customers c ON c.id = o.customer_id
     WHERE o.listing_id = p_listing AND o.status = 'accepted'
       AND NOT EXISTS (SELECT 1 FROM public.listing_transactions t WHERE t.offer_id = o.id)
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'fell_through', p_actor);
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
    IF r.customer_profile IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (r.customer_profile, 'offer_fell_through',
              jsonb_build_object('offer_id', r.id, 'listing_id', p_listing),
              'Arrangement fell through',
              '"' || coalesce(v_title, 'The property') || '" is no longer available, so your accepted offer fell through. This is not a rejection of your terms.',
              '/offers/' || r.id);
    END IF;
  END LOOP;

  -- An open reservation has nothing left to hold.
  PERFORM public._release_reservation(p_listing, 'withdrawn');

  -- Unstarted showings -> cancelled(listing_unavailable); the slot is released by
  -- _transition_showing. An in-progress visit is left to finish: the executor is
  -- standing in the property, and completing it is how the outcome gets recorded.
  FOR r IN
    SELECT s.id, s.requirement_id
      FROM public.showing_requests s
     WHERE s.listing_id = p_listing AND s.status IN ('requested', 'confirmed')
     ORDER BY s.created_at
  LOOP
    PERFORM public._transition_showing(r.id, 'cancelled', p_actor, 'listing_unavailable');
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
  END LOOP;

  -- Tell each affected LIVE requirement's advisor, once. The requirement itself is
  -- never moved: "the property disappears" is an edge case of a request, not its end.
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  SELECT pr.current_advisor_id, 'listing_unavailable_advisor',
         jsonb_build_object('listing_id', p_listing, 'requirement_id', pr.id),
         'Property no longer available',
         '"' || coalesce(v_title, 'A property') || '" is no longer available. Offers and showings on it were closed; the customer''s search is still open.',
         '/admin/requirements/' || pr.id
    FROM public.property_requirements pr
   WHERE pr.id = ANY (v_reqs)
     AND pr.current_advisor_id IS NOT NULL
     AND pr.status IN ('new', 'qualifying', 'active', 'paused');
END
$function$;

CREATE OR REPLACE FUNCTION public.owner_delete_listing(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  perform public._assert_listing_withdrawable(p_id);
  -- Closing first fires the demand-side cascade (offers, showings, shortlist, advisors).
  perform public._transition_listing(p_id, 'closed');

  update public.listings
    set deleted_at = now(), is_public = false, updated_at = now()
    where id = p_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_active int;
begin
  -- A verified deal is history the listing cannot walk away from.
  select count(*) into v_active
    from public.listing_transactions t
   where t.listing_id = p_id
     and t.verification_status = 'verified';
  if v_active > 0 then
    raise exception 'listing_has_active_deal' using errcode = 'P0003';
  end if;

  if not exists (select 1 from public.listings
                  where id = p_id and local_broker_id = b and deleted_at is null and status <> 'closed') then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;

  -- Reserved, or a deal awaiting verification / correction: listing_has_live_deal.
  perform public._assert_listing_withdrawable(p_id);
  perform public._transition_listing(p_id, 'closed');

  update public.listings
     set deleted_at = now(), is_public = false, updated_at = now()
   where id = p_id and local_broker_id = b and deleted_at is null;
  if not found then raise exception 'listing_not_found' using errcode = 'P0002'; end if;

  return jsonb_build_object('id', p_id, 'deleted', true);
end $function$;

ALTER TABLE public.offers DROP CONSTRAINT offers_listing_id_fkey;
ALTER TABLE public.offers ADD CONSTRAINT offers_listing_id_fkey
  FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON DELETE RESTRICT;

DO $$
DECLARE
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
  r text;
BEGIN
  IF has_owner THEN
    ALTER FUNCTION public._assert_listing_withdrawable(uuid) OWNER TO gezalink_owner;
  END IF;
  REVOKE ALL ON FUNCTION public._assert_listing_withdrawable(uuid) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public._assert_listing_withdrawable(uuid) FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._assert_listing_withdrawable(uuid) TO service_role;
  END IF;
END
$$;
