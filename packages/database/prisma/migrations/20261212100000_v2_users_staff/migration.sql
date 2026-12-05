-- v2 S6.2: the users console and the staff console (docs/nov_30/implementation_plan/stage-6-admin-and-experience.md §S6.2).
--
-- Nothing here adds a table or a column. `authenticated` has no grant on `profiles`, `orders`, `subscriptions` or the report tables, so a
-- staff screen reaches them through SECURITY DEFINER functions that each start with `_require_staff` for the roles that may see the data:
--
--   1. `_users_search`        the list: search, role, account type, status, badge, plan, one page and the total. Any staff role.
--   2. `_user_detail`         one jsonb document for a person, shaped by the caller's role (a section the role does not hold is null).
--   3. `_set_profile_status`  THE door for suspend, reinstate and remove-access. It writes the status, the audit row and, for a suspension or
--                             a reinstatement, queues the person's notice in the same transaction (so they are told if and only if it
--                             committed). The portal propagates the status (deny-list, session stamps) after the commit.
--   4. `_staff_list`          the staff accounts with their last sign-in. Admin only.
--   5. `_staff_assign`        THE door for granting, changing or revoking a staff role (and for creating the profile of an invited person).
--                             Admin only. Refuses oneself, the last Admin, and a promotion of a person who still owns listings.
--   6. `_staff_invite_check`  is the email or phone already on a profile? Admin only; the invite asks before it creates anything.
--
-- The two doors are the only writers of `profiles.status` and `profiles.role` after this phase (the TypeScript that wrote them with the
-- service role is gone). Staff cannot list, chat or buy, and cannot act on themselves (separation of duties, spec roles §3).

-- 1. the list -------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._users_search(
  p_q text DEFAULT NULL,
  p_role text DEFAULT NULL,
  p_account_type text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_badge text DEFAULT NULL,
  p_plan text DEFAULT NULL,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0)
 RETURNS TABLE(
   id uuid, full_name text, email text, phone_number text, role text, account_type text, status text, created_at timestamptz,
   trust_badges text[], plan_code text, plan_status text, listings_total integer, reports_open integer, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_like text;
  v_uuid uuid;
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator', 'finance']);
  IF p_role IS NOT NULL AND p_role NOT IN ('admin', 'moderator', 'finance', 'user', 'staff') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'role'; END IF;
  IF p_account_type IS NOT NULL AND p_account_type NOT IN ('individual', 'agency', 'none') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'account_type'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('active', 'suspended', 'deleted') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status'; END IF;
  IF p_badge IS NOT NULL AND p_badge NOT IN ('phone_verified', 'verified_owner', 'verified_agency', 'none') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'badge'; END IF;
  IF v_q IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    IF v_q ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v_uuid := v_q::uuid; END IF;
  END IF;

  RETURN QUERY
  WITH hit AS (
    SELECT p.id AS pid, count(*) OVER () AS total
      FROM public.profiles p
     WHERE (p_role IS NULL OR (p_role = 'staff' AND p.role <> 'user') OR p.role::text = p_role)
       AND (p_account_type IS NULL OR (p_account_type = 'none' AND p.account_type IS NULL) OR p.account_type::text = p_account_type)
       AND (p_status IS NULL OR p.status::text = p_status)
       AND (v_q IS NULL OR p.id = v_uuid
            OR p.full_name ILIKE v_like OR p.email ILIKE v_like OR p.phone_number ILIKE v_like)
       AND (p_badge IS NULL
            OR (p_badge = 'none' AND cardinality(public._profile_trust_badges(p.id)) = 0)
            OR p_badge = ANY (public._profile_trust_badges(p.id)))
       AND (p_plan IS NULL
            OR (p_plan = 'none' AND NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id = p.id AND s.status IN ('active', 'past_due')))
            OR EXISTS (SELECT 1 FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id
                        WHERE s.user_id = p.id AND s.status IN ('active', 'past_due') AND pl.code = p_plan))
     ORDER BY p.created_at DESC, p.id
     LIMIT v_limit OFFSET v_offset)
  SELECT p.id, p.full_name, p.email, p.phone_number, p.role::text, p.account_type::text, p.status::text, p.created_at,
         public._profile_trust_badges(p.id),
         sub.code, sub.status,
         (SELECT count(*)::integer FROM public.listings l WHERE l.owner_id = p.id AND l.deleted_at IS NULL),
         ((SELECT count(*) FROM public.listing_reports r JOIN public.listings l ON l.id = r.listing_id
            WHERE l.owner_id = p.id AND r.status = 'pending')
          + (SELECT count(*) FROM public.message_reports mr JOIN public.messages m ON m.id = mr.message_id
              WHERE m.sender_id = p.id AND mr.status = 'open'))::integer,
         h.total
    FROM hit h
    JOIN public.profiles p ON p.id = h.pid
    LEFT JOIN LATERAL (
      SELECT pl.code, s.status::text AS status FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id
       WHERE s.user_id = p.id AND s.status IN ('active', 'past_due') ORDER BY s.created_at DESC LIMIT 1) sub ON true
   ORDER BY p.created_at DESC, p.id;
END
$function$;

-- 2. one person -----------------------------------------------------------------------------------------------------------------------
-- Sections by role, the same split as the keys: verifications and reports are the moderation work (Admin, Moderator), orders and
-- subscriptions are the money (Admin, Finance), the listings and the profile are for any staff role, and the audit trail follows
-- `audit.read` (Admin reads all of it; the other two read the rows they wrote themselves). A section the role does not hold is null.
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

-- 3. suspend, reinstate, remove access ----------------------------------------------------------------------------------------------
-- Who: Admin on anyone, Moderator on a plain `user` only, nobody on themselves. Suspended -> active and active -> suspended are the
-- reversible pair; `deleted` is terminal and Admin only. A suspension and a removal need a written reason. The notice (`account.suspended`,
-- `account.reinstated`) is queued in this transaction; a removal sends none (the person has no access to read it).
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

  UPDATE public.profiles SET status = p_status::public."ProfileStatus", updated_at = now() WHERE id = p_profile;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (CASE p_status WHEN 'active' THEN 'user_reinstated' WHEN 'suspended' THEN 'user_suspended' ELSE 'user_access_removed' END,
          'profile', p_profile, v_uid,
          jsonb_build_object('status', v_t.status),
          jsonb_build_object('status', p_status, 'reason', v_reason),
          CASE p_status WHEN 'active' THEN 'Account reinstated'
                        WHEN 'suspended' THEN 'Account suspended: ' || v_reason
                        ELSE 'Access removed: ' || v_reason END);

  IF p_status = 'suspended' THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'account.suspended', 'recipient_id', p_profile, 'entity_id', p_profile,
                                                    'vars', jsonb_build_object('reason', v_reason)));
  ELSIF p_status = 'active' THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object('key', 'account.reinstated', 'recipient_id', p_profile, 'entity_id', p_profile,
                                                    'vars', '{}'::jsonb));
  END IF;

  RETURN jsonb_build_object('id', p_profile, 'status', p_status, 'previous', v_t.status, 'role', v_t.role);
END
$function$;

-- 4. the staff list -------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._staff_list()
 RETURNS TABLE(id uuid, full_name text, email text, phone_number text, role text, status text, created_at timestamptz,
               last_sign_in_at timestamptz, invited boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT p.id, p.full_name, p.email, p.phone_number, p.role::text, p.status::text, p.created_at, b."lastSignInAt",
         (b."lastSignInAt" IS NULL)
    FROM public.profiles p
    LEFT JOIN public.ba_user b ON b.id = p.id
   WHERE p.role <> 'user'
   ORDER BY (p.role = 'admin') DESC, p.created_at;
END
$function$;

-- 5. grant, change or revoke a staff role -------------------------------------------------------------------------------------------
-- `p_role` is one of the three staff roles, or `user` to revoke. When the profile does not exist yet (an invited person: the auth user was
-- just created and has no profile) the door creates it with the name, the optional phone and the email. A staff account cannot list
-- (`profiles_account_type_users_only`), so a promotion clears the lister presentation and is refused while the person still owns a
-- listing that is not closed. The last active Admin cannot be demoted or revoked.
CREATE OR REPLACE FUNCTION public._staff_assign(
  p_profile uuid, p_role text, p_full_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_email text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  v_caller_status public."ProfileStatus";
  v_t public.profiles%ROWTYPE;
  v_old text;
  v_name text := nullif(btrim(coalesce(p_full_name, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_created boolean := false;
  v_constraint text;
BEGIN
  SELECT status INTO v_caller_status FROM public.profiles WHERE id = v_uid;
  IF v_caller_status <> 'active' THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF p_role IS NULL OR p_role NOT IN ('admin', 'moderator', 'finance', 'user') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'role'; END IF;
  IF p_profile = v_uid THEN RAISE EXCEPTION 'cannot_change_own_access'; END IF;

  SELECT * INTO v_t FROM public.profiles WHERE id = p_profile FOR UPDATE;
  IF NOT FOUND THEN
    IF p_role = 'user' THEN RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'P0002'; END IF;
    IF v_name IS NULL OR v_email IS NULL THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'name_and_email'; END IF;
    BEGIN
      INSERT INTO public.profiles (id, full_name, phone_number, email, role, status)
      VALUES (p_profile, v_name, v_phone, v_email, p_role::public."UserRole", 'active');
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      RAISE EXCEPTION '%', CASE WHEN v_constraint = 'uq_profiles_phone_number' THEN 'phone_in_use' ELSE 'email_in_use' END;
    END;
    v_created := true;
    v_old := NULL;
  ELSE
    v_old := v_t.role::text;
    IF v_old = p_role THEN RAISE EXCEPTION 'no_change'; END IF;
    IF p_role <> 'user' AND (v_t.status <> 'active' OR v_t.deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'invalid_status'; END IF;
    IF p_role <> 'user' AND v_old = 'user' AND EXISTS (
         SELECT 1 FROM public.listings l WHERE l.owner_id = p_profile AND l.deleted_at IS NULL
            AND l.status NOT IN ('rejected', 'removed', 'archived', 'expired', 'rented', 'sold')) THEN
      RAISE EXCEPTION 'staff_owns_listings';
    END IF;
    IF v_old = 'admin' AND p_role <> 'admin' AND NOT EXISTS (
         SELECT 1 FROM public.profiles a WHERE a.role = 'admin' AND a.status = 'active' AND a.deleted_at IS NULL AND a.id <> p_profile) THEN
      RAISE EXCEPTION 'last_admin';
    END IF;
    UPDATE public.profiles
       SET role = p_role::public."UserRole",
           account_type = CASE WHEN p_role <> 'user' THEN NULL ELSE account_type END,
           updated_at = now()
     WHERE id = p_profile;
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (CASE WHEN p_role = 'user' THEN 'staff_role_revoked' ELSE 'staff_role_granted' END,
          'profile', p_profile, v_uid,
          CASE WHEN v_old IS NULL THEN NULL ELSE jsonb_build_object('role', v_old) END,
          jsonb_build_object('role', p_role),
          CASE WHEN v_created THEN 'Staff invited with role ' || p_role
               ELSE 'Role changed from ' || v_old || ' to ' || p_role END);

  RETURN jsonb_build_object('id', p_profile, 'role', p_role, 'previous_role', v_old, 'created', v_created);
END
$function$;

-- 6. before an invite creates anything -------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._staff_invite_check(p_email text, p_phone text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN jsonb_build_object(
    'email_in_use', v_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.email) = v_email),
    'phone_in_use', v_phone IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.phone_number = v_phone));
END
$function$;

-- 7. the notices (account.suspended, account.reinstated) ---------------------------------------------------------------------------------
-- BEGIN GENERATED SEED
INSERT INTO public.notification_templates (key, channel, locale, category, title, body, deep_link_pattern, web_link_pattern, variables) VALUES
  ('account.suspended', 'in_app', 'en', 'security', 'Your account was suspended', 'Your account was suspended by a moderator. Reason: {{reason_text}}. You can still sign in and read your data, but you cannot post, message or pay until it is reinstated. Contact support if you think this is a mistake.', '/account', '/account/profile', ARRAY['reason', 'reason_text']::text[]),
  ('account.suspended', 'in_app', 'am', 'security', 'መለያዎ ታግዷል', 'መለያዎ በገምጋሚ ታግዷል። ምክንያት፦ {{reason_text}}። አሁንም መግባትና መረጃዎን ማየት ይችላሉ፣ ነገር ግን እስኪመለስ ድረስ ማውጣት፣ መልእክት መላክ ወይም መክፈል አይችሉም። ስህተት ነው ብለው ካሰቡ ድጋፍን ያነጋግሩ።', '/account', '/account/profile', ARRAY['reason', 'reason_text']::text[]),
  ('account.suspended', 'email', 'en', 'security', 'Your account was suspended', 'Your account was suspended by a moderator. Reason: {{reason_text}}. You can still sign in and read your data, but you cannot post, message or pay until it is reinstated. Contact support if you think this is a mistake.', '/account', '/account/profile', ARRAY['reason', 'reason_text']::text[]),
  ('account.suspended', 'email', 'am', 'security', 'መለያዎ ታግዷል', 'መለያዎ በገምጋሚ ታግዷል። ምክንያት፦ {{reason_text}}። አሁንም መግባትና መረጃዎን ማየት ይችላሉ፣ ነገር ግን እስኪመለስ ድረስ ማውጣት፣ መልእክት መላክ ወይም መክፈል አይችሉም። ስህተት ነው ብለው ካሰቡ ድጋፍን ያነጋግሩ።', '/account', '/account/profile', ARRAY['reason', 'reason_text']::text[]),
  ('account.reinstated', 'in_app', 'en', 'security', 'Your account is active again', 'Your account was reinstated. You can post, message and pay again. Open your account to continue.', '/account', '/account/profile', ARRAY[]::text[]),
  ('account.reinstated', 'in_app', 'am', 'security', 'መለያዎ እንደገና ንቁ ነው', 'መለያዎ ተመልሷል። እንደገና ማውጣት፣ መልእክት መላክና መክፈል ይችላሉ። ለመቀጠል መለያዎን ይክፈቱ።', '/account', '/account/profile', ARRAY[]::text[]),
  ('account.reinstated', 'email', 'en', 'security', 'Your account is active again', 'Your account was reinstated. You can post, message and pay again. Open your account to continue.', '/account', '/account/profile', ARRAY[]::text[]),
  ('account.reinstated', 'email', 'am', 'security', 'መለያዎ እንደገና ንቁ ነው', 'መለያዎ ተመልሷል። እንደገና ማውጣት፣ መልእክት መላክና መክፈል ይችላሉ። ለመቀጠል መለያዎን ይክፈቱ።', '/account', '/account/profile', ARRAY[]::text[]);
-- END GENERATED SEED

-- 8. grants ------------------------------------------------------------------------------------------------------------------------------
DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_users_search(text, text, text, text, text, text, integer, integer)', '_user_detail(uuid)',
    '_set_profile_status(uuid, text, text)', '_staff_list()', '_staff_assign(uuid, text, text, text, text)',
    '_staff_invite_check(text, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END
$grants$;
