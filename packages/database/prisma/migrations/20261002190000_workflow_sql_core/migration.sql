-- Workflow rewrite, Phase 1.7: SQL core functions
-- (docs/new/implementation_plan/stage-1.md §Phase 1.7).
--
-- The single implementations every Stage 2 write path calls. Nothing calls them
-- yet; none is routed (apps/api's http-map.ts is unchanged), and EXECUTE is
-- granted to service_role only.
--
--   _normalize_phone              text -> '+251XXXXXXXXX' | NULL (parity: core-sdk normalizeEthiopianPhone)
--   _find_or_create_customer      one customer per contact key, advisory-locked (D7)
--   _link_customer_profile        profile <-> customer ONLY through a verified contact (D7)
--   _find_or_create_requirement   the D5 attach-or-create rule, advisory-locked per customer
--   _transition_requirement       the sanctioned requirement status writer (+ terminal cascade)
--   _transition_offer             the sanctioned offers.status_v2 writer
--   _transition_showing           the sanctioned showing_requests.status_v2 writer
--   _transition_customer          the sanctioned customers.status writer (1.6 correction)
--   _assign_requirement_advisor   the ONLY writer of property_requirements.current_advisor_id
--   resolve_requirement_advisor   tiered advisor routing (continuity, sub-city, city, platform)
--   _require_staff                generic actor gate (replaces _require_call_center_agent)
--   _executor_candidates          the D6 showing-executor pool
--   _require_showing_executor     execution is an assignment, not a role (D6)
--   _designated_closer            SQL port of assignment.ts#resolveAssignmentChain / resolveDealCloser
--   _agreement_capturers          D10 rule 1
--   _require_agreement_capturer   D10 rule 3 (per capture step)
--   _bind_agreement_code          D10 rule 3 (photo step): allocated -> bound_to_agreement
--   _assign_showing_executor      executor change before start; moves the calendar slot
--   _actor_customer               auth.uid()'s customer
-- Helpers (internal, same grants):
--   _profile_active, _active_advisor, _customer_survivor, _profile_verified_contacts,
--   _assignment_chain, _requirement_terminal_cascade
--
-- ---------------------------------------------------------------------------
-- Deviations from / precisions on stage-1.md, deliberate (recorded there too)
-- ---------------------------------------------------------------------------
-- 1. _normalize_phone's parity reference is core-sdk `normalizeEthiopianPhone`
--    (new), not `normalizeMsisdn`: the latter is the SMS gateway form 2519…
--    (no '+', never null). The stored form, ck_phone_normalized and
--    profiles.phone_number are '+251XXXXXXXXX' (runbook §Phase 1.2).
-- 2. AuditAction gains 'customer_merge_review' (the 1.6 note: the spec's value did
--    not exist) and 'customer_status_changed' (the audit row of _transition_customer).
-- 3. _find_or_create_customer, when given a profile: the profile is the strongest
--    key. It is first linked through _link_customer_profile (verified contacts
--    only). If the profile still has no customer, a NEW customer is created for it
--    and any customer that merely matched a typed contact is reported for review
--    (customer_merge_review) instead of being linked: attaching a profile through
--    an unverified, typed number is exactly the adopt_guest_activity hijack (D7).
-- 4. _actor_customer stays strict (not_a_customer when the profile has no
--    customer). Paths that CREATE work for a signed-in customer (submit_offer,
--    create_inquiry) call _find_or_create_customer(auth.uid(), …) instead.
-- 5. _find_or_create_requirement records shortlist source 'offer' for channel
--    send_offer and 'inquiry' otherwise; a new row is 'interested' (the customer
--    asked about it), an existing 'suggested' row is promoted to 'interested',
--    and no other status is overwritten.
-- 6. _transition_showing stamps executed_by_id (= the executor) in the same UPDATE
--    that moves the showing into in_progress: trg_showing_executor_rules accepts
--    the stamp only on that transition, so a later UPDATE by the RPC could never
--    set it.
-- 7. _transition_requirement's terminal cascade (Phase 2.9's table) is implemented
--    here, in _requirement_terminal_cascade, on the target model's columns
--    (status_v2, cancel_reason, follow_ups). It is SKIPPED while
--    gezalink.backfill = 'on': Phase 1.8 re-creates historical states, and each
--    child row gets its own mapped status there; cascading would overwrite it.
--    Legacy offers.status / showing_requests.status are not mirrored; Stage 2.7
--    decides how the compatibility window keeps them.
-- 8. _transition_* raise illegal_transition on a same-state call (a no-op would
--    hide a caller bug), and the not-found codes are offer_not_found /
--    showing_not_found (existing API codes) and requirement_not_found /
--    customer_not_found (new).
-- 9. _require_agreement_capturer('create') expects the draft row to exist already
--    (save_agreement_draft inserts it, then calls the gate; a raise rolls the
--    insert back). It checks auth.uid() against _agreement_capturers(its offer).
--    Every step also requires the offer to still be accepted and not
--    backup-queued (offer_not_accepted), and the caller to be active.
-- 10. _bind_agreement_code requires the agreement to be photo_uploaded
--    (agreement_not_ready, Stage 2.8's code), is idempotent for the same
--    (code, agreement), and refuses a second code for one agreement
--    (agreement_already_bound).
-- 11. _assign_showing_executor mirrors the executor into the legacy
--    assigned_broker_id / assigned_subcity_admin_id. Old start_broker_showing
--    still authorizes on `assigned_rep_id = b OR assigned_broker_id = b`; a stale
--    assigned_broker_id would let the replaced broker start the showing.
--    It does not notify the actor about their own change.
-- 12. _assign_requirement_advisor also moves the requirement's open follow-ups
--    from the old advisor to the new one (stage-2.md §2.5 puts this inside it).
--
-- Dependencies beyond Stage 1: _profile_verified_contacts reads public.ba_user
-- (migration 20260928120000_better_auth_identity), the phone/email verification
-- flags of Better Auth. On production that migration is not applied yet (runbook
-- §Phase 1.0 item 5); the functions are plpgsql, so they CREATE fine, but
-- _link_customer_profile fails at call time until it is.
--
-- Checked against infra/postgres/extracted/live-schema.sql / functions.sql
-- (2026-10-02) and the replica: no function named here exists; the live
-- _require_scheduler / _require_call_center_agent / resolve_offer_advisor /
-- adopt_guest_activity are left in place (Stage 2 / Stage 5 delete them);
-- _slot_bounds/_slot_index unchanged; templates 'showing_cancelled_rep',
-- 'showing_cancelled_tenant', 'offer_withdrawn', 'offer_fell_through',
-- 'reservation_lapsed' are existing in-app template ids.

-- ---------------------------------------------------------------------------
-- AuditAction additions (used only at run time, inside plpgsql bodies, so the
-- "new enum value cannot be used in the same transaction" rule does not bite).
-- ---------------------------------------------------------------------------

ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'customer_merge_review';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'customer_status_changed';

-- ===========================================================================
-- Helpers
-- ===========================================================================

-- Byte-identical to core-sdk normalizeEthiopianPhone; shared fixture
-- packages/core-sdk/src/__fixtures__/msisdn.json. Strips ASCII whitespace and
-- ( ) . - only; [0-9] rather than \d (Unicode digits differ between engines).
CREATE FUNCTION public._normalize_phone(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v     text;
  v_out text;
BEGIN
  IF p_raw IS NULL THEN
    RETURN NULL;
  END IF;
  v := regexp_replace(p_raw, '[ \t\n\r\f\v().-]', '', 'g');
  IF v = '' THEN
    RETURN NULL;
  END IF;

  IF left(v, 1) = '+' THEN
    v_out := v;
  ELSE
    IF left(v, 2) = '00' THEN
      v := substr(v, 3);
    END IF;
    IF left(v, 3) = '251' THEN
      v_out := '+' || v;
    ELSIF left(v, 1) = '0' THEN
      v_out := '+251' || substr(v, 2);
    ELSIF v ~ '^[79][0-9]{8}$' THEN
      v_out := '+251' || v;
    ELSE
      RETURN NULL;
    END IF;
  END IF;

  IF v_out ~ '^\+251[0-9]{9}$' THEN
    RETURN v_out;
  END IF;
  RETURN NULL;
END
$$;

-- An active, non-deleted profile (the auth-gate mirror, profiles.assignment_status).
CREATE FUNCTION public._profile_active(p_profile uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_profile
       AND p.assignment_status = 'active'
       AND p.deleted_at IS NULL);
$$;

-- An advisor who may be handed work: role advisor, active on BOTH the profile
-- mirror and the authoritative per-role row (role-assignment.ts writes both).
CREATE FUNCTION public._active_advisor(p_profile uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
      JOIN public.advisor_profiles ap ON ap.id = p.id
     WHERE p.id = p_profile
       AND p.role = 'advisor'
       AND p.assignment_status = 'active'
       AND p.deleted_at IS NULL
       AND ap.assignment_status = 'active');
$$;

-- Follows merged_into_id to the surviving customer (bounded: a cycle is impossible
-- by the merge rules, but a corrupt chain must not hang a request).
CREATE FUNCTION public._customer_survivor(p_customer uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id   uuid := p_customer;
  v_next uuid;
  i      int := 0;
BEGIN
  LOOP
    SELECT c.merged_into_id INTO v_next FROM public.customers c WHERE c.id = v_id;
    EXIT WHEN v_next IS NULL;
    v_id := v_next;
    i := i + 1;
    IF i > 32 THEN
      RAISE EXCEPTION 'customer_merge_cycle' USING ERRCODE = 'P0001', DETAIL = format('customer %s', p_customer);
    END IF;
  END LOOP;
  RETURN v_id;
END
$$;

-- The profile's VERIFIED contacts, normalized: Better Auth's phoneNumberVerified /
-- emailVerified on ba_user (profiles.id = ba_user.id). Synthetic phone-signup
-- addresses (@phone.gezalink.invalid) are never an email contact.
CREATE FUNCTION public._profile_verified_contacts(p_profile uuid, OUT phone text, OUT email text)
RETURNS record
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  SELECT CASE WHEN u."phoneNumberVerified" THEN public._normalize_phone(u."phoneNumber") END,
         CASE WHEN u."emailVerified" AND lower(btrim(u.email)) NOT LIKE '%@phone.gezalink.invalid'
              THEN nullif(lower(btrim(u.email)), '') END
    INTO phone, email
    FROM public.ba_user u
   WHERE u.id = p_profile;
END
$$;

-- ===========================================================================
-- Customers (D7)
-- ===========================================================================

-- Called after sign-in / phone verification (Stage 2.2 hook). Replaces
-- adopt_guest_activity (last-9-digits match on an UNVERIFIED phone).
CREATE FUNCTION public._link_customer_profile(p_profile_id uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone     text;
  v_email     text;
  v_customer  uuid;
  v_by_phone  uuid;
  v_by_email  uuid;
  v_cand      uuid;
  v_conflicts jsonb := '[]'::jsonb;
  v_key       text;
BEGIN
  IF p_profile_id IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profile_id) THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT c.phone, c.email INTO v_phone, v_email FROM public._profile_verified_contacts(p_profile_id) c;

  -- Same lock namespace and order as _find_or_create_customer (re-entrant there).
  FOR v_key IN
    SELECT k FROM unnest(ARRAY['profile:' || p_profile_id::text, 'phone:' || v_phone, 'email:' || v_email]) k
     WHERE k IS NOT NULL ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('cust:' || v_key));
  END LOOP;

  SELECT c.id INTO v_customer FROM public.customers c WHERE c.profile_id = p_profile_id;

  IF v_customer IS NULL THEN
    SELECT public._customer_survivor(cc.customer_id) INTO v_by_phone
      FROM public.customer_contacts cc WHERE cc.kind = 'phone' AND cc.value = v_phone;
    SELECT public._customer_survivor(cc.customer_id) INTO v_by_email
      FROM public.customer_contacts cc WHERE cc.kind = 'email' AND cc.value = v_email;

    -- Strongest verified key first (phone > email). Only an UNLINKED customer is
    -- adopted; one already linked to another profile is a conflict, never taken.
    FOREACH v_cand IN ARRAY ARRAY[v_by_phone, v_by_email] LOOP
      CONTINUE WHEN v_cand IS NULL;
      IF v_customer IS NULL THEN
        UPDATE public.customers
           SET profile_id = p_profile_id, updated_at = now()
         WHERE id = v_cand AND profile_id IS NULL
        RETURNING id INTO v_customer;
        IF v_customer IS NULL THEN
          v_conflicts := v_conflicts || jsonb_build_object('customer_id', v_cand, 'basis', 'linked_to_other_profile');
        END IF;
      ELSIF v_cand <> v_customer THEN
        v_conflicts := v_conflicts || jsonb_build_object('customer_id', v_cand, 'basis', 'verified_contact_elsewhere');
      END IF;
    END LOOP;

    IF jsonb_array_length(v_conflicts) > 0 THEN
      INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
      VALUES ('customer_merge_review', 'customer', coalesce(v_customer, (v_conflicts -> 0 ->> 'customer_id')::uuid),
              p_profile_id,
              jsonb_build_object('profile_id', p_profile_id, 'linked_customer_id', v_customer, 'candidates', v_conflicts),
              'link_customer_profile: verified contact belongs to another customer');
    END IF;
  END IF;

  IF v_customer IS NOT NULL THEN
    UPDATE public.customer_contacts
       SET verified_at = now()
     WHERE customer_id = v_customer
       AND verified_at IS NULL
       AND ((kind = 'phone' AND value = v_phone) OR (kind = 'email' AND value = v_email));

    UPDATE public.inquiries
       SET profile_id = p_profile_id
     WHERE customer_id = v_customer AND profile_id IS NULL;
  END IF;

  RETURN v_customer;
END
$$;

-- Never returns NULL when a key or a profile is given; any failure raises
-- (replaces the "fails soft" customer-identity resolver).
CREATE FUNCTION public._find_or_create_customer(
  p_profile_id uuid,
  p_phone      text,
  p_whatsapp   text,
  p_telegram   text,
  p_email      text,
  p_name       text,
  p_actor      uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone     text := public._normalize_phone(p_phone);
  v_whatsapp  text := public._normalize_phone(p_whatsapp);
  v_telegram  text := nullif(lower(regexp_replace(btrim(coalesce(p_telegram, '')), '^@+', '')), '');
  v_email     text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_name      text := nullif(btrim(coalesce(p_name, '')), '');
  v_vphone    text;
  v_vemail    text;
  v_key       text;
  v_winner    uuid;
  v_by_profile uuid;
  v_matches   jsonb;
  v_conflicts jsonb;
  v_owner     uuid;
  r           record;
BEGIN
  -- (1) Normalize and validate. A key that was given but does not normalize is an
  -- error, not a silently dropped key.
  IF nullif(btrim(coalesce(p_phone, '')), '') IS NOT NULL AND v_phone IS NULL THEN
    RAISE EXCEPTION 'invalid_phone' USING ERRCODE = 'P0001';
  END IF;
  IF nullif(btrim(coalesce(p_whatsapp, '')), '') IS NOT NULL AND v_whatsapp IS NULL THEN
    RAISE EXCEPTION 'invalid_phone' USING ERRCODE = 'P0001';
  END IF;
  IF v_email IS NOT NULL AND v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = 'P0001';
  END IF;
  IF v_telegram IS NOT NULL AND v_telegram !~ '^[a-z0-9_]{2,64}$' THEN
    RAISE EXCEPTION 'invalid_telegram' USING ERRCODE = 'P0001';
  END IF;
  IF p_profile_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profile_id) THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF p_profile_id IS NULL AND v_phone IS NULL AND v_whatsapp IS NULL AND v_email IS NULL AND v_telegram IS NULL THEN
    RAISE EXCEPTION 'customer_key_required' USING ERRCODE = 'P0001';
  END IF;

  IF p_profile_id IS NOT NULL THEN
    SELECT c.phone, c.email INTO v_vphone, v_vemail FROM public._profile_verified_contacts(p_profile_id) c;
  END IF;

  -- (2) One advisory lock per key, in sorted order (no deadlock). The profile's
  -- verified contacts are included so the nested _link_customer_profile only
  -- re-enters locks this transaction already holds.
  FOR v_key IN
    SELECT DISTINCT k FROM unnest(ARRAY[
      'profile:' || p_profile_id::text,
      'phone:' || v_phone, 'phone:' || v_whatsapp, 'phone:' || v_vphone,
      'email:' || v_email, 'email:' || v_vemail,
      'telegram:' || v_telegram]) k
     WHERE k IS NOT NULL ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('cust:' || v_key));
  END LOOP;

  -- (3) Profile first (linking it through verified contacts only), then contacts.
  IF p_profile_id IS NOT NULL THEN
    v_by_profile := public._link_customer_profile(p_profile_id);
  END IF;

  -- Every customer a contact key matched (merges followed), strongest basis first.
  SELECT coalesce(jsonb_agg(jsonb_build_object('customer_id', m.customer_id, 'basis', m.basis)
                            ORDER BY m.strength, m.customer_id), '[]'::jsonb)
    INTO v_matches
    FROM (
      SELECT DISTINCT ON (x.customer_id) x.customer_id, x.strength, x.basis
        FROM (
          SELECT public._customer_survivor(cc.customer_id) AS customer_id,
                 CASE WHEN cc.kind = 'phone' AND cc.value = v_phone THEN 2
                      WHEN cc.kind = 'phone'                        THEN 3
                      WHEN cc.kind = 'email'                        THEN 4
                      ELSE 5 END AS strength,
                 CASE WHEN cc.kind = 'phone' AND cc.value = v_phone THEN 'phone'
                      WHEN cc.kind = 'phone'                        THEN 'whatsapp'
                      ELSE cc.kind::text END AS basis
            FROM public.customer_contacts cc
           WHERE (cc.kind = 'phone'    AND cc.value IN (v_phone, v_whatsapp))
              OR (cc.kind = 'email'    AND cc.value = v_email)
              OR (cc.kind = 'telegram' AND cc.value = v_telegram)
        ) x
       ORDER BY x.customer_id, x.strength
    ) m;

  -- With a profile, the profile's customer wins (NULL: one is created for it) and
  -- every other matched customer is a conflict (deviation 3). Without one, the
  -- strongest match wins: phone > WhatsApp > email > Telegram.
  IF p_profile_id IS NOT NULL THEN
    v_winner := v_by_profile;
  ELSE
    v_winner := (v_matches -> 0 ->> 'customer_id')::uuid;
  END IF;

  SELECT coalesce(jsonb_agg(e), '[]'::jsonb) INTO v_conflicts
    FROM jsonb_array_elements(v_matches) e
   WHERE (e ->> 'customer_id')::uuid IS DISTINCT FROM v_winner;

  -- (4) None -> create. One -> enrich. Several -> keep the strongest, report.
  IF v_winner IS NULL THEN
    INSERT INTO public.customers (full_name, profile_id, created_by_id)
    VALUES (v_name, p_profile_id, p_actor)
    RETURNING id INTO v_winner;
  ELSIF v_name IS NOT NULL THEN
    UPDATE public.customers SET full_name = v_name, updated_at = now()
     WHERE id = v_winner AND full_name IS NULL;
  END IF;

  -- Attach every key no other customer owns. A key owned by another customer is
  -- the conflicting contact: never moved, never duplicated.
  FOR r IN
    SELECT k.kind, k.value, k.is_whatsapp FROM (VALUES
      (1, 'phone'::public."ContactKind",    v_phone,    v_whatsapp IS NOT DISTINCT FROM v_phone),
      (2, 'phone'::public."ContactKind",    CASE WHEN v_whatsapp IS DISTINCT FROM v_phone THEN v_whatsapp END, true),
      (3, 'email'::public."ContactKind",    v_email,    false),
      (4, 'telegram'::public."ContactKind", v_telegram, false)
    ) AS k(ord, kind, value, is_whatsapp)
    WHERE k.value IS NOT NULL
    ORDER BY k.ord
  LOOP
    SELECT cc.customer_id INTO v_owner
      FROM public.customer_contacts cc WHERE cc.kind = r.kind AND cc.value = r.value;
    IF v_owner IS NULL THEN
      INSERT INTO public.customer_contacts (customer_id, kind, value, is_whatsapp, is_primary)
      VALUES (v_winner, r.kind, r.value, r.is_whatsapp,
              NOT EXISTS (SELECT 1 FROM public.customer_contacts p
                           WHERE p.customer_id = v_winner AND p.kind = r.kind AND p.is_primary));
    ELSIF public._customer_survivor(v_owner) = v_winner AND r.is_whatsapp THEN
      UPDATE public.customer_contacts SET is_whatsapp = true
       WHERE kind = r.kind AND value = r.value AND NOT is_whatsapp;
    END IF;
  END LOOP;

  IF jsonb_array_length(v_conflicts) > 0 THEN
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
    VALUES ('customer_merge_review', 'customer', v_winner, p_actor,
            jsonb_build_object('profile_id', p_profile_id, 'chosen_customer_id', v_winner, 'candidates', v_conflicts),
            'find_or_create_customer: contact keys matched more than one customer; nothing was merged');
  END IF;

  -- Marks the profile's verified contacts on its (possibly new) customer.
  IF p_profile_id IS NOT NULL THEN
    PERFORM public._link_customer_profile(p_profile_id);
  END IF;

  RETURN v_winner;
END
$$;

-- auth.uid()'s customer. Strict (deviation 4).
CREATE FUNCTION public._actor_customer()
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_customer uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
    RAISE EXCEPTION 'not_a_customer' USING ERRCODE = 'P0001';
  END IF;
  v_customer := public._link_customer_profile(v_uid);
  IF v_customer IS NULL THEN
    RAISE EXCEPTION 'not_a_customer' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_customer;
END
$$;

-- The customer status writer the 1.6 guard needs (stage-1.md §1.6 correction).
CREATE FUNCTION public._transition_customer(
  p_id     uuid,
  p_to     public."CustomerStatus",
  p_actor  uuid,
  p_reason text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from   public."CustomerStatus";
  v_merged uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  SELECT c.status, c.merged_into_id INTO v_from, v_merged FROM public.customers c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_from = p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('customer %s: %s -> %s', p_id, v_from, p_to);
  END IF;
  IF v_merged IS NOT NULL AND p_to <> 'inactive' THEN
    RAISE EXCEPTION 'customer_merged' USING ERRCODE = 'P0001', DETAIL = format('customer %s', p_id);
  END IF;
  IF p_to = 'blocked' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'block_reason_required' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.transition', 'customer', true);
  UPDATE public.customers
     SET status = p_to,
         blocked_reason = CASE WHEN p_to = 'blocked' THEN v_reason END,
         updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('customer_status_changed', 'customer', p_id, p_actor,
          jsonb_build_object('status', v_from), jsonb_build_object('status', p_to), v_reason);
END
$$;

-- ===========================================================================
-- Requirements
-- ===========================================================================

-- D5: attach to the customer's most recently updated open requirement whose
-- purpose matches the listing's (or is unset); otherwise create one in 'new',
-- seeded from the listing. Serialized per customer.
CREATE FUNCTION public._find_or_create_requirement(
  p_customer uuid,
  p_listing  uuid,
  p_channel  public."InquiryChannel",
  p_actor    uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merged      uuid;
  v_listing     record;
  v_requirement uuid;
  v_source      public."RequirementListingSource" :=
                  CASE WHEN p_channel = 'send_offer' THEN 'offer' ELSE 'inquiry' END;
BEGIN
  SELECT c.merged_into_id INTO v_merged FROM public.customers c WHERE c.id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_merged IS NOT NULL THEN
    RAISE EXCEPTION 'customer_merged' USING ERRCODE = 'P0001',
      DETAIL = format('customer %s was merged into %s', p_customer, v_merged);
  END IF;

  SELECT l.id, l.purpose, l.property_type, l.sub_city_id, sc.city_id, l.price
    INTO v_listing
    FROM public.listings l
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = p_listing;
  IF v_listing.id IS NULL THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('req:' || p_customer::text));

  SELECT r.id INTO v_requirement
    FROM public.property_requirements r
   WHERE r.customer_id = p_customer
     AND r.status IN ('new', 'qualifying', 'active', 'paused')
     AND (r.purpose = v_listing.purpose OR r.purpose IS NULL)
   ORDER BY r.updated_at DESC, r.created_at DESC, r.id DESC
   LIMIT 1;

  IF v_requirement IS NULL THEN
    INSERT INTO public.property_requirements
      (customer_id, status, purpose, property_types, city_id, primary_sub_city_id,
       budget_min, budget_max, created_by_id)
    VALUES
      (p_customer, 'new', v_listing.purpose, ARRAY[v_listing.property_type], v_listing.city_id,
       v_listing.sub_city_id, round(v_listing.price * 0.8, 2), round(v_listing.price * 1.2, 2), p_actor)
    RETURNING id INTO v_requirement;
  END IF;

  INSERT INTO public.requirement_listings (requirement_id, listing_id, status, source, added_by_id)
  VALUES (v_requirement, p_listing, 'interested', v_source, p_actor)
  ON CONFLICT (requirement_id, listing_id) DO UPDATE
     SET status = CASE WHEN requirement_listings.status = 'suggested' THEN 'interested'::public."RequirementListingStatus"
                       ELSE requirement_listings.status END,
         updated_at = now();

  RETURN v_requirement;
END
$$;

-- Tiers: (0) continuity — an active advisor already owning another LIVE
-- requirement of this customer; (1) the primary sub-city; (2) the city;
-- (3) platform. Ties -> lowest live-requirement load, then random. No legacy
-- call_center_agent tier. NULL only when no active advisor exists at all.
CREATE FUNCTION public.resolve_requirement_advisor(p_requirement uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req    record;
  v_result uuid;
BEGIN
  SELECT r.id, r.customer_id, r.city_id, r.primary_sub_city_id INTO v_req
    FROM public.property_requirements r WHERE r.id = p_requirement;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;

  WITH advisors AS (
    SELECT p.id, ap.assigned_sub_city_id, sc.city_id
      FROM public.profiles p
      JOIN public.advisor_profiles ap ON ap.id = p.id
      JOIN public.sub_cities sc ON sc.id = ap.assigned_sub_city_id
     WHERE p.role = 'advisor' AND p.assignment_status = 'active' AND p.deleted_at IS NULL
       AND ap.assignment_status = 'active'
  ),
  candidates AS (
    SELECT a.id, 0 AS tier FROM advisors a
     WHERE EXISTS (SELECT 1 FROM public.property_requirements o
                    WHERE o.customer_id = v_req.customer_id AND o.id <> v_req.id
                      AND o.current_advisor_id = a.id
                      AND o.status IN ('new', 'qualifying', 'active', 'paused'))
    UNION ALL
    SELECT a.id, 1 FROM advisors a WHERE a.assigned_sub_city_id = v_req.primary_sub_city_id
    UNION ALL
    SELECT a.id, 2 FROM advisors a WHERE a.city_id = v_req.city_id
    UNION ALL
    SELECT a.id, 3 FROM advisors a
  ),
  load AS (
    SELECT o.current_advisor_id AS id, count(*)::int AS n
      FROM public.property_requirements o
     WHERE o.status IN ('new', 'qualifying', 'active', 'paused') AND o.current_advisor_id IS NOT NULL
     GROUP BY o.current_advisor_id
  )
  SELECT c.id INTO v_result
    FROM candidates c
    LEFT JOIN load l ON l.id = c.id
   ORDER BY c.tier, coalesce(l.n, 0), random()
   LIMIT 1;

  RETURN v_result;
END
$$;

-- The ONLY writer of current_advisor_id. Optimistic: p_expected_current is the
-- value the caller read; anything else -> assignment_conflict (two people
-- reassigning at once). Moves the requirement's open follow-ups from the old to
-- the new advisor (deviation 12). Never touches status.
CREATE FUNCTION public._assign_requirement_advisor(
  p_requirement      uuid,
  p_advisor          uuid,
  p_reason           public."AdvisorChangeReason",
  p_actor            uuid,
  p_note             text DEFAULT NULL,
  p_expected_current uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status public."RequirementStatus";
  v_hit    uuid;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF p_advisor IS NULL OR p_reason IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF p_reason = 'manual_reassignment' AND v_note IS NULL THEN
    RAISE EXCEPTION 'reassignment_note_required' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public._active_advisor(p_advisor) THEN
    RAISE EXCEPTION 'advisor_not_eligible' USING ERRCODE = 'P0001', DETAIL = format('profile %s', p_advisor);
  END IF;

  SELECT r.status INTO v_status FROM public.property_requirements r WHERE r.id = p_requirement;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_status IN ('fulfilled', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'requirement_closed' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.property_requirements
     SET current_advisor_id = p_advisor, updated_at = now()
   WHERE id = p_requirement
     AND current_advisor_id IS NOT DISTINCT FROM p_expected_current
  RETURNING id INTO v_hit;
  IF v_hit IS NULL THEN
    RAISE EXCEPTION 'assignment_conflict' USING ERRCODE = 'P0001',
      DETAIL = format('requirement %s: expected advisor %s', p_requirement, coalesce(p_expected_current::text, 'none'));
  END IF;

  IF p_expected_current IS NOT DISTINCT FROM p_advisor THEN
    RETURN;  -- already the owner: no history row, no notification
  END IF;

  INSERT INTO public.requirement_advisor_events (requirement_id, from_advisor_id, to_advisor_id, reason, note, actor_id)
  VALUES (p_requirement, p_expected_current, p_advisor, p_reason, v_note, p_actor);

  IF p_expected_current IS NOT NULL THEN
    UPDATE public.follow_ups
       SET assigned_to_id = p_advisor, updated_at = now()
     WHERE requirement_id = p_requirement
       AND status = 'scheduled'
       AND assigned_to_id = p_expected_current;
  END IF;

  IF p_advisor IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (p_advisor,
            CASE WHEN p_expected_current IS NULL THEN 'requirement_assigned' ELSE 'requirement_reassigned_to' END,
            jsonb_build_object('requirement_id', p_requirement, 'reason', p_reason),
            'New customer requirement',
            'A customer requirement has been assigned to you.',
            '/admin/requirements/' || p_requirement);
  END IF;
END
$$;

-- ===========================================================================
-- Offers and showings: the sanctioned status writers
-- ===========================================================================
-- Each sets gezalink.transition around ONE UPDATE and resets it right after
-- (stage-1.md §1.6 correction): the variable is transaction-scoped. If the
-- UPDATE raises, the transaction is aborted and the reset cannot (and need not) run.

CREATE FUNCTION public._transition_offer(
  p_id           uuid,
  p_to           public."OfferStatusV2",
  p_actor        uuid,
  p_close_reason public."OfferCloseReason" DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from public."OfferStatusV2";
BEGIN
  SELECT o.status_v2 INTO v_from FROM public.offers o WHERE o.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_from IS NOT DISTINCT FROM p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('offer %s: %s -> %s', p_id, coalesce(v_from::text, 'NULL'), p_to);
  END IF;
  -- The three ends that need a why (Phase 1.5 status table); no other target takes one.
  IF p_to IN ('rejected', 'withdrawn', 'expired') AND p_close_reason IS NULL THEN
    RAISE EXCEPTION 'close_reason_required' USING ERRCODE = 'P0001';
  END IF;
  IF p_to NOT IN ('rejected', 'withdrawn', 'expired') AND p_close_reason IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.transition', 'offer', true);
  UPDATE public.offers
     SET status_v2 = p_to, close_reason = p_close_reason, updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
END
$$;

CREATE FUNCTION public._transition_showing(
  p_id            uuid,
  p_to            public."ShowingStatusV2",
  p_actor         uuid,
  p_cancel_reason public."ShowingCancelReason" DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from     public."ShowingStatusV2";
  v_executor uuid;
  v_executed uuid;
BEGIN
  SELECT s.status_v2, s.assigned_rep_id, s.executed_by_id INTO v_from, v_executor, v_executed
    FROM public.showing_requests s WHERE s.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_from IS NOT DISTINCT FROM p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('showing %s: %s -> %s', p_id, coalesce(v_from::text, 'NULL'), p_to);
  END IF;
  IF p_to = 'cancelled' AND p_cancel_reason IS NULL THEN
    RAISE EXCEPTION 'cancel_reason_required' USING ERRCODE = 'P0001';
  END IF;
  IF p_to <> 'cancelled' AND p_cancel_reason IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  -- Deviation 6: who ran it is stamped by the transition that starts it.
  IF p_to = 'in_progress' AND v_executed IS NULL AND v_executor IS NULL
     AND coalesce(current_setting('gezalink.backfill', true), '') <> 'on' THEN
    RAISE EXCEPTION 'executor_required' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.transition', 'showing', true);
  UPDATE public.showing_requests
     SET status_v2      = p_to,
         cancel_reason  = p_cancel_reason,
         executed_by_id = CASE WHEN p_to = 'in_progress' THEN coalesce(executed_by_id, assigned_rep_id)
                               ELSE executed_by_id END,
         updated_at     = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  IF p_to IN ('cancelled', 'no_show') THEN
    DELETE FROM public.calendar_slots WHERE showing_request_id = p_id;
  END IF;
END
$$;

-- ===========================================================================
-- Requirement transition + terminal cascade (Phase 2.9's table)
-- ===========================================================================

CREATE FUNCTION public._requirement_terminal_cascade(
  p_requirement uuid,
  p_to          public."RequirementStatus",
  p_deal        uuid,
  p_actor       uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal_offer uuid;
  r            record;
  b            record;
  v_title      text;
  v_customer_profile uuid;
BEGIN
  IF p_deal IS NOT NULL THEN
    SELECT t.offer_id INTO v_deal_offer FROM public.listing_transactions t WHERE t.id = p_deal;
  END IF;

  -- Blocking conditions first, before anything moves.
  IF EXISTS (SELECT 1 FROM public.showing_requests s
              WHERE s.requirement_id = p_requirement AND s.status_v2 = 'in_progress') THEN
    RAISE EXCEPTION 'showing_in_progress' USING ERRCODE = 'P0001';
  END IF;
  IF p_to IN ('cancelled', 'expired') AND EXISTS (
       SELECT 1 FROM public.offers o
         JOIN public.agreements a ON a.offer_id = o.id
        WHERE o.requirement_id = p_requirement AND o.status_v2 = 'accepted'
          AND a.status IN ('tenant_signed', 'owner_signed', 'photo_uploaded', 'verified')) THEN
    RAISE EXCEPTION 'requirement_has_signed_agreement' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.profile_id INTO v_customer_profile
    FROM public.property_requirements pr JOIN public.customers c ON c.id = pr.customer_id
   WHERE pr.id = p_requirement;

  -- Open offers -> withdrawn(requirement_closed); the property side is told.
  FOR r IN
    SELECT o.id, o.listing_id, coalesce(l.local_broker_id, l.owner_id) AS responder
      FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
     WHERE o.requirement_id = p_requirement AND o.status_v2 IN ('draft', 'submitted', 'countered')
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'withdrawn', p_actor, 'requirement_closed');
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (r.responder, 'offer_withdrawn', jsonb_build_object('offer_id', r.id, 'listing_id', r.listing_id),
            'Offer withdrawn', 'A customer''s search closed, so their offer was withdrawn.', '/offers/' || r.id);
  END LOOP;

  -- Accepted offers other than the deal's -> fell_through, with the
  -- report_fall_through listing reopen (B3 guard: only the reserve holder reopens).
  FOR r IN
    SELECT o.id, o.listing_id, o.backup_queued_at, l.is_single_unit, l.status AS listing_status, l.title,
           coalesce(l.local_broker_id, l.owner_id) AS responder
      FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
     WHERE o.requirement_id = p_requirement AND o.status_v2 = 'accepted'
       AND o.id IS DISTINCT FROM v_deal_offer
     ORDER BY o.created_at
       FOR UPDATE OF l
  LOOP
    PERFORM public._transition_offer(r.id, 'fell_through', p_actor);

    IF r.is_single_unit AND r.backup_queued_at IS NULL THEN
      IF r.listing_status = 'reserved' THEN
        UPDATE public.listings
           SET status = 'active', reserved_at = NULL, reserved_deadline_at = NULL,
               reservation_extension_used = false, updated_at = now()
         WHERE id = r.listing_id AND status = 'reserved';
        FOR b IN
          SELECT o2.id, coalesce(c2.profile_id, o2.tenant_id) AS recipient
            FROM public.offers o2 LEFT JOIN public.customers c2 ON c2.id = o2.customer_id
           WHERE o2.listing_id = r.listing_id AND o2.backup_queued_at IS NOT NULL
        LOOP
          UPDATE public.offers SET backup_queued_at = NULL, updated_at = now() WHERE id = b.id;
          INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
          VALUES (b.recipient, 'reservation_lapsed', jsonb_build_object('offer_id', b.id, 'listing_id', r.listing_id),
                  'Listing available again',
                  'A reservation on a listing you offered on fell through — the listing is open again and your offer is active.',
                  '/offers/' || b.id);
        END LOOP;
      ELSIF r.listing_status = 'under_offer' AND NOT EXISTS (
              SELECT 1 FROM public.offers o3
               WHERE o3.listing_id = r.listing_id AND o3.id <> r.id AND o3.status_v2 = 'accepted') THEN
        UPDATE public.listings SET status = 'active', updated_at = now()
         WHERE id = r.listing_id AND status = 'under_offer';
      END IF;
    END IF;

    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (r.responder, 'offer_fell_through', jsonb_build_object('offer_id', r.id, 'listing_id', r.listing_id),
            'Arrangement fell through',
            'The customer''s search closed, so their accepted offer on "' || coalesce(r.title, 'a listing')
              || '" fell through — this is not a rejection of your terms.',
            '/offers/' || r.id);
  END LOOP;

  -- Showings not yet started -> cancelled(requirement_closed); slot released by
  -- _transition_showing; executor and customer told.
  FOR r IN
    SELECT s.id, s.assigned_rep_id, l.title
      FROM public.showing_requests s JOIN public.listings l ON l.id = s.listing_id
     WHERE s.requirement_id = p_requirement AND s.status_v2 IN ('requested', 'confirmed')
     ORDER BY s.created_at
  LOOP
    PERFORM public._transition_showing(r.id, 'cancelled', p_actor, 'requirement_closed');
    IF r.assigned_rep_id IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (r.assigned_rep_id, 'showing_cancelled_rep', jsonb_build_object('showing_id', r.id),
              'Showing cancelled',
              'The showing for "' || coalesce(r.title, 'the property') || '" was cancelled: the customer''s search closed.',
              NULL);
    END IF;
    IF v_customer_profile IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_customer_profile, 'showing_cancelled_tenant', jsonb_build_object('showing_id', r.id),
              'Showing cancelled',
              'Your showing for "' || coalesce(r.title, 'the property') || '" was cancelled.',
              '/appointments');
    END IF;
  END LOOP;

  UPDATE public.follow_ups
     SET status = 'cancelled', completed_at = now(), updated_at = now()
   WHERE requirement_id = p_requirement AND status = 'scheduled';

  -- Lister verification tasks stay open (about the listing); the customer is never changed.
END
$$;

CREATE FUNCTION public._transition_requirement(
  p_id     uuid,
  p_to     public."RequirementStatus",
  p_actor  uuid,
  p_reason public."RequirementCloseReason" DEFAULT NULL,
  p_note   text DEFAULT NULL,
  p_deal   uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req       record;
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_terminal  boolean := p_to IN ('fulfilled', 'cancelled', 'expired');
  v_deal      record;
BEGIN
  SELECT r.id, r.status, r.customer_id, r.current_advisor_id, r.purpose INTO v_req
    FROM public.property_requirements r WHERE r.id = p_id FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.status = p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('requirement %s: %s -> %s', p_id, v_req.status, p_to);
  END IF;

  -- Argument shape: a reason only for cancelled/expired, a deal only for fulfilled.
  IF p_reason IS NOT NULL AND p_to NOT IN ('cancelled', 'expired') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF p_deal IS NOT NULL AND p_to <> 'fulfilled' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  -- Preconditions.
  IF p_to = 'active' THEN
    IF v_req.current_advisor_id IS NULL THEN
      RAISE EXCEPTION 'advisor_required' USING ERRCODE = 'P0001';
    END IF;
    IF v_req.purpose IS NULL THEN
      RAISE EXCEPTION 'purpose_required' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.customers c
                    WHERE c.id = v_req.customer_id AND nullif(btrim(c.full_name), '') IS NOT NULL) THEN
      RAISE EXCEPTION 'customer_name_required' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_to = 'fulfilled' THEN
    IF p_deal IS NULL THEN
      RAISE EXCEPTION 'deal_required' USING ERRCODE = 'P0001';
    END IF;
    SELECT t.id, t.offer_id, o.requirement_id INTO v_deal
      FROM public.listing_transactions t LEFT JOIN public.offers o ON o.id = t.offer_id
     WHERE t.id = p_deal;
    IF v_deal.id IS NULL THEN
      RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002';
    END IF;
    -- A deal with an offer must be this requirement's. An offer-less deal is the
    -- pre-Phase-1 legacy shape (Phase 1.8 step 11 fulfills through the lead link).
    IF v_deal.offer_id IS NOT NULL AND v_deal.requirement_id IS DISTINCT FROM p_id THEN
      RAISE EXCEPTION 'deal_requirement_mismatch' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_to = 'cancelled' THEN
    IF p_reason IS NULL THEN
      RAISE EXCEPTION 'close_reason_required' USING ERRCODE = 'P0001';
    END IF;
    IF p_reason = 'other' AND v_note IS NULL THEN
      RAISE EXCEPTION 'close_note_required' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  PERFORM set_config('gezalink.transition', 'requirement', true);
  UPDATE public.property_requirements
     SET status            = p_to,
         closed_at         = CASE WHEN v_terminal THEN now() END,
         closed_by_id      = CASE WHEN v_terminal THEN p_actor END,
         close_reason      = CASE WHEN v_terminal THEN p_reason END,
         close_note        = CASE WHEN v_terminal THEN v_note END,
         fulfilled_deal_id = CASE WHEN p_to = 'fulfilled' THEN p_deal END,
         updated_at        = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  -- Deviation 7: the cascade, except while Phase 1.8 re-creates history.
  IF v_terminal AND coalesce(current_setting('gezalink.backfill', true), '') <> 'on' THEN
    PERFORM public._requirement_terminal_cascade(p_id, p_to, p_deal, p_actor);
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('requirement_status_changed', 'property_requirement', p_id, p_actor,
          jsonb_build_object('status', v_req.status),
          jsonb_strip_nulls(jsonb_build_object('status', p_to, 'close_reason', p_reason, 'fulfilled_deal_id', p_deal)),
          v_note);
END
$$;

-- ===========================================================================
-- Actor gates
-- ===========================================================================

-- Generic staff gate: auth.uid() holds one of p_roles and is not revoked.
-- Replaces _require_call_center_agent (deleted in Stage 5).
CREATE FUNCTION public._require_staff(p_roles text[])
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v     uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.id INTO v
    FROM public.profiles p
   WHERE p.id = v_uid
     AND p.role::text = ANY (p_roles)
     AND p.assignment_status <> 'revoked'
     AND p.deleted_at IS NULL;
  IF v IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  RETURN v;
END
$$;

-- ===========================================================================
-- Showing executors (D6) and the closer cascade
-- ===========================================================================

-- Exact port of packages/api/src/assignment.ts#resolveAssignmentChain:
--   1. the listing's Premium Broker (local_broker_profiles.tier = premium);
--   2. the earliest-created ACTIVE SubCity Admin of the listing's sub-city;
--   3. the earliest-created ACTIVE City Admin of the listing's city;
-- skipping non-active ones on the per-role row's assignment_status, with the
-- same fallback_reason strings. Zero rows = escalate. A parity test
-- (designated-closer.db.test.ts) holds the two together until Stage 2 deletes the TS copy.
CREATE FUNCTION public._assignment_chain(p_listing uuid)
RETURNS TABLE (profile_id uuid, kind text, fallback_reason text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_listing  record;
  v_skip     text;
  v_broker   record;
  v_id       uuid;
  v_any      boolean;
BEGIN
  SELECT l.id, l.sub_city_id, sc.city_id, l.local_broker_id INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = p_listing;
  IF v_listing.id IS NULL THEN
    RETURN;
  END IF;

  SELECT lb.id, lb.tier, lb.assignment_status INTO v_broker
    FROM public.local_broker_profiles lb WHERE lb.id = v_listing.local_broker_id;
  IF v_broker.id IS NOT NULL AND v_broker.tier = 'premium' THEN
    IF v_broker.assignment_status = 'active' THEN
      RETURN QUERY SELECT v_broker.id, 'premium_broker'::text, NULL::text;
      RETURN;
    END IF;
    v_skip := 'Premium Broker blocked by City Admin';
  END IF;

  SELECT sa.id INTO v_id
    FROM public.subcity_admin_profiles sa
   WHERE sa.assigned_sub_city_id = v_listing.sub_city_id AND sa.assignment_status = 'active'
   ORDER BY sa.created_at ASC
   LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, 'subcity_admin'::text, v_skip;
    RETURN;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.subcity_admin_profiles sa
                  WHERE sa.assigned_sub_city_id = v_listing.sub_city_id) INTO v_any;
  IF v_any THEN
    v_skip := 'SubCity Admin blocked by City Admin';
  END IF;

  SELECT ca.id INTO v_id
    FROM public.city_admin_profiles ca
   WHERE ca.assigned_city_id = v_listing.city_id AND ca.assignment_status = 'active'
   ORDER BY ca.created_at ASC
   LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, 'city_admin'::text, v_skip;
  END IF;
END
$$;

-- The single closer authority for the portal and partner-app (Stage 2 wraps
-- resolveDealCloser around it). NULL = escalate to Super Admin.
CREATE FUNCTION public._designated_closer(p_listing uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.profile_id FROM public._assignment_chain(p_listing) c LIMIT 1;
$$;

-- The D6 executor pool. Every row is active (profile mirror AND, for the
-- cascade's roles, the per-role row the cascade reads). is_default marks the
-- delegate the cascade would choose (with its fallback_reason), so the UI can
-- offer "I'll attend" vs "Delegate to <default>". One row per person, at the
-- lowest tier they qualify for.
CREATE FUNCTION public._executor_candidates(p_requirement uuid, p_listing uuid)
RETURNS TABLE (profile_id uuid, kind text, tier int, is_default boolean, fallback_reason text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH lst AS (
    SELECT l.id, l.sub_city_id, sc.city_id, l.local_broker_id
      FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
     WHERE l.id = p_listing
  ),
  req AS (
    SELECT r.current_advisor_id FROM public.property_requirements r WHERE r.id = p_requirement
  ),
  dflt AS (
    SELECT c.profile_id, c.fallback_reason FROM public._assignment_chain(p_listing) c
  ),
  pool AS (
    SELECT req.current_advisor_id AS profile_id, 'current_advisor'::text AS kind, 0 AS tier, NULL::timestamptz AS since
      FROM req WHERE public._active_advisor(req.current_advisor_id)
    UNION ALL
    SELECT lb.id, 'premium_broker', 1, lb.created_at
      FROM lst JOIN public.local_broker_profiles lb ON lb.id = lst.local_broker_id
     WHERE lb.tier = 'premium' AND lb.assignment_status = 'active' AND public._profile_active(lb.id)
    UNION ALL
    SELECT sa.id, 'subcity_admin', 2, sa.created_at
      FROM lst JOIN public.subcity_admin_profiles sa ON sa.assigned_sub_city_id = lst.sub_city_id
     WHERE sa.assignment_status = 'active' AND public._profile_active(sa.id)
    UNION ALL
    SELECT ca.id, 'city_admin', 3, ca.created_at
      FROM lst JOIN public.city_admin_profiles ca ON ca.assigned_city_id = lst.city_id
     WHERE ca.assignment_status = 'active' AND public._profile_active(ca.id)
    UNION ALL
    SELECT ap.id, 'cover_advisor', 4, ap.created_at
      FROM lst
      JOIN public.sub_cities asc_ ON asc_.city_id = lst.city_id
      JOIN public.advisor_profiles ap ON ap.assigned_sub_city_id = asc_.id
     WHERE public._active_advisor(ap.id)
  ),
  one_per_person AS (
    SELECT DISTINCT ON (pool.profile_id) pool.profile_id, pool.kind, pool.tier, pool.since
      FROM pool
     WHERE pool.profile_id IS NOT NULL
     ORDER BY pool.profile_id, pool.tier
  )
  SELECT o.profile_id, o.kind, o.tier,
         (d.profile_id IS NOT NULL) AS is_default,
         d.fallback_reason
    FROM one_per_person o
    LEFT JOIN dflt d ON d.profile_id = o.profile_id
   ORDER BY o.tier, o.since NULLS FIRST, o.profile_id;
$$;

-- Execution is an assignment, not a role: auth.uid() must BE the showing's
-- executor, active, in an executing role. super_admin included: not_executor.
-- Replaces _require_scheduler for showing execution.
CREATE FUNCTION public._require_showing_executor(p_showing uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL AND EXISTS (
       SELECT 1
         FROM public.showing_requests s
         JOIN public.profiles p ON p.id = s.assigned_rep_id
        WHERE s.id = p_showing
          AND s.assigned_rep_id = v_uid
          AND p.role IN ('advisor', 'local_broker', 'subcity_admin', 'city_admin')
          AND p.assignment_status = 'active'
          AND p.deleted_at IS NULL) THEN
    RETURN v_uid;
  END IF;
  RAISE EXCEPTION 'not_executor' USING ERRCODE = 'P0001';
END
$$;

-- Validated executor change before the showing starts; moves (or creates) the
-- calendar slot on the new executor's calendar. Never writes property_requirements.
CREATE FUNCTION public._assign_showing_executor(
  p_showing    uuid,
  p_executor   uuid,
  p_actor      uuid,
  p_slot_start timestamptz DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s      record;
  v_slot   record;
  v_start  timestamptz;
  v_end    timestamptz;
  v_role   public."UserRole";
  v_title  text;
BEGIN
  IF p_executor IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT s.id, s.status, s.status_v2, s.assigned_rep_id, s.requirement_id, s.listing_id, s.scheduled_at
    INTO v_s
    FROM public.showing_requests s WHERE s.id = p_showing FOR UPDATE;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Same "started" test as trg_showing_executor_rules, on both status columns.
  IF coalesce(v_s.status_v2::text, 'requested') NOT IN ('requested', 'confirmed')
     OR v_s.status::text IN ('in_progress', 'completed', 'cancelled', 'bypassed') THEN
    RAISE EXCEPTION 'executor_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', p_showing);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public._executor_candidates(v_s.requirement_id, v_s.listing_id) c
                  WHERE c.profile_id = p_executor) THEN
    RAISE EXCEPTION 'executor_not_eligible' USING ERRCODE = 'P0001', DETAIL = format('profile %s', p_executor);
  END IF;

  -- The slot: moved to the new executor's calendar (and time, if given).
  SELECT cs.id, cs.start_at, cs.end_at INTO v_slot
    FROM public.calendar_slots cs WHERE cs.showing_request_id = p_showing FOR UPDATE;
  v_start := coalesce(p_slot_start, v_slot.start_at, v_s.scheduled_at);
  IF v_start IS NOT NULL THEN
    v_end := v_start + coalesce(v_slot.end_at - v_slot.start_at, interval '3 hours');
    BEGIN
      IF v_slot.id IS NOT NULL THEN
        UPDATE public.calendar_slots
           SET owner_id = p_executor, start_at = v_start, end_at = v_end, updated_at = now()
         WHERE id = v_slot.id;
      ELSE
        INSERT INTO public.calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
        VALUES (p_executor, 'showing_scheduled', v_start, v_end, p_showing);
      END IF;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'slot_taken' USING ERRCODE = 'P0003';
    END;
  END IF;

  IF v_s.assigned_rep_id IS NOT DISTINCT FROM p_executor
     AND v_start IS NOT DISTINCT FROM v_s.scheduled_at THEN
    RETURN;
  END IF;

  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = p_executor;

  -- gezalink.actor feeds trg_showing_executor_audit; reset after the UPDATE.
  PERFORM set_config('gezalink.actor', coalesce(p_actor::text, ''), true);
  UPDATE public.showing_requests
     SET assigned_rep_id           = p_executor,
         -- Deviation 11: keep the legacy executor FKs in step, or a replaced
         -- broker could still start the showing through old start_broker_showing.
         assigned_broker_id        = CASE WHEN v_role = 'local_broker' THEN p_executor END,
         assigned_subcity_admin_id = CASE WHEN v_role = 'subcity_admin' THEN p_executor END,
         scheduled_at              = coalesce(v_start, scheduled_at),
         updated_at                = now()
   WHERE id = p_showing;
  PERFORM set_config('gezalink.actor', '', true);

  IF v_s.assigned_rep_id IS DISTINCT FROM p_executor THEN
    SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_s.listing_id;
    IF p_executor IS DISTINCT FROM p_actor THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (p_executor, 'showing_executor_assigned', jsonb_build_object('showing_id', p_showing),
              'Showing assigned to you',
              'You are now the representative for the showing of "' || coalesce(v_title, 'a property') || '".',
              NULL);
    END IF;
    IF v_s.assigned_rep_id IS NOT NULL AND v_s.assigned_rep_id IS DISTINCT FROM p_actor THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_s.assigned_rep_id, 'showing_executor_removed', jsonb_build_object('showing_id', p_showing),
              'Showing reassigned',
              'The showing of "' || coalesce(v_title, 'a property') || '" was reassigned to someone else.',
              NULL);
    END IF;
  END IF;
END
$$;

-- ===========================================================================
-- Agreement authority (D10)
-- ===========================================================================

-- Rule 1: who may capture an agreement on offer p_offer. The offer must be
-- accepted and not backup-queued. Never super_admin / intake.
CREATE FUNCTION public._agreement_capturers(p_offer uuid)
RETURNS TABLE (profile_id uuid, basis text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_o record;
BEGIN
  SELECT o.id, o.status_v2, o.backup_queued_at, o.requirement_id, o.listing_id INTO v_o
    FROM public.offers o WHERE o.id = p_offer;
  IF v_o.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_o.status_v2 IS DISTINCT FROM 'accepted' OR v_o.backup_queued_at IS NOT NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT DISTINCT x.profile_id, x.basis
    FROM (
      SELECT r.current_advisor_id AS profile_id, 'advisor'::text AS basis
        FROM public.property_requirements r WHERE r.id = v_o.requirement_id
      UNION ALL
      SELECT s.executed_by_id, 'showing_executor'
        FROM public.showing_requests s
       WHERE s.requirement_id = v_o.requirement_id AND s.listing_id = v_o.listing_id
         AND s.status_v2 = 'completed' AND s.executed_by_id IS NOT NULL
      UNION ALL
      SELECT public._designated_closer(v_o.listing_id), 'closer'
    ) x
    JOIN public.profiles p ON p.id = x.profile_id
   WHERE p.assignment_status = 'active'
     AND p.deleted_at IS NULL
     AND p.role NOT IN ('super_admin', 'intake_agent', 'call_center_agent')
   ORDER BY x.basis, x.profile_id;
END
$$;

-- Rule 3, per step. 'create' is checked right after save_agreement_draft has
-- inserted the draft (deviation 9).
CREATE FUNCTION public._require_agreement_capturer(p_agreement uuid, p_step text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_a   record;
  v_ok  boolean;
BEGIN
  IF p_step NOT IN ('create', 'edit', 'tenant_signed', 'owner_signed', 'photo') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT a.id, a.offer_id, a.filled_by_id, a.listing_id INTO v_a
    FROM public.agreements a WHERE a.id = p_agreement;
  IF v_a.id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_uid IS NULL OR NOT public._profile_active(v_uid) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  IF v_a.offer_id IS NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;

  IF p_step = 'create' THEN
    -- raises offer_not_accepted itself
    v_ok := EXISTS (SELECT 1 FROM public._agreement_capturers(v_a.offer_id) c WHERE c.profile_id = v_uid);
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.offers o
                    WHERE o.id = v_a.offer_id AND o.status_v2 = 'accepted' AND o.backup_queued_at IS NULL) THEN
      RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
    END IF;
    IF p_step IN ('edit', 'tenant_signed') THEN
      v_ok := v_uid = v_a.filled_by_id;
    ELSE
      v_ok := v_uid = v_a.filled_by_id OR v_uid = public._designated_closer(v_a.listing_id);
    END IF;
  END IF;

  IF NOT coalesce(v_ok, false) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_uid;
END
$$;

-- Rule 3 (photo step): the paper form's serial is bound to the agreement it was
-- used for. The code must be allocated to the agreement's filled_by_id (the
-- custodian whose form was used). Returns the code id.
CREATE FUNCTION public._bind_agreement_code(p_agreement uuid, p_serial text, p_actor uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a    record;
  v_code record;
  v_role public."UserRole";
BEGIN
  IF p_actor IS NULL OR nullif(btrim(coalesce(p_serial, '')), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT a.id, a.status, a.offer_id, a.filled_by_id INTO v_a
    FROM public.agreements a WHERE a.id = p_agreement FOR UPDATE;
  IF v_a.id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_a.offer_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.offers o
        WHERE o.id = v_a.offer_id AND o.status_v2 = 'accepted' AND o.backup_queued_at IS NULL) THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;
  IF v_a.status <> 'photo_uploaded' THEN
    RAISE EXCEPTION 'agreement_not_ready' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.id, c.status, c.allocated_to_id, c.agreement_id INTO v_code
    FROM public.agreement_codes c WHERE c.serial_number = btrim(p_serial) FOR UPDATE;
  IF v_code.id IS NULL THEN
    RAISE EXCEPTION 'unknown_code' USING ERRCODE = 'P0006';
  END IF;
  IF v_code.status = 'voided' THEN
    RAISE EXCEPTION 'code_voided' USING ERRCODE = 'P0007';
  END IF;
  IF v_code.status = 'bound_to_agreement' AND v_code.agreement_id = p_agreement THEN
    RETURN v_code.id;  -- idempotent re-bind of the same form
  END IF;
  IF v_code.status IN ('consumed_on_deal', 'bound_to_agreement') THEN
    RAISE EXCEPTION 'code_already_consumed' USING ERRCODE = 'P0008';
  END IF;
  IF v_code.allocated_to_id IS NULL OR v_code.allocated_to_id IS DISTINCT FROM v_a.filled_by_id THEN
    RAISE EXCEPTION 'wrong_owner' USING ERRCODE = 'P0009';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agreement_codes c WHERE c.agreement_id = p_agreement) THEN
    RAISE EXCEPTION 'agreement_already_bound' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.agreement_codes
     SET status = 'bound_to_agreement', agreement_id = p_agreement, bound_at = now(), bound_by_id = p_actor
   WHERE id = v_code.id;

  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = p_actor;
  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (p_agreement, p_actor, v_role, 'code_bound', now());

  RETURN v_code.id;
END
$$;

-- ===========================================================================
-- RBAC: owned like every other function on the self-hosted target; EXECUTE for
-- service_role only (stage-2.md rule 2). The Stage 2 RPCs that call these are
-- SECURITY DEFINER themselves, so callers never need EXECUTE on them.
-- ===========================================================================

DO $$
DECLARE
  f         regprocedure;
  r         text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname = ANY (ARRAY[
         '_normalize_phone', '_profile_active', '_active_advisor', '_customer_survivor',
         '_profile_verified_contacts', '_link_customer_profile', '_find_or_create_customer',
         '_actor_customer', '_transition_customer', '_find_or_create_requirement',
         'resolve_requirement_advisor', '_assign_requirement_advisor', '_transition_offer',
         '_transition_showing', '_requirement_terminal_cascade', '_transition_requirement',
         '_require_staff', '_assignment_chain', '_designated_closer', '_executor_candidates',
         '_require_showing_executor', '_assign_showing_executor', '_agreement_capturers',
         '_require_agreement_capturer', '_bind_agreement_code'])
  LOOP
    IF has_owner THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;

  IF (SELECT count(*) FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('_normalize_phone', '_find_or_create_customer', '_link_customer_profile',
                           '_find_or_create_requirement', '_transition_requirement', '_transition_offer',
                           '_transition_showing', '_assign_requirement_advisor', 'resolve_requirement_advisor',
                           '_require_staff', '_executor_candidates', '_require_showing_executor',
                           '_designated_closer', '_agreement_capturers', '_require_agreement_capturer',
                           '_bind_agreement_code', '_assign_showing_executor', '_actor_customer')) <> 18 THEN
    RAISE EXCEPTION 'phase 1.7: expected the 18 core functions of stage-1.md';
  END IF;
END
$$;
