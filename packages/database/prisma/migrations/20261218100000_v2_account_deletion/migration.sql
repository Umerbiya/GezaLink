-- R3.1 (dec-13, AUD-004): a member deletes their own account, completely, in one transaction.
--
-- Until now `requestAccountDeletion` only set `deleted_at` and scrambled two columns: the status stayed `active`, the login and the
-- sessions survived, the email stayed, and the listings, the plan and the open offers were all still there. This migration adds the one
-- door that does the whole job, by DEC-1 (immediate, no grace period):
--
--   * every listing that is not closed is ARCHIVED (an `under_offer` one is first put back to `active`, so the accepted offer is rescinded
--     rather than left pointing at a dead listing); the existing triggers cancel its boosts, decline its open offers, cancel its viewings
--     and close its threads;
--   * a pending listing revision is withdrawn first (the same as the lister's own archive);
--   * `awaiting_payment` orders are cancelled through `_move_order`; a `payment_submitted` order is NOT touched (money may have moved: Finance
--     decides), and its reference goes into the audit row;
--   * a live subscription ends now as `cancelled`, with no refund (decision Q3);
--   * the person's own open offers and viewings on OTHER people's listings are withdrawn and cancelled, so nobody waits for an answer;
--   * approved and pending verifications are revoked or rejected through `_transition_verification` and their document numbers are cleared
--     (the evidence files are deleted by the `verification-expiry` cron 90 days after, like any revoked row);
--   * the profile becomes `deleted` with `deleted_at`, and its personal details are scrubbed: name, email, phone, avatar, telegram,
--     contact channels, the agency page, the billing details, favorites, saved searches, recently viewed, device tokens and notices;
--   * one audit row (`account_deleted_by_owner`) with the counts, and one `account.deleted` notice queued to the address the account had
--     BEFORE the scrub (the job carries it: the row does not any more).
--
-- Invoices are not touched: they are immutable and keep the buyer snapshot, which is the legal record. Nothing here writes a status
-- except through the door that owns it.
--
-- What it does not do, on purpose: it does not delete the Better Auth user, accounts or sessions, nor bucket objects. That is the service's
-- step after the commit; the door queues `account.purge_auth` (with the object keys) in the same transaction as the fallback.

CREATE OR REPLACE FUNCTION public._delete_my_account(p_reason text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_p         public.profiles%ROWTYPE;
  v_reason    text := nullif(btrim(coalesce(p_reason, '')), '');
  v_email     text;
  v_locale    text;
  v_agency    public.agency_profiles%ROWTYPE;
  r           record;
  n_listings  integer := 0;
  n_revisions integer := 0;
  n_orders    integer := 0;
  n_subs      integer := 0;
  n_offers    integer := 0;
  n_viewings  integer := 0;
  n_verifs    integer := 0;
  v_for_finance jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT * INTO v_p FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_p.deleted_at IS NOT NULL OR v_p.status = 'deleted' THEN
    RAISE EXCEPTION 'account_deleted';
  END IF;
  -- staff are removed by an Admin (`_set_profile_status`), never by themselves; a suspended member MAY delete their own account
  IF v_p.role <> 'user' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'reason';
  END IF;

  -- the address and the language the notice goes to: read now, the scrub below removes the first
  v_email := coalesce(v_p.email, (SELECT b.email FROM public.ba_user b WHERE b.id = v_uid));
  IF v_email IS NOT NULL AND (btrim(v_email) = '' OR v_email LIKE '%@phone.gezalink.invalid') THEN
    v_email := NULL;
  END IF;
  v_locale := CASE WHEN v_p.notification_prefs ->> 'locale' = 'am' THEN 'am' ELSE 'en' END;

  -- 1. money that is waiting on the person: their own cancel edge (the posting-fee listing goes back to a draft in the same door)
  FOR r IN SELECT o.id FROM public.orders o WHERE o.user_id = v_uid AND o.status = 'awaiting_payment' ORDER BY o.created_at, o.id LOOP
    PERFORM public._move_order(r.id, 'cancelled', 'account_deleted', 'account deleted by its owner');
    n_orders := n_orders + 1;
  END LOOP;
  -- a receipt Finance has not decided on: left alone, and named so Finance can see why the buyer is gone
  SELECT coalesce(jsonb_agg(o.reference ORDER BY o.created_at), '[]'::jsonb) INTO v_for_finance
    FROM public.orders o WHERE o.user_id = v_uid AND o.status = 'payment_submitted';

  -- 2. the person's listings. A pending revision is withdrawn like the lister's own archive does; an accepted offer is rescinded first
  FOR r IN SELECT rv.id FROM public.listing_revisions rv JOIN public.listings l ON l.id = rv.listing_id
            WHERE l.owner_id = v_uid AND rv.status = 'pending' ORDER BY rv.id LOOP
    PERFORM public._move_revision(r.id, 'withdrawn', 'pending', 'account_deleted', NULL);
    n_revisions := n_revisions + 1;
  END LOOP;
  FOR r IN SELECT l.id, l.status FROM public.listings l
            WHERE l.owner_id = v_uid AND l.deleted_at IS NULL AND l.status NOT IN ('rented', 'sold', 'removed', 'archived')
            ORDER BY l.id LOOP
    IF r.status = 'under_offer' THEN
      PERFORM set_config('gezalink.offer_note', 'account_deleted', true);
      PERFORM public._transition_listing(r.id, 'active', 'under_offer');
      PERFORM set_config('gezalink.offer_note', '', true);
    END IF;
    IF public._move_listing(r.id, 'archived') THEN
      n_listings := n_listings + 1;
    END IF;
  END LOOP;

  -- 3. the plan ends now (after the listings: archiving one frees its slot, and the end expires every slot that is left)
  FOR r IN SELECT s.id FROM public.subscriptions s WHERE s.user_id = v_uid AND s.status IN ('active', 'past_due') ORDER BY s.id LOOP
    PERFORM public._sub_end(r.id, 'cancelled', 'account_deleted', false);
    n_subs := n_subs + 1;
  END LOOP;

  -- 4. what the person was waiting on from other people: their open offers withdrawn, an accepted one rescinded, their viewings cancelled
  FOR r IN SELECT o.id FROM public.offers o WHERE o.seeker_id = v_uid AND o.status IN ('pending', 'countered') ORDER BY o.id FOR UPDATE LOOP
    PERFORM public._offer_set_status(r.id, 'withdrawn');
    PERFORM public._offer_log(r.id, v_uid, 'withdrawn', NULL, 'account_deleted');
    n_offers := n_offers + 1;
  END LOOP;
  FOR r IN SELECT DISTINCT o.listing_id FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
            WHERE o.seeker_id = v_uid AND o.status = 'accepted' AND l.status = 'under_offer' ORDER BY o.listing_id LOOP
    PERFORM set_config('gezalink.offer_note', 'account_deleted', true);
    IF public._transition_listing(r.listing_id, 'active', 'under_offer') THEN
      n_offers := n_offers + 1;
    END IF;
    PERFORM set_config('gezalink.offer_note', '', true);
  END LOOP;
  FOR r IN SELECT w.id FROM public.viewings w WHERE w.seeker_id = v_uid AND w.status IN ('requested', 'rescheduled', 'confirmed') ORDER BY w.id FOR UPDATE LOOP
    PERFORM public._viewing_set_status(r.id, 'cancelled');
    UPDATE public.viewings SET cancel_reason = 'account_deleted', cancelled_by = v_uid WHERE id = r.id;
    PERFORM public._viewing_log(r.id, v_uid, 'cancelled', 'account_deleted');
    n_viewings := n_viewings + 1;
  END LOOP;

  -- 5. the person's claims: an approved one is revoked, a pending one rejected (the badge goes with them), and the numbers on them are cleared
  FOR r IN SELECT v.id, v.status FROM public.verifications v WHERE v.profile_id = v_uid AND v.status IN ('approved', 'submitted') ORDER BY v.id LOOP
    IF r.status = 'approved' THEN
      PERFORM public._transition_verification(r.id, 'revoked', 'approved');
      UPDATE public.verifications SET revoked_at = now(), reason_code = 'account_deleted' WHERE id = r.id;
    ELSE
      PERFORM public._transition_verification(r.id, 'rejected', 'submitted');
      UPDATE public.verifications SET reviewed_at = now(), reason_code = 'account_deleted' WHERE id = r.id;
    END IF;
    n_verifs := n_verifs + 1;
  END LOOP;
  UPDATE public.verifications SET document_no = NULL, name_on_document = NULL, tin = NULL
   WHERE profile_id = v_uid AND (document_no IS NOT NULL OR name_on_document IS NOT NULL OR tin IS NOT NULL);

  -- 6. the agency page (the keys are returned so the service can delete the images), then the profile itself
  SELECT * INTO v_agency FROM public.agency_profiles WHERE profile_id = v_uid FOR UPDATE;
  IF FOUND THEN
    UPDATE public.agency_profiles SET
      business_name = 'Deleted agency', slug = 'deleted-' || substr(replace(v_uid::text, '-', ''), 1, 12),
      logo_key = NULL, cover_key = NULL, about_en = NULL, about_am = NULL, office_address = NULL, office_phone = NULL,
      website = NULL, languages = '{}', license_number = NULL, updated_at = now()
     WHERE profile_id = v_uid;
  END IF;

  UPDATE public.profiles SET
    status = 'deleted', deleted_at = now(), full_name = 'Deleted user', email = NULL, phone_number = NULL, avatar_url = NULL,
    telegram_username = NULL, contact_channels = '{}', updated_at = now()
   WHERE id = v_uid;

  -- what only the person used: nothing here is a record anyone else owns (an invoice keeps its own snapshot of the buyer)
  DELETE FROM public.billing_details WHERE profile_id = v_uid;
  DELETE FROM public.user_favorites WHERE profile_id = v_uid;
  DELETE FROM public.saved_searches WHERE profile_id = v_uid;
  DELETE FROM public.recently_viewed WHERE profile_id = v_uid;
  DELETE FROM public.device_push_tokens WHERE profile_id = v_uid;
  DELETE FROM public.in_app_notifications WHERE recipient_id = v_uid;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('account_deleted_by_owner', 'profile', v_uid, v_uid,
          jsonb_build_object('status', v_p.status, 'role', v_p.role),
          jsonb_build_object('status', 'deleted', 'listings_archived', n_listings, 'revisions_withdrawn', n_revisions,
                             'orders_cancelled', n_orders, 'orders_left_for_finance', v_for_finance, 'subscriptions_ended', n_subs,
                             'offers_closed', n_offers, 'viewings_cancelled', n_viewings, 'verifications_closed', n_verifs),
          coalesce('Account deleted by its owner: ' || v_reason, 'Account deleted by its owner'));

  IF v_email IS NOT NULL THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'account.deleted', 'recipient_id', v_uid, 'entity_id', v_uid,
                                                    'email_to', v_email, 'locale', v_locale, 'vars', '{}'::jsonb));
  END IF;

  -- The login (Better Auth user, accounts, sessions) and the bucket images are removed AFTER this commits, by the service. The job is queued
  -- here, in the same transaction, so a crash between the commit and that step cannot leave a deleted profile with a working login; it is
  -- idempotent, so it is a no-op when the service already did the work.
  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('account.purge_auth', jsonb_build_object('profile_id', v_uid,
          'keys', to_jsonb(ARRAY(SELECT k FROM unnest(ARRAY[v_p.avatar_url, v_agency.logo_key, v_agency.cover_key]) AS k WHERE k IS NOT NULL))));

  RETURN jsonb_build_object(
    'id', v_uid, 'status', 'deleted', 'previous', v_p.status,
    'listings_archived', n_listings, 'orders_cancelled', n_orders, 'orders_left_for_finance', v_for_finance,
    'subscriptions_ended', n_subs, 'offers_closed', n_offers, 'viewings_cancelled', n_viewings,
    'avatar_key', v_p.avatar_url, 'agency_logo_key', v_agency.logo_key, 'agency_cover_key', v_agency.cover_key,
    'notified', v_email IS NOT NULL);
END
$function$;

REVOKE ALL ON FUNCTION public._delete_my_account(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._delete_my_account(text) TO authenticated, service_role;

-- The seed of the `account.deleted` notice (generated from the catalog: `pnpm --filter @Gezalink/api generate:notification-seed`).
-- BEGIN GENERATED SEED
INSERT INTO public.notification_templates (key, channel, locale, category, title, body, deep_link_pattern, web_link_pattern, variables) VALUES
  ('account.deleted', 'email', 'en', 'security', 'Your account was deleted', 'Your account was deleted at your request. Your listings were taken down, your plan ended and your personal details were removed. Invoices already issued stay on record for tax. If you did not ask for this, contact support.', '/account', '/', ARRAY[]::text[]),
  ('account.deleted', 'email', 'am', 'security', 'መለያዎ ተሰርዟል', 'መለያዎ በጥያቄዎ ተሰርዟል። ማስታወቂያዎችዎ ተነስተዋል፣ እቅድዎ ተቋርጧል፣ የግል መረጃዎም ተወግዷል። ቀደም ሲል የተሰጡ ደረሰኞች ለግብር ሲባል ይቆያሉ። ይህን ያልጠየቁ ከሆነ ድጋፍን ያነጋግሩ።', '/account', '/', ARRAY[]::text[]);
-- END GENERATED SEED
