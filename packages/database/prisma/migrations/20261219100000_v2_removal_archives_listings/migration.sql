-- R3.3 (dec-13, AUD-029, decision DEC-9): removing an account takes its listings down, in the same transaction.
--
-- Until now `_set_profile_status(p, 'deleted')` only wrote the status. The person was signed out and refused everywhere, but every one of
-- their listings stayed `active`: the marketplace kept showing, and kept sending seekers to, a lister who could no longer answer. DEC-9:
-- ARCHIVE them, the same as a member deleting their own account (R3.1, `_delete_my_account`). A removed account cannot be reinstated
-- (`invalid_status` from `deleted`), so a final archive is consistent, and it is the same end state either way a profile reaches `deleted`.
--
--   * a SUSPENSION is untouched: the listings stay up, as documented (a moderator removes one on its own page);
--   * on `deleted`, every listing of the person that is not closed (not rented, sold, removed or archived) is archived through
--     `_move_listing` (the caller is Admin, who may take every edge), drafts included; an `under_offer` one is first put back to `active`,
--     so the accepted offer is rescinded rather than left pointing at an archived listing (the same step `_delete_my_account` takes); a
--     pending revision is withdrawn first. The existing triggers cancel its boosts, decline its open offers, cancel its viewings and close
--     its threads;
--   * the audit row (`user_access_removed`) carries the counts: `listings_archived` and `revisions_withdrawn`.
--
-- The loop runs BEFORE the status write, so the archive is judged while the owner is still a normal account.
--
-- Not done here, on purpose: the person's own subscription, their open offers and viewings on other people's listings and their
-- verifications (R3.1 clears those for a SELF-deletion; the plan for this phase is the listings only).
--
-- `_user_detail` gains `listings_open`, the number a removal would archive, so the confirmation dialog can name it. The old
-- `listings_active` (live only) keeps its meaning for the suspension dialog.

CREATE OR REPLACE FUNCTION public._user_detail(p_profile uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin', 'moderator', 'finance']);
  v_role text;
  v_p public.profiles%ROWTYPE;
  v_mod boolean;
  v_money boolean;
BEGIN
  SELECT role::text INTO v_role FROM public.profiles WHERE id = v_uid;
  v_mod := v_role IN ('admin', 'moderator');
  v_money := v_role IN ('admin', 'finance');
  SELECT * INTO v_p FROM public.profiles WHERE id = p_profile;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'P0002'; END IF;

  RETURN jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_p.id, 'full_name', v_p.full_name, 'email', v_p.email, 'phone_number', v_p.phone_number,
      'role', v_p.role, 'account_type', v_p.account_type, 'status', v_p.status, 'deleted_at', v_p.deleted_at,
      'created_at', v_p.created_at, 'updated_at', v_p.updated_at,
      'last_sign_in_at', (SELECT b."lastSignInAt" FROM public.ba_user b WHERE b.id = v_p.id),
      'trust_badges', to_jsonb(public._profile_trust_badges(v_p.id)),
      'member_badge', public._profile_member_badge(v_p.id),
      'agency', (SELECT jsonb_build_object('business_name', a.business_name, 'slug', a.slug) FROM public.agency_profiles a WHERE a.profile_id = v_p.id)),
    'verifications', CASE WHEN v_mod THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'kind', v.kind, 'status', v.status, 'reason_code', v.reason_code,
                                          'expires_on', v.expires_on, 'reviewed_at', v.reviewed_at, 'created_at', v.created_at)
                       ORDER BY v.created_at DESC)
        FROM public.verifications v WHERE v.profile_id = p_profile), '[]'::jsonb) END,
    'listings', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'status', x.status, 'created_at', x.created_at,
                                          'expires_at', x.expires_at) ORDER BY x.created_at DESC)
        FROM (SELECT l.id, l.title, l.status, l.created_at, l.expires_at FROM public.listings l
               WHERE l.owner_id = p_profile AND l.deleted_at IS NULL ORDER BY l.created_at DESC LIMIT 25) x), '[]'::jsonb),
    'listings_total', (SELECT count(*) FROM public.listings l WHERE l.owner_id = p_profile AND l.deleted_at IS NULL),
    'listings_active', (SELECT count(*) FROM public.listings l WHERE l.owner_id = p_profile AND l.deleted_at IS NULL AND l.status = 'active'),
    'listings_open', (SELECT count(*) FROM public.listings l WHERE l.owner_id = p_profile AND l.deleted_at IS NULL AND l.status NOT IN ('rented', 'sold', 'removed', 'archived')),
    'orders', CASE WHEN v_money THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'reference', x.reference, 'status', x.status, 'total', x.total,
                                          'currency', x.currency, 'created_at', x.created_at) ORDER BY x.created_at DESC)
        FROM (SELECT o.id, o.reference, o.status, o.total, o.currency, o.created_at FROM public.orders o
               WHERE o.user_id = p_profile ORDER BY o.created_at DESC LIMIT 15) x), '[]'::jsonb) END,
    'subscriptions', CASE WHEN v_money THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'plan_code', x.code, 'plan_name', x.name_en, 'status', x.status,
                                          'billing_period', x.billing_period, 'current_period_end', x.current_period_end,
                                          'grace_until', x.grace_until, 'ended_at', x.ended_at, 'end_reason', x.end_reason)
                       ORDER BY x.created_at DESC)
        FROM (SELECT s.id, pl.code, pl.name_en, s.status, s.billing_period, s.current_period_end, s.grace_until, s.ended_at,
                     s.end_reason, s.created_at
                FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id
               WHERE s.user_id = p_profile ORDER BY s.created_at DESC LIMIT 10) x), '[]'::jsonb) END,
    'reports', CASE WHEN v_mod THEN jsonb_build_object(
      'listing', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'listing_id', x.listing_id, 'listing_title', x.title, 'reasons', x.reasons,
                                            'status', x.status, 'created_at', x.created_at) ORDER BY x.created_at DESC)
          FROM (SELECT r.id, r.listing_id, l.title, r.reasons, r.status, r.created_at FROM public.listing_reports r
                  JOIN public.listings l ON l.id = r.listing_id WHERE l.owner_id = p_profile
                 ORDER BY r.created_at DESC LIMIT 15) x), '[]'::jsonb),
      'message', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'conversation_id', x.conversation_id, 'reason', x.reason,
                                            'status', x.status, 'created_at', x.created_at) ORDER BY x.created_at DESC)
          FROM (SELECT mr.id, mr.conversation_id, mr.reason, mr.status, mr.created_at FROM public.message_reports mr
                  JOIN public.messages m ON m.id = mr.message_id WHERE m.sender_id = p_profile
                 ORDER BY mr.created_at DESC LIMIT 15) x), '[]'::jsonb)) END,
    'audit', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'action', x.action, 'entity_type', x.entity_type, 'actor_id', x.actor_id,
                                          'actor_name', x.actor_name, 'old_value', x.old_value, 'new_value', x.new_value,
                                          'note', x.note, 'created_at', x.created_at) ORDER BY x.created_at DESC)
        FROM (SELECT a.id, a.action, a.entity_type, a.actor_id, ap.full_name AS actor_name, a.old_value, a.new_value, a.note, a.created_at
                FROM public.audit_logs a LEFT JOIN public.profiles ap ON ap.id = a.actor_id
               WHERE (a.actor_id = p_profile OR (a.entity_type = 'profile' AND a.entity_id = p_profile))
                 AND (v_role = 'admin' OR a.actor_id = v_uid)
               ORDER BY a.created_at DESC LIMIT 30) x), '[]'::jsonb),
    'audit_scope', CASE WHEN v_role = 'admin' THEN 'all' ELSE 'own' END);
END
$function$;

CREATE OR REPLACE FUNCTION public._set_profile_status(p_profile uuid, p_status text, p_reason text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin', 'moderator']);
  v_caller public.profiles%ROWTYPE;
  v_t public.profiles%ROWTYPE;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  r record;
  n_listings integer := 0;
  n_revisions integer := 0;
BEGIN
  SELECT * INTO v_caller FROM public.profiles WHERE id = v_uid;
  IF v_caller.status <> 'active' THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'suspended', 'deleted') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status'; END IF;
  IF p_profile = v_uid THEN RAISE EXCEPTION 'cannot_change_own_access'; END IF;
  SELECT * INTO v_t FROM public.profiles WHERE id = p_profile FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_status = 'deleted' AND v_caller.role <> 'admin' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_caller.role = 'moderator' AND v_t.role <> 'user' THEN RAISE EXCEPTION 'non_staff_target'; END IF;
  IF v_t.status = 'deleted' OR v_t.status::text = p_status THEN RAISE EXCEPTION 'invalid_status'; END IF;
  IF p_status = 'active' AND v_t.status <> 'suspended' THEN RAISE EXCEPTION 'invalid_status'; END IF;
  IF p_status IN ('suspended', 'deleted') THEN
    IF v_reason IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;
    IF char_length(v_reason) > 500 THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'reason'; END IF;
  END IF;

  -- DEC-9: a removal archives the person's listings in this transaction (a suspension leaves them up)
  IF p_status = 'deleted' THEN
    FOR r IN SELECT rv.id FROM public.listing_revisions rv JOIN public.listings l ON l.id = rv.listing_id
              WHERE l.owner_id = p_profile AND rv.status = 'pending' ORDER BY rv.id LOOP
      PERFORM public._move_revision(r.id, 'withdrawn', 'pending', 'account_removed', NULL);
      n_revisions := n_revisions + 1;
    END LOOP;
    FOR r IN SELECT l.id, l.status FROM public.listings l
              WHERE l.owner_id = p_profile AND l.deleted_at IS NULL AND l.status NOT IN ('rented', 'sold', 'removed', 'archived')
              ORDER BY l.id LOOP
      IF r.status = 'under_offer' THEN
        PERFORM set_config('gezalink.offer_note', 'account_removed', true);
        PERFORM public._transition_listing(r.id, 'active', 'under_offer');
        PERFORM set_config('gezalink.offer_note', '', true);
      END IF;
      IF public._move_listing(r.id, 'archived') THEN
        n_listings := n_listings + 1;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.profiles SET status = p_status::public."ProfileStatus", updated_at = now() WHERE id = p_profile;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (CASE p_status WHEN 'active' THEN 'user_reinstated' WHEN 'suspended' THEN 'user_suspended' ELSE 'user_access_removed' END,
          'profile', p_profile, v_uid,
          jsonb_build_object('status', v_t.status),
          CASE WHEN p_status = 'deleted'
               THEN jsonb_build_object('status', p_status, 'reason', v_reason, 'listings_archived', n_listings, 'revisions_withdrawn', n_revisions)
               ELSE jsonb_build_object('status', p_status, 'reason', v_reason) END,
          CASE p_status WHEN 'active' THEN 'Account reinstated'
                        WHEN 'suspended' THEN 'Account suspended: ' || v_reason
                        ELSE 'Access removed: ' || v_reason || ' (' || n_listings || ' listing' || CASE WHEN n_listings = 1 THEN '' ELSE 's' END || ' archived)' END);

  IF p_status = 'suspended' THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'account.suspended', 'recipient_id', p_profile, 'entity_id', p_profile,
                                                    'vars', jsonb_build_object('reason', v_reason)));
  ELSIF p_status = 'active' THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'account.reinstated', 'recipient_id', p_profile, 'entity_id', p_profile,
                                                    'vars', '{}'::jsonb));
  END IF;

  RETURN jsonb_build_object('id', p_profile, 'status', p_status, 'previous', v_t.status, 'role', v_t.role)
         || CASE WHEN p_status = 'deleted' THEN jsonb_build_object('listings_archived', n_listings) ELSE '{}'::jsonb END;
END
$function$;
