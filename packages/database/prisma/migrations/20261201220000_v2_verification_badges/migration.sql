-- v2 S3.4: verification and badges (spec listing-lifecycle §3, roles-and-permissions §5, decision D17), the database half.
--
-- Trust badges are a PROJECTION of approved `verifications` rows and nothing else (D17 rule 1): there is no `is_verified` column
-- anywhere, and revoking a row removes the badge in the same transaction because the badge is computed when it is read.
-- `_profile_trust_badges` is the one place that predicate is written in SQL; `mobile_listings.trust_badges` and the new
-- `profile_badges` view both call it, and so does the auto-publish eligibility rule in TypeScript (through `modules/identity`).
--
-- What this migration gives each actor, and why:
--
--   the lister       INSERT of a `submitted` row for themselves (column grants + a row-security check on the evidence keys: every
--                    key must sit under `verifications/<their id>/`, so a lister cannot attach somebody else's upload). Their own
--                    rows are readable already (S3.1). They cannot write a status, a reviewer or a reason.
--   the moderator    `_move_verification`, the door for approve, reject and revoke. It writes the reviewer columns, the audit row
--                    and the lister's notice in one transaction; the guard trigger still checks every edge. Reads that need the
--                    profile (`verification_queue`, `verification_tab_counts`, `verification_subject`) are staff-only functions,
--                    because `authenticated` has no grant on `profiles`.
--   the system       service_role only: `_record_phone_verification` (the OTP hook), `_expire_verifications` and
--                    `_remind_verification_expiry` (the verification-expiry cron), `_refresh_profile_activity_stats` (badge-refresh).
--
-- Authorization stays in TypeScript (`assertCan` against PERMISSION_MATRIX). The SQL repeats only what is cheap to repeat: the
-- caller is staff, the subject is not the caller, and the edge is legal.

-- 1. verifications: the evidence a moderator reads, and the clocks ---------------------------------------------------------------
-- `name_on_document` is the name as printed on the document (a person for an identity check, the registered business name for a
-- licence): the moderator compares it with the profile or the agency. `reminded_*` make each reminder fire once, and
-- `evidence_purged_at` records that the private-bucket objects were deleted (spec §3: 90 days after a rejection or a revocation).
ALTER TABLE public.verifications
  ADD COLUMN name_on_document   text,
  ADD COLUMN tin                text,
  ADD COLUMN revoked_by         uuid,
  ADD COLUMN revoked_at         timestamptz,
  ADD COLUMN reminded_30d_at    timestamptz,
  ADD COLUMN reminded_7d_at     timestamptz,
  ADD COLUMN evidence_purged_at timestamptz,
  ADD CONSTRAINT verifications_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL,
  -- decision Q5: national ID, Fayda, passport, driving licence; a trade licence for an agency; `otp` is the phone row.
  ADD CONSTRAINT ck_verifications_document_type CHECK (
    document_type IS NULL OR document_type IN ('national_id', 'fayda', 'passport', 'driving_licence', 'trade_license', 'otp')),
  -- spec §3: the licence renewal date is required, because the badge ends with it.
  ADD CONSTRAINT ck_verifications_licence_expiry CHECK (kind <> 'business_license' OR status <> 'submitted' OR expires_on IS NOT NULL);

-- 2. Submitting ------------------------------------------------------------------------------------------------------------------
-- (`created_at` and `updated_at` are in the list because Prisma sends them itself, as the S3.1 grants do.)
GRANT INSERT (id, profile_id, kind, status, document_type, document_no, name_on_document, tin, evidence_keys, expires_on,
              created_at, updated_at)
  ON public.verifications TO authenticated;

CREATE POLICY verifications_insert ON public.verifications FOR INSERT TO authenticated
  WITH CHECK (
    profile_id = auth.uid()
    AND status = 'submitted'
    AND kind IN ('identity', 'business_license')
    AND document_type IS NOT NULL
    AND cardinality(evidence_keys) BETWEEN 1 AND 3
    AND NOT EXISTS (
      SELECT 1 FROM unnest(evidence_keys) k
       WHERE k NOT LIKE 'verifications/' || auth.uid()::text || '/%' OR k LIKE '%..%')
    AND EXISTS (SELECT 1 FROM public.current_actor() a WHERE a.role = 'user' AND a.status = 'active' AND a.deleted_at IS NULL));

-- Every writer is audited, not only the ones that remember to (the S3.1 price-history trigger works the same way).
CREATE OR REPLACE FUNCTION public.fn_audit_verification_submitted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status = 'submitted' THEN
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    VALUES ('verification_submitted', 'verification', NEW.id, NEW.profile_id,
            jsonb_build_object('kind', NEW.kind, 'status', 'submitted', 'profile_id', NEW.profile_id));
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER trg_verifications_audit_submitted
  AFTER INSERT ON public.verifications
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_verification_submitted();

-- What the submit service needs to know about the caller and cannot read (no grant on `profiles`): the account type decides which
-- kind they may submit (identity: individual, licence: agency), and the names are what the document is compared with.
CREATE OR REPLACE FUNCTION public.my_account_facts()
 RETURNS TABLE(account_type text, full_name text, agency_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.account_type::text, p.full_name, (SELECT ag.business_name FROM public.agency_profiles ag WHERE ag.profile_id = p.id)
    FROM public.profiles p WHERE p.id = auth.uid()
$function$;

-- 3. The review door ------------------------------------------------------------------------------------------------------------
-- approve | reject (from submitted) and revoke (from approved). One transaction: the guarded status move, the reviewer columns,
-- the audit row and the lister's notice. A moderator cannot decide on their own row (separation of duties, spec §3).
-- Reason codes are validated in TypeScript against the lists in `modules/identity/rules.ts`; here only that one is given.
CREATE OR REPLACE FUNCTION public._move_verification(
  p_id uuid, p_to "VerificationStatus", p_reason_code text DEFAULT NULL, p_note text DEFAULT NULL, p_expires_on date DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid;
  v_row     public.verifications%ROWTYPE;
  v_from    public."VerificationStatus";
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_expires date;
BEGIN
  v_uid := public._require_staff(ARRAY['admin', 'moderator']);
  SELECT * INTO v_row FROM public.verifications v WHERE v.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'verification_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.profile_id = v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  v_from := CASE p_to WHEN 'approved' THEN 'submitted' WHEN 'rejected' THEN 'submitted' WHEN 'revoked' THEN 'approved' END;
  -- phone rows move only through `_record_phone_verification`; a moderator reviews documents.
  IF v_from IS NULL OR v_row.status IS DISTINCT FROM v_from OR v_row.kind = 'phone' THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;
  IF p_to IN ('rejected', 'revoked') THEN
    IF p_reason_code IS NULL OR btrim(p_reason_code) = '' THEN
      RAISE EXCEPTION 'reason_required';
    END IF;
    IF p_reason_code = 'other' AND v_note IS NULL THEN
      RAISE EXCEPTION 'note_required';
    END IF;
  END IF;
  IF p_to = 'approved' THEN
    v_expires := coalesce(p_expires_on, v_row.expires_on);
    IF v_row.kind = 'business_license' AND v_expires IS NULL THEN
      RAISE EXCEPTION 'expiry_required';
    END IF;
    IF v_expires IS NOT NULL AND v_expires < current_date THEN
      RAISE EXCEPTION 'invalid_expiry';
    END IF;
  END IF;

  PERFORM set_config('gezalink.transition', 'verification', true);
  UPDATE public.verifications SET
    status      = p_to,
    reviewed_by = CASE WHEN p_to IN ('approved', 'rejected') THEN v_uid ELSE reviewed_by END,
    reviewed_at = CASE WHEN p_to IN ('approved', 'rejected') THEN now() ELSE reviewed_at END,
    revoked_by  = CASE WHEN p_to = 'revoked' THEN v_uid ELSE revoked_by END,
    revoked_at  = CASE WHEN p_to = 'revoked' THEN now() ELSE revoked_at END,
    reason_code = CASE WHEN p_to = 'approved' THEN NULL ELSE p_reason_code END,
    note        = v_note,
    expires_on  = CASE WHEN p_to = 'approved' THEN v_expires ELSE expires_on END,
    updated_at  = now()
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('verification_' || p_to::text, 'verification', p_id, v_uid,
          jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'kind', v_row.kind, 'profile_id', v_row.profile_id, 'reason_code', p_reason_code),
          v_note);

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('notification.send', jsonb_build_object(
    'key', 'verification.' || p_to::text, 'recipient_id', v_row.profile_id, 'entity_id', p_id,
    'vars', jsonb_build_object('kind', v_row.kind, 'reason_code', p_reason_code, 'note', v_note)));
  RETURN true;
END
$function$;

-- 4. The phone row --------------------------------------------------------------------------------------------------------------
-- Recorded by the Better Auth phone plugin's `callbackOnVerification`, so only a successful OTP can make one (spec §3: reviewer
-- "system", no expiry). "A new number means re-verify": the old approved row is revoked through the guarded door and a new one is
-- written for the number that just passed. The same number again is a no-op. A profile that does not exist yet is not an error
-- (the hook and the profile insert race on the very first sign-up); the next OTP records it.
CREATE OR REPLACE FUNCTION public._record_phone_verification(p_profile uuid, p_phone text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old public.verifications%ROWTYPE;
  v_phone text := btrim(coalesce(p_phone, ''));
  v_replaced boolean := false;
BEGIN
  IF v_phone = '' THEN
    RAISE EXCEPTION 'invalid_phone';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_profile) THEN
    RETURN false;
  END IF;
  SELECT * INTO v_old FROM public.verifications v
   WHERE v.profile_id = p_profile AND v.kind = 'phone' AND v.status = 'approved' FOR UPDATE;
  IF FOUND THEN
    IF v_old.document_no IS NOT DISTINCT FROM v_phone THEN
      RETURN false;
    END IF;
    PERFORM set_config('gezalink.transition', 'verification', true);
    UPDATE public.verifications SET status = 'revoked', revoked_at = now(), reason_code = 'number_changed', updated_at = now()
     WHERE id = v_old.id;
    PERFORM set_config('gezalink.transition', '', true);
    v_replaced := true;
  END IF;
  INSERT INTO public.verifications (profile_id, kind, status, document_type, document_no, reviewed_at, note)
  VALUES (p_profile, 'phone', 'approved', 'otp', v_phone, now(), 'phone OTP');
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('phone_verified', 'profile', p_profile, p_profile, jsonb_build_object('replaced_previous', v_replaced));
  RETURN true;
END
$function$;

-- 5. Expiry and reminders (the verification-expiry cron) -----------------------------------------------------------------------
-- A document with an end date stops counting on that date even before the cron runs (the derivation below excludes it); the cron
-- then moves the row to `revoked` with reason `expired`, so the history says so and the lister is told.
CREATE OR REPLACE FUNCTION public._expire_verifications()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'verification', true);
  WITH moved AS (
    UPDATE public.verifications v
       SET status = 'revoked', revoked_at = now(), reason_code = 'expired', updated_at = now()
     WHERE v.status = 'approved' AND v.kind IN ('identity', 'business_license')
       AND v.expires_on IS NOT NULL AND v.expires_on < current_date
    RETURNING v.id, v.profile_id, v.kind
  ), audited AS (
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
    SELECT 'verification_expired', 'verification', m.id, NULL, jsonb_build_object('status', 'approved'),
           jsonb_build_object('status', 'revoked', 'kind', m.kind, 'profile_id', m.profile_id, 'reason_code', 'expired')
      FROM moved m
    RETURNING 1
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object(
             'key', 'verification.expired', 'recipient_id', m.profile_id, 'entity_id', m.id,
             'vars', jsonb_build_object('kind', m.kind))
      FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$function$;

-- T-30d and T-7d reminders, each once. A row first seen inside the last week gets only the T-7d notice (both flags are set), so a
-- missed run never produces a late "30 days" message after the "7 days" one.
CREATE OR REPLACE FUNCTION public._remind_verification_expiry()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n7  integer;
  n30 integer;
BEGIN
  WITH due AS (
    UPDATE public.verifications v SET reminded_7d_at = now(), reminded_30d_at = coalesce(reminded_30d_at, now())
     WHERE v.status = 'approved' AND v.kind IN ('identity', 'business_license')
       AND v.expires_on IS NOT NULL AND v.expires_on >= current_date AND v.expires_on <= current_date + 7
       AND v.reminded_7d_at IS NULL
    RETURNING v.id, v.profile_id, v.kind, (v.expires_on - current_date) AS days
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object(
             'key', 'verification.expiring', 'recipient_id', d.profile_id, 'entity_id', d.id,
             'vars', jsonb_build_object('kind', d.kind, 'days', d.days))
      FROM due d
    RETURNING 1
  )
  SELECT count(*)::integer INTO n7 FROM due;

  WITH due AS (
    UPDATE public.verifications v SET reminded_30d_at = now()
     WHERE v.status = 'approved' AND v.kind IN ('identity', 'business_license')
       AND v.expires_on IS NOT NULL AND v.expires_on > current_date + 7 AND v.expires_on <= current_date + 30
       AND v.reminded_30d_at IS NULL
    RETURNING v.id, v.profile_id, v.kind, (v.expires_on - current_date) AS days
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object(
             'key', 'verification.expiring', 'recipient_id', d.profile_id, 'entity_id', d.id,
             'vars', jsonb_build_object('kind', d.kind, 'days', d.days))
      FROM due d
    RETURNING 1
  )
  SELECT count(*)::integer INTO n30 FROM due;
  RETURN jsonb_build_object('t30', n30, 't7', n7);
END
$function$;

-- 6. Staff reads ----------------------------------------------------------------------------------------------------------------
-- The queue of /admin/verifications. Phone rows are never in it (nothing to review). `resubmission` says the profile has an
-- earlier row of the same kind that was rejected or revoked, which a moderator wants to know before deciding.
CREATE OR REPLACE FUNCTION public.verification_queue(
  p_tab text, p_kind text DEFAULT NULL, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(
   verification_id uuid, kind "VerificationKind", status "VerificationStatus", profile_id uuid, profile_name text,
   account_type text, agency_name text, document_type text, document_no text, name_on_document text, expires_on date,
   evidence_count integer, submitted_at timestamptz, decided_at timestamptz, decided_by_name text, reason_code text,
   resubmission boolean, total bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  IF p_tab NOT IN ('pending', 'approved', 'rejected', 'revoked', 'expiring') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'tab';
  END IF;
  IF p_kind IS NOT NULL AND p_kind NOT IN ('identity', 'business_license') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'kind';
  END IF;
  RETURN QUERY
  WITH rows AS (
    SELECT v.id AS vid, v.kind AS vkind, v.status AS vstatus, v.profile_id AS pid, p.full_name AS pname, p.account_type::text AS ptype,
           ag.business_name AS aname, v.document_type AS dtype, v.document_no AS dno, v.name_on_document AS dname,
           v.expires_on AS vexpires, cardinality(v.evidence_keys) AS ev,
           v.created_at AS vsubmitted,
           CASE v.status WHEN 'revoked' THEN coalesce(v.revoked_at, v.updated_at)
                         WHEN 'submitted' THEN NULL ELSE coalesce(v.reviewed_at, v.updated_at) END AS vdecided,
           coalesce(rb.full_name, rv.full_name) AS bname, v.reason_code AS vreason,
           EXISTS (SELECT 1 FROM public.verifications o
                    WHERE o.profile_id = v.profile_id AND o.kind = v.kind AND o.id <> v.id
                      AND o.status IN ('rejected', 'revoked') AND o.created_at < v.created_at) AS again
      FROM public.verifications v
      JOIN public.profiles p ON p.id = v.profile_id
      LEFT JOIN public.agency_profiles ag ON ag.profile_id = v.profile_id
      LEFT JOIN public.profiles rv ON rv.id = v.reviewed_by
      LEFT JOIN public.profiles rb ON rb.id = v.revoked_by
     WHERE v.kind IN ('identity', 'business_license')
       AND (p_kind IS NULL OR v.kind::text = p_kind)
       AND CASE p_tab WHEN 'pending'  THEN v.status = 'submitted'
                      WHEN 'approved' THEN v.status = 'approved'
                      WHEN 'rejected' THEN v.status = 'rejected'
                      WHEN 'revoked'  THEN v.status = 'revoked'
                      ELSE v.status = 'approved' AND v.expires_on IS NOT NULL AND v.expires_on <= current_date + 30 END
  )
  SELECT r.vid, r.vkind, r.vstatus, r.pid, r.pname, r.ptype, r.aname, r.dtype, r.dno, r.dname, r.vexpires, r.ev,
         r.vsubmitted, r.vdecided, r.bname, r.vreason, r.again, count(*) OVER ()
    FROM rows r
   ORDER BY CASE WHEN p_tab = 'pending' THEN r.vsubmitted END ASC NULLS LAST,
            CASE WHEN p_tab = 'expiring' THEN r.vexpires END ASC NULLS LAST,
            r.vdecided DESC NULLS LAST, r.vid
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$function$;

CREATE OR REPLACE FUNCTION public.verification_tab_counts()
 RETURNS TABLE(pending integer, approved integer, rejected integer, revoked integer, expiring integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY SELECT
    (SELECT count(*)::integer FROM public.verifications v WHERE v.kind IN ('identity', 'business_license') AND v.status = 'submitted'),
    (SELECT count(*)::integer FROM public.verifications v WHERE v.kind IN ('identity', 'business_license') AND v.status = 'approved'),
    (SELECT count(*)::integer FROM public.verifications v WHERE v.kind IN ('identity', 'business_license') AND v.status = 'rejected'),
    (SELECT count(*)::integer FROM public.verifications v WHERE v.kind IN ('identity', 'business_license') AND v.status = 'revoked'),
    (SELECT count(*)::integer FROM public.verifications v
      WHERE v.kind IN ('identity', 'business_license') AND v.status = 'approved'
        AND v.expires_on IS NOT NULL AND v.expires_on <= current_date + 30);
END
$function$;

-- Who the document belongs to, for the detail page: the profile, the agency, whether the phone is verified, and how the account
-- stands. Not the phone number itself (the moderator does not need it to compare a document).
CREATE OR REPLACE FUNCTION public.verification_subject(p_verification uuid)
 RETURNS TABLE(
   profile_id uuid, full_name text, account_type text, profile_status text, member_since timestamptz, agency_name text,
   agency_license_number text, phone_verified boolean, trust_badges text[], listings_live integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
  SELECT p.id, p.full_name, p.account_type::text, p.status::text, p.created_at,
         ag.business_name, ag.license_number,
         ('phone_verified' = ANY (public._profile_trust_badges(p.id))),
         public._profile_trust_badges(p.id),
         (SELECT count(*)::integer FROM public.listings l
           WHERE l.owner_id = p.id AND l.deleted_at IS NULL AND l.status IN ('active', 'paused', 'under_offer'))
    FROM public.verifications v
    JOIN public.profiles p ON p.id = v.profile_id
    LEFT JOIN public.agency_profiles ag ON ag.profile_id = p.id
   WHERE v.id = p_verification;
END
$function$;

-- 7. Badges ---------------------------------------------------------------------------------------------------------------------
-- The one SQL derivation of a trust badge (D17 rules 1 and 3): an APPROVED verification that has not passed its end date. Revoked,
-- rejected, submitted and expired rows give nothing. Strongest first, so a card that has room for one shows the right one.
--   identity          -> verified_owner     (an individual's ID, approved by a moderator)
--   business_license  -> verified_agency    (an agency's licence, approved by a moderator)
--   phone             -> phone_verified     (an OTP; the profile shows it, a listing card never does)
-- SECURITY DEFINER because the views that call it are read by `anon`, which has no grant on `verifications`; it returns only the
-- badge names of the one profile asked about, which is public by design.
CREATE OR REPLACE FUNCTION public._profile_trust_badges(p_profile uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(array_agg(b.badge ORDER BY b.ord), ARRAY[]::text[])
    FROM (
      SELECT DISTINCT
             CASE v.kind WHEN 'business_license' THEN 'verified_agency' WHEN 'identity' THEN 'verified_owner' ELSE 'phone_verified' END AS badge,
             CASE v.kind WHEN 'business_license' THEN 1 WHEN 'identity' THEN 2 ELSE 3 END AS ord
        FROM public.verifications v
       WHERE v.profile_id = p_profile AND v.status = 'approved'
         AND (v.expires_on IS NULL OR v.expires_on >= current_date)
    ) b
$function$;

-- 8. Activity: "responds quickly" ------------------------------------------------------------------------------------------------
-- An activity badge, not a trust badge: it is a measurement, recomputed daily by the badge-refresh cron, so the answer is cached
-- here rather than derived on every read. The thresholds are configuration (D17 rule 4). Until messaging lands (S5.1) nothing
-- measures a reply time, so every row stays at zero threads and nobody has the badge; the day S5.1 fills the two measured columns
-- the flag below follows with no further change.
ALTER TABLE public.system_configuration
  ADD COLUMN badge_fast_reply_hours       numeric(5,2) NOT NULL DEFAULT 4,
  ADD COLUMN badge_fast_reply_min_threads integer      NOT NULL DEFAULT 5,
  ADD CONSTRAINT ck_sysconfig_badge_fast_reply_hours CHECK (badge_fast_reply_hours > 0 AND badge_fast_reply_hours <= 168),
  ADD CONSTRAINT ck_sysconfig_badge_fast_reply_min_threads CHECK (badge_fast_reply_min_threads >= 1 AND badge_fast_reply_min_threads <= 1000);

CREATE OR REPLACE FUNCTION public._cfg(p_key text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v numeric;
BEGIN
  -- the whitelist is the point: a typo must be an error, not a silent default. Later stages add their keys here.
  IF p_key NOT IN ('offer_counter_cap', 'spot_check_rate', 'badge_fast_reply_hours', 'badge_fast_reply_min_threads') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT CASE p_key WHEN 'offer_counter_cap' THEN s.offer_counter_cap::numeric
                    WHEN 'spot_check_rate' THEN s.spot_check_rate
                    WHEN 'badge_fast_reply_hours' THEN s.badge_fast_reply_hours
                    WHEN 'badge_fast_reply_min_threads' THEN s.badge_fast_reply_min_threads::numeric END
    INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 10 WHEN 'spot_check_rate' THEN 0.2
                               WHEN 'badge_fast_reply_hours' THEN 4 WHEN 'badge_fast_reply_min_threads' THEN 5 END);
END
$function$;

CREATE TABLE public.profile_activity_stats (
  profile_id                  uuid         NOT NULL,
  median_first_reply_minutes  integer,
  threads_30d                 integer      NOT NULL DEFAULT 0,
  responds_quickly            boolean      NOT NULL DEFAULT false,
  computed_at                 timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT profile_activity_stats_pkey PRIMARY KEY (profile_id),
  CONSTRAINT profile_activity_stats_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT ck_profile_activity_stats_counts CHECK (threads_30d >= 0 AND (median_first_reply_minutes IS NULL OR median_first_reply_minutes >= 0))
);
ALTER TABLE public.profile_activity_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_activity_stats FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.profile_activity_stats TO service_role;

-- One row per lister, then the flag from the measured columns and the two thresholds. Returns the number of rows recomputed.
CREATE OR REPLACE FUNCTION public._refresh_profile_activity_stats()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_hours numeric := public._cfg('badge_fast_reply_hours');
  v_min   integer := public._cfg('badge_fast_reply_min_threads')::integer;
  n       integer;
BEGIN
  INSERT INTO public.profile_activity_stats (profile_id)
  SELECT DISTINCT l.owner_id
    FROM public.listings l JOIN public.profiles p ON p.id = l.owner_id
   WHERE l.deleted_at IS NULL AND p.deleted_at IS NULL
  ON CONFLICT (profile_id) DO NOTHING;

  -- SEAM (S5.1): measure `median_first_reply_minutes` and `threads_30d` over the last 30 days of conversations here.

  UPDATE public.profile_activity_stats a SET
    responds_quickly = a.threads_30d >= v_min
                       AND a.median_first_reply_minutes IS NOT NULL
                       AND a.median_first_reply_minutes <= v_hours * 60,
    computed_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$function$;

-- 9. The profile_badges view ----------------------------------------------------------------------------------------------------
-- What a profile page or an agency page reads. Trust badges come from `_profile_trust_badges` (phone included: it is shown on the
-- profile only). Status badges: `member_since` always, `responds_quickly` from the activity cache. SEAM (S4.6): `pro_member` /
-- `agency_member` join here from `subscriptions`, and S4.5's Premium / Featured join `listing_badges` of `mobile_listings`; both
-- tables arrive with their phase, and until then nobody has those badges.
-- Public only for a profile somebody can legitimately look at (it owns a live listing or has an agency page), plus the caller's own.
CREATE OR REPLACE VIEW public.profile_badges AS
 SELECT p.id AS profile_id,
    public._profile_trust_badges(p.id) AS trust_badges,
    ARRAY( SELECT s.badge
           FROM ( SELECT 'responds_quickly'::text AS badge, 1 AS ord
                  WHERE coalesce(a.responds_quickly, false)
                UNION ALL
                  SELECT 'member_since'::text, 2) s
          ORDER BY s.ord) AS status_badges,
    (EXTRACT(year FROM p.created_at))::integer AS member_since
   FROM public.profiles p
     LEFT JOIN public.profile_activity_stats a ON a.profile_id = p.id
  WHERE p.status = 'active' AND p.deleted_at IS NULL
    AND (p.id = auth.uid()
         OR EXISTS (SELECT 1 FROM public.agency_profiles ag WHERE ag.profile_id = p.id)
         OR EXISTS (SELECT 1 FROM public.listings l
                     WHERE l.owner_id = p.id AND public.listing_is_discoverable(l.status, l.deleted_at)));

-- 10. mobile_listings: the badge column now calls the same function -------------------------------------------------------------
-- The same view as the S2.4 one, with `trust_badges` derived by `_profile_trust_badges` (phone_verified is left off a listing
-- card, D17). Output is unchanged for every listing; there is one derivation instead of two.
CREATE OR REPLACE VIEW public.mobile_listings AS
 SELECT l.id,
    l.title,
    l.description,
    l.price,
    l.property_type,
    l.purpose,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM public.verifications v
              WHERE ((v.profile_id = l.owner_id) AND (v.kind = 'identity'::public."VerificationKind") AND (v.status = 'approved'::public."VerificationStatus")))) THEN 'verified'::text
            ELSE 'unverified'::text
        END AS ownership_verification_status,
    l.construction_status,
    l.is_negotiable,
    l.show_map,
        CASE
            WHEN (l.show_map OR (l.lat IS NULL)) THEN (l.lat)::double precision
            ELSE ((l.lat)::double precision + ((j.dist_m * cos(j.angle)) / (111320.0)::double precision))
        END AS lat,
        CASE
            WHEN (l.show_map OR (l.lng IS NULL) OR (l.lat IS NULL)) THEN (l.lng)::double precision
            ELSE ((l.lng)::double precision + ((j.dist_m * sin(j.angle)) / ((111320.0)::double precision * cos(radians((l.lat)::double precision)))))
        END AS lng,
    l.activated_at,
    l.last_renewed_at,
    l.created_at,
    sc.name AS subcity_name,
    c.name AS city_name,
    pm.bedrooms,
    pm.bathrooms,
    pm.kitchens,
    pm.area_sqm,
    pm.floor_count,
    pm.woreda,
    pm.nearby_schools,
    pm.nearby_hospitals,
    pm.nearby_markets,
    pm.has_parking,
    pm.has_generator,
    pm.has_water_tank,
    pm.has_elevator,
    pm.has_security_guard,
    pm.has_balcony_terrace,
    pm.is_furnished,
    o.full_name AS owner_name,
        CASE
            WHEN (l.price < (40000)::numeric) THEN o.phone_number
            ELSE NULL::text
        END AS owner_phone,
    NULL::numeric AS deal_price,
    NULL::timestamp with time zone AS deal_expires_at,
    l.ranked_at,
    array_remove(public._profile_trust_badges(l.owner_id), 'phone_verified') AS trust_badges,
    ARRAY( SELECT b.badge
           FROM ( SELECT 'under_offer'::text AS badge,
                    1 AS ord
                  WHERE (l.status = 'under_offer'::public."ListingStatus")
                UNION ALL
                 SELECT 'price_reduced'::text AS text,
                    2
                  WHERE (EXISTS ( SELECT 1
                           FROM public.listing_price_history h
                          WHERE ((h.listing_id = l.id) AND (h.changed_at > (now() - '14 days'::interval)) AND (h.new_price <= (h.old_price * 0.95)) AND (l.price < h.old_price))))) b
          ORDER BY b.ord) AS listing_badges,
    ap.slug AS agency_slug,
    ap.business_name AS agency_name
   FROM ((((((public.listings l
     JOIN public.sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN public.cities c ON ((c.id = sc.city_id)))
     LEFT JOIN public.property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN public.profiles o ON ((o.id = l.owner_id)))
     LEFT JOIN public.agency_profiles ap ON ((ap.profile_id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE public.listing_is_discoverable(l.status, l.deleted_at);

-- 11. Privileges ----------------------------------------------------------------------------------------------------------------
-- The views and the badge function are public reads. The staff functions and the review door are for a signed-in caller (each
-- opens with `_require_staff`). The system functions are for the service role alone: a lister must not be able to call
-- `_record_phone_verification` and give themselves a phone badge.
REVOKE ALL ON FUNCTION public._profile_trust_badges(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._profile_trust_badges(uuid) TO anon, authenticated, service_role;

GRANT SELECT ON public.profile_badges TO anon, authenticated, service_role;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public._move_verification(uuid, public."VerificationStatus", text, text, date)',
    'public.verification_queue(text, text, integer, integer)',
    'public.verification_tab_counts()',
    'public.verification_subject(uuid)',
    'public.my_account_facts()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public._record_phone_verification(uuid, text)',
    'public._expire_verifications()',
    'public._remind_verification_expiry()',
    'public._refresh_profile_activity_stats()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END
$$;
