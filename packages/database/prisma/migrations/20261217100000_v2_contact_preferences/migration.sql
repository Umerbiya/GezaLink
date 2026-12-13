-- Contact preferences (follow-up to S5.4, spec engagement §4, decision D13).
--
-- A lister chooses how seekers may reach them after "Show contact": any of phone (Call), whatsapp, telegram. In-app chat is always on and is
-- not a value here. A lister's default is {phone, whatsapp}, which is what the app did before this migration.
--
--   1. "ContactChannel" gains 'telegram' (the reveal log records which button was tapped).
--   2. profiles.contact_channels / profiles.telegram_username (CHECKs: known values only, Telegram needs a valid username).
--   3. _my_contact_preferences / _set_my_contact_preferences: the caller's own settings (an active `user`).
--   4. _listing_contact_channels(listing): WHICH channels a listing's lister offers (never a number or a username), so the cached page can
--      decide what to draw. Readable by guests; empty for a listing that is not discoverable.
--   5. _reveal_phone: now returns the phone (only when phone or whatsapp is on), the Telegram username (only when telegram is on) and the
--      enabled list. The limit, the log, the lock and every refusal are unchanged; a channel the lister switched off is `contact_channel_disabled`.
--
-- The new enum value is only named inside function bodies and as text, never as a literal in this transaction (ADD VALUE cannot be used before commit).

ALTER TYPE "ContactChannel" ADD VALUE IF NOT EXISTS 'telegram';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS contact_channels text[] NOT NULL DEFAULT ARRAY['phone', 'whatsapp']::text[],
  ADD COLUMN IF NOT EXISTS telegram_username text;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_contact_channels_known CHECK (contact_channels <@ ARRAY['phone', 'whatsapp', 'telegram']::text[]),
  ADD CONSTRAINT profiles_telegram_username_shape CHECK (telegram_username IS NULL OR telegram_username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  ADD CONSTRAINT profiles_telegram_needs_username CHECK (NOT ('telegram' = ANY (contact_channels)) OR telegram_username IS NOT NULL);

-- The channels a profile really offers: phone and whatsapp need a number, telegram needs a username. In the order phone, whatsapp, telegram.
CREATE OR REPLACE FUNCTION public._effective_contact_channels(p_channels text[], p_phone text, p_telegram text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(array_agg(c ORDER BY o), ARRAY[]::text[])
    FROM (VALUES ('phone', 1), ('whatsapp', 2), ('telegram', 3)) AS k(c, o)
   WHERE c = ANY (coalesce(p_channels, ARRAY[]::text[]))
     AND (CASE WHEN c = 'telegram' THEN p_telegram IS NOT NULL AND btrim(p_telegram) <> ''
               ELSE p_phone IS NOT NULL AND btrim(p_phone) <> '' END)
$function$;

CREATE OR REPLACE FUNCTION public._my_contact_preferences()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._chat_uid();
  v     record;
BEGIN
  SELECT p.contact_channels, p.telegram_username INTO v FROM public.profiles p WHERE p.id = v_uid;
  RETURN jsonb_build_object(
    'channels', to_jsonb(v.contact_channels),
    'telegram_username', v.telegram_username,
    'phone_verified', public._has_verified_phone(v_uid));
END
$function$;

CREATE OR REPLACE FUNCTION public._set_my_contact_preferences(p_channels text[], p_telegram text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid      uuid := public._chat_uid();
  v_channels text[];
  v_tg       text;
  v_old      record;
BEGIN
  IF p_channels IS NULL THEN
    RAISE EXCEPTION 'invalid_contact_channel';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_channels) c WHERE c IS NULL OR c NOT IN ('phone', 'whatsapp', 'telegram')) THEN
    RAISE EXCEPTION 'invalid_contact_channel';
  END IF;
  SELECT coalesce(array_agg(k.c ORDER BY k.o), ARRAY[]::text[]) INTO v_channels
    FROM (VALUES ('phone', 1), ('whatsapp', 2), ('telegram', 3)) AS k(c, o) WHERE k.c = ANY (p_channels);

  v_tg := nullif(regexp_replace(btrim(coalesce(p_telegram, '')), '^(https?://)?(t\.me/|telegram\.me/)?@?', '', 'i'), '');
  IF 'telegram' = ANY (v_channels) THEN
    IF v_tg IS NULL THEN
      RAISE EXCEPTION 'telegram_username_required';
    END IF;
    IF v_tg !~ '^[A-Za-z][A-Za-z0-9_]{4,31}$' THEN
      RAISE EXCEPTION 'telegram_username_invalid';
    END IF;
  ELSIF v_tg IS NOT NULL AND v_tg !~ '^[A-Za-z][A-Za-z0-9_]{4,31}$' THEN
    RAISE EXCEPTION 'telegram_username_invalid';
  END IF;
  IF (v_channels && ARRAY['phone', 'whatsapp']) AND NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;

  SELECT p.contact_channels, p.telegram_username INTO v_old FROM public.profiles p WHERE p.id = v_uid;
  UPDATE public.profiles SET contact_channels = v_channels, telegram_username = v_tg, updated_at = now() WHERE id = v_uid;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
  VALUES ('contact_preferences_changed', 'profile', v_uid, v_uid,
          jsonb_build_object('channels', v_old.contact_channels, 'telegram_username', v_old.telegram_username),
          jsonb_build_object('channels', v_channels, 'telegram_username', v_tg));
  RETURN jsonb_build_object('channels', to_jsonb(v_channels), 'telegram_username', v_tg, 'phone_verified', public._has_verified_phone(v_uid));
END
$function$;

-- Which channels does this listing's lister offer? Names only. Empty when the listing is not discoverable or nothing is usable.
CREATE OR REPLACE FUNCTION public._listing_contact_channels(p_listing uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce((
    SELECT public._effective_contact_channels(p.contact_channels, p.phone_number, p.telegram_username)
      FROM public.listings l
      JOIN public.profiles p ON p.id = l.owner_id
     WHERE l.id = p_listing
       AND public.listing_is_discoverable(l.status, l.deleted_at)
       AND p.role = 'user' AND p.status = 'active' AND p.deleted_at IS NULL), ARRAY[]::text[])
$function$;

-- The door, now channel-aware. A new return shape needs a new function.
DROP FUNCTION IF EXISTS public._reveal_phone(uuid, "ContactChannel");

CREATE FUNCTION public._reveal_phone(p_listing uuid, p_channel "ContactChannel" DEFAULT NULL)
 RETURNS TABLE(revealed_phone text, revealed_telegram text, revealed_channels text[], revealed_channel "ContactChannel", reveals_left integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_l       record;
  v_p       record;
  v_eff     text[];
  v_channel text;
  v_limit   integer := public._cfg('reveal_daily_limit')::integer;
  v_used    integer;
  v_seen    boolean;
BEGIN
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_reveal_own_listing';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) OR public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  SELECT p.phone_number, p.contact_channels, p.telegram_username INTO v_p FROM public.profiles p
   WHERE p.id = v_l.owner_id AND p.role = 'user' AND p.status = 'active' AND p.deleted_at IS NULL;
  v_eff := public._effective_contact_channels(v_p.contact_channels, v_p.phone_number, v_p.telegram_username);
  IF coalesce(array_length(v_eff, 1), 0) = 0 THEN
    RAISE EXCEPTION 'lister_phone_unavailable';
  END IF;
  v_channel := coalesce(p_channel::text, v_eff[1]);
  IF NOT (v_channel = ANY (v_eff)) THEN
    RAISE EXCEPTION 'contact_channel_disabled';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('reveal:' || v_uid::text, 0));
  SELECT EXISTS (SELECT 1 FROM public.contact_reveals r
                  WHERE r.viewer_id = v_uid AND r.listing_id = p_listing AND r.at > now() - interval '24 hours') INTO v_seen;
  SELECT count(DISTINCT r.listing_id)::integer INTO v_used FROM public.contact_reveals r
   WHERE r.viewer_id = v_uid AND r.at > now() - interval '24 hours';
  IF NOT v_seen AND v_used >= v_limit THEN
    RAISE EXCEPTION 'reveal_limit_reached';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.contact_reveals r
                  WHERE r.viewer_id = v_uid AND r.listing_id = p_listing AND r.channel::text = v_channel AND r.at > now() - interval '24 hours') THEN
    INSERT INTO public.contact_reveals (listing_id, viewer_id, lister_id, channel) VALUES (p_listing, v_uid, v_l.owner_id, v_channel::"ContactChannel");
    PERFORM public._log_listing_event(p_listing, 'reveal', v_uid);
    IF NOT v_seen THEN
      v_used := v_used + 1;
    END IF;
  END IF;
  RETURN QUERY SELECT
    CASE WHEN v_eff && ARRAY['phone', 'whatsapp'] THEN v_p.phone_number END,
    CASE WHEN 'telegram' = ANY (v_eff) THEN v_p.telegram_username END,
    v_eff, v_channel::"ContactChannel", greatest(v_limit - v_used, 0);
END
$function$;

-- grants ---------------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._effective_contact_channels(text[], text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._effective_contact_channels(text[], text, text) TO service_role;

REVOKE ALL ON FUNCTION public._reveal_phone(uuid, "ContactChannel") FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._reveal_phone(uuid, "ContactChannel") TO service_role, authenticated;

REVOKE ALL ON FUNCTION public._my_contact_preferences() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._my_contact_preferences() TO service_role, authenticated;

REVOKE ALL ON FUNCTION public._set_my_contact_preferences(text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._set_my_contact_preferences(text[], text) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public._listing_contact_channels(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._listing_contact_channels(uuid) TO service_role, anon, authenticated;
