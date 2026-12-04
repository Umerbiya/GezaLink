-- v2 S5.5: the notification templates and the preference centre (spec engagement §5, decision R6).
--
-- Contents:
--   1. delivery log        `notification_logs` learns the push and email channels and a `dedupe_key`, so a job that is retried after a partial
--                          failure never sends (or writes) the same notice twice on a channel.
--   2. notification_templates  one row per (key, channel, locale): the words of every notice of Stages 3 to 5, with `{{variable}}`
--                          placeholders. Seeded here from the code registry (`modules/notifications/templates.ts`; a test regenerates the
--                          block below and fails if it is stale). Admin edits WORDING only: a trigger refuses any other column, a placeholder
--                          the key does not declare, and the copy rules (no exclamation mark, no emoji).
--   3. notification_preferences  one row per explicit choice (profile, category, channel). A missing row is the category's default (on,
--                          except marketing). `billing` and `security` are locked on, in a CHECK as well as in the door.
--   4. the doors           `_my_notification_preferences` (the matrix, resolved), `_set_notification_preference`, `_set_notification_locale`
--                          (the language the notices are written in) and, for the sender, `_notification_allowed`.
--   5. legacy move         the v1 switches in `profiles.notification_prefs` (push on or off, listings, showings, viewings, messages) become
--                          rows, so nobody who had turned something off is switched back on.
--
-- Categories and channels (held equal to `@Gezalink/core-sdk/notifications` by `notifications.db.test.ts`):
--   messages (push, email) · offers (push) · viewings (in_app, push) · listing_status (in_app, push, email) · billing (in_app, push, email, LOCKED)
--   · security (in_app, push, email, LOCKED) · saved_search_alerts (in_app, push) · marketing (email, OFF by default).

-- 1. delivery log ----------------------------------------------------------------------------------------------------------------
ALTER TYPE "NotificationChannel" ADD VALUE IF NOT EXISTS 'push';
ALTER TYPE "NotificationChannel" ADD VALUE IF NOT EXISTS 'email';

ALTER TABLE public.notification_logs ADD COLUMN dedupe_key text;
CREATE UNIQUE INDEX notification_logs_dedupe_key_key ON public.notification_logs (dedupe_key);

-- 2. the category and channel lists, as SQL -----------------------------------------------------------------------------------------
-- IMMUTABLE so a CHECK can use it. The pairs that exist; a cell outside them has no switch and no row.
CREATE OR REPLACE FUNCTION public._notification_pair_ok(p_category text, p_channel text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT (p_category, p_channel) IN (
    ('messages', 'push'), ('messages', 'email'),
    ('offers', 'push'),
    ('viewings', 'in_app'), ('viewings', 'push'),
    ('listing_status', 'in_app'), ('listing_status', 'push'), ('listing_status', 'email'),
    ('billing', 'in_app'), ('billing', 'push'), ('billing', 'email'),
    ('security', 'in_app'), ('security', 'push'), ('security', 'email'),
    ('saved_search_alerts', 'in_app'), ('saved_search_alerts', 'push'),
    ('marketing', 'email'))
$function$;

-- 3. notification_templates ------------------------------------------------------------------------------------------------------
CREATE TABLE public.notification_templates (
  key               text        NOT NULL,
  channel           text        NOT NULL CHECK (channel IN ('in_app', 'push', 'email')),
  locale            text        NOT NULL CHECK (locale IN ('en', 'am')),
  category          text        NOT NULL,
  -- the subject of an email, the title of a bell row and of a push
  title             text        NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 200),
  body              text        NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 2000),
  -- an app route (`/owner/{{entity_id}}`) and a web path (`/dashboard/listings/{{entity_id}}/edit`); only `{{entity_id}}` is substituted
  deep_link_pattern text        NOT NULL,
  web_link_pattern  text        NOT NULL,
  -- the placeholders the key's code can fill: its validated variables and the ones derived from them in the recipient's language
  variables         text[]      NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid        REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  PRIMARY KEY (key, channel, locale),
  CONSTRAINT ck_notification_templates_pair CHECK (public._notification_pair_ok(category, channel))
);

-- Wording only. A row's identity, category, links and variables are the code's: changing them needs a migration (which disables this trigger
-- for its own statement). The copy rules of spec §5 that a machine can check are checked here too, so an editor cannot break them.
CREATE OR REPLACE FUNCTION public.fn_notification_templates_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_text   text := NEW.title || E'\n' || NEW.body;
  v_name   text;
  v_rest   text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.key, NEW.channel, NEW.locale, NEW.category, NEW.deep_link_pattern, NEW.web_link_pattern, NEW.variables)
                          IS DISTINCT FROM (OLD.key, OLD.channel, OLD.locale, OLD.category, OLD.deep_link_pattern, OLD.web_link_pattern, OLD.variables) THEN
    RAISE EXCEPTION 'template_wording_only' USING ERRCODE = 'P0001';
  END IF;
  -- every placeholder is one the key declares ...
  FOR v_name IN SELECT m[1] FROM regexp_matches(v_text, '\{\{([a-z0-9_]+)\}\}', 'g') AS m LOOP
    IF NOT (v_name = ANY (NEW.variables)) THEN
      RAISE EXCEPTION 'template_variable_unknown' USING ERRCODE = 'P0001', DETAIL = v_name;
    END IF;
  END LOOP;
  -- ... and nothing else that looks like one is left over
  v_rest := regexp_replace(v_text, '\{\{[a-z0-9_]+\}\}', '', 'g');
  IF v_rest LIKE '%{{%' OR v_rest LIKE '%}}%' THEN
    RAISE EXCEPTION 'template_variable_malformed' USING ERRCODE = 'P0001';
  END IF;
  -- no exclamation mark, no emoji (spec §5)
  IF v_text ~ '[!！]' OR v_text ~ '[☀-➿\U0001F000-\U0001FAFF]' THEN
    RAISE EXCEPTION 'template_copy_rule' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER trg_notification_templates_guard
  BEFORE INSERT OR UPDATE ON public.notification_templates
  FOR EACH ROW EXECUTE FUNCTION public.fn_notification_templates_guard();

-- Closed to every application role: the sender reads it as the service role, and Admin edits through the door below.
ALTER TABLE public.notification_templates ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.notification_templates TO service_role;

-- The Admin's edit: the title and the body of one row. Everything else about the row is refused by the trigger.
CREATE OR REPLACE FUNCTION public._update_notification_template(p_key text, p_channel text, p_locale text, p_title text, p_body text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  v_old record;
BEGIN
  SELECT t.title, t.body INTO v_old FROM public.notification_templates t WHERE t.key = p_key AND t.channel = p_channel AND t.locale = p_locale FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'template_not_found' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.notification_templates SET title = p_title, body = p_body, updated_at = now(), updated_by = v_uid
   WHERE key = p_key AND channel = p_channel AND locale = p_locale;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('notification_template_edited', 'notification_template', md5(p_key || '|' || p_channel || '|' || p_locale)::uuid, v_uid,
          jsonb_build_object('title', v_old.title, 'body', v_old.body), jsonb_build_object('title', p_title, 'body', p_body),
          p_key || ' ' || p_channel || ' ' || p_locale);
  RETURN true;
END
$function$;

-- 4. notification_preferences ----------------------------------------------------------------------------------------------------
CREATE TABLE public.notification_preferences (
  profile_id uuid        NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  category   text        NOT NULL,
  channel    text        NOT NULL,
  enabled    boolean     NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, category, channel),
  CONSTRAINT ck_notification_preferences_pair   CHECK (public._notification_pair_ok(category, channel)),
  -- billing and security are locked ON: no row can say otherwise, whoever writes it
  CONSTRAINT ck_notification_preferences_locked CHECK (enabled OR category NOT IN ('billing', 'security'))
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.notification_preferences TO service_role;
GRANT SELECT ON public.notification_preferences TO authenticated;
CREATE POLICY notification_preferences_select ON public.notification_preferences FOR SELECT TO authenticated USING (profile_id = auth.uid());

-- 5. the doors and the sender's question ------------------------------------------------------------------------------------------
-- May this person be sent a notice of this category on this channel? Locked: always. A stored choice: that. Otherwise the default (on, except marketing).
CREATE OR REPLACE FUNCTION public._notification_allowed(p_profile uuid, p_category text, p_channel text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_enabled boolean;
BEGIN
  IF NOT public._notification_pair_ok(p_category, p_channel) THEN
    RETURN false;
  END IF;
  IF p_category IN ('billing', 'security') THEN
    RETURN true;
  END IF;
  SELECT np.enabled INTO v_enabled FROM public.notification_preferences np
   WHERE np.profile_id = p_profile AND np.category = p_category AND np.channel = p_channel;
  IF FOUND THEN
    RETURN v_enabled;
  END IF;
  RETURN p_category <> 'marketing';
END
$function$;

-- The caller: any role (staff have a bell too), never a deleted account. A suspended account reads and cannot write.
CREATE OR REPLACE FUNCTION public._notification_caller(p_write boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v     record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT p.status::text AS status, p.deleted_at INTO v FROM public.profiles p WHERE p.id = v_uid;
  IF NOT FOUND OR v.deleted_at IS NOT NULL OR v.status = 'deleted' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_write AND v.status <> 'active' THEN
    RAISE EXCEPTION 'account_suspended';
  END IF;
  RETURN v_uid;
END
$function$;

-- The matrix, resolved: every cell that exists, in display order, and the language the notices are written in.
CREATE OR REPLACE FUNCTION public._my_notification_preferences()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := public._notification_caller(false);
  v_locale text;
BEGIN
  SELECT CASE WHEN p.notification_prefs ->> 'locale' = 'am' THEN 'am' ELSE 'en' END INTO v_locale FROM public.profiles p WHERE p.id = v_uid;
  RETURN jsonb_build_object(
    'locale', v_locale,
    'cells', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'category', c.category, 'channel', c.channel,
               'enabled', public._notification_allowed(v_uid, c.category, c.channel),
               'locked', c.category IN ('billing', 'security')) ORDER BY c.ord), '[]'::jsonb)
        FROM (VALUES
          (1, 'messages', 'push'), (2, 'messages', 'email'),
          (3, 'offers', 'push'),
          (4, 'viewings', 'in_app'), (5, 'viewings', 'push'),
          (6, 'listing_status', 'in_app'), (7, 'listing_status', 'push'), (8, 'listing_status', 'email'),
          (9, 'billing', 'in_app'), (10, 'billing', 'push'), (11, 'billing', 'email'),
          (12, 'security', 'in_app'), (13, 'security', 'push'), (14, 'security', 'email'),
          (15, 'saved_search_alerts', 'in_app'), (16, 'saved_search_alerts', 'push'),
          (17, 'marketing', 'email')) AS c(ord, category, channel)));
END
$function$;

CREATE OR REPLACE FUNCTION public._set_notification_preference(p_category text, p_channel text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._notification_caller(true);
BEGIN
  IF p_category IS NULL OR p_channel IS NULL OR p_enabled IS NULL OR NOT public._notification_pair_ok(p_category, p_channel) THEN
    RAISE EXCEPTION 'invalid_notification_preference';
  END IF;
  IF p_category IN ('billing', 'security') THEN
    -- locked on: asking for "on" changes nothing, asking for "off" is refused
    IF NOT p_enabled THEN
      RAISE EXCEPTION 'notification_locked';
    END IF;
  ELSE
    INSERT INTO public.notification_preferences (profile_id, category, channel, enabled)
    VALUES (v_uid, p_category, p_channel, p_enabled)
    ON CONFLICT (profile_id, category, channel) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();
  END IF;
  RETURN jsonb_build_object('category', p_category, 'channel', p_channel,
                            'enabled', public._notification_allowed(v_uid, p_category, p_channel),
                            'locked', p_category IN ('billing', 'security'));
END
$function$;

-- The language of the notices (and of the digest email). Kept where the senders already read it: `profiles.notification_prefs ->> 'locale'`.
CREATE OR REPLACE FUNCTION public._set_notification_locale(p_locale text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._notification_caller(true);
BEGIN
  IF p_locale IS NULL OR p_locale NOT IN ('en', 'am') THEN
    RAISE EXCEPTION 'invalid_notification_locale';
  END IF;
  UPDATE public.profiles SET notification_prefs = coalesce(notification_prefs, '{}'::jsonb) || jsonb_build_object('locale', p_locale), updated_at = now()
   WHERE id = v_uid;
  RETURN p_locale;
END
$function$;

-- 6. the legacy switches -------------------------------------------------------------------------------------------------------------
-- v1 kept five booleans in `profiles.notification_prefs`: the master push switch and the categories `listings`, `showings` / `viewings`,
-- `messages`, `account`. `false` becomes a row (push, and email for messages); an absent key was "on" and stays the default.
-- `account` and `deals` have no counterpart (billing and security are locked on; deals went with the brokerage).
INSERT INTO public.notification_preferences (profile_id, category, channel, enabled)
SELECT p.id, c.category, 'push', false
  FROM public.profiles p
  CROSS JOIN (VALUES ('messages'), ('offers'), ('viewings'), ('listing_status'), ('saved_search_alerts')) AS c(category)
 WHERE p.notification_prefs ->> 'push_enabled' = 'false'
ON CONFLICT DO NOTHING;

INSERT INTO public.notification_preferences (profile_id, category, channel, enabled)
SELECT p.id, m.category, m.channel, false
  FROM public.profiles p
  JOIN LATERAL (VALUES
         ('listing_status', 'push', p.notification_prefs ->> 'listings'),
         ('viewings',       'push', p.notification_prefs ->> 'viewings'),
         ('viewings',       'push', p.notification_prefs ->> 'showings'),
         ('messages',       'push', p.notification_prefs ->> 'messages'),
         ('messages',       'email', p.notification_prefs ->> 'messages')) AS m(category, channel, flag) ON m.flag = 'false'
ON CONFLICT DO NOTHING;

-- 7. the seed: generated from `modules/notifications/templates.ts` by `scripts/generate-notification-seed.ts` ---------------------------
-- The trigger above checks the seed like any other write.
-- BEGIN GENERATED SEED
INSERT INTO public.notification_templates (key, channel, locale, category, title, body, deep_link_pattern, web_link_pattern, variables) VALUES
  ('listing.approved', 'in_app', 'en', 'listing_status', 'Your listing is live', 'Your listing {{listing_title}} was approved and is now live. Open it to check how it appears in search.', '/listing/{{entity_id}}', '/listings/{{entity_id}}', ARRAY['listing_title']::text[]),
  ('listing.approved', 'in_app', 'am', 'listing_status', 'ዝርዝርዎ ታትሟል', 'ዝርዝርዎ {{listing_title}} ጸድቆ አሁን ለእይታ ቀርቧል። በፍለጋ ውስጥ እንዴት እንደሚታይ ለማየት ይክፈቱት።', '/listing/{{entity_id}}', '/listings/{{entity_id}}', ARRAY['listing_title']::text[]),
  ('listing.rejected', 'in_app', 'en', 'listing_status', 'Your listing needs changes', 'Your listing {{listing_title}} was not approved because {{reason_clause}}.{{note_sentence}} Edit the listing and submit it again.', '/owner/{{entity_id}}', '/dashboard/listings/{{entity_id}}/edit', ARRAY['listing_title', 'reason_code', 'note', 'reason_clause', 'note_sentence']::text[]),
  ('listing.rejected', 'in_app', 'am', 'listing_status', 'ዝርዝርዎ ማስተካከያ ይፈልጋል', 'ዝርዝርዎ {{listing_title}} {{reason_clause}} አልጸደቀም።{{note_sentence}} ዝርዝሩን አስተካክለው እንደገና ያቅርቡ።', '/owner/{{entity_id}}', '/dashboard/listings/{{entity_id}}/edit', ARRAY['listing_title', 'reason_code', 'note', 'reason_clause', 'note_sentence']::text[]),
  ('listing.rejected', 'email', 'en', 'listing_status', 'Your listing needs changes', 'Your listing {{listing_title}} was not approved because {{reason_clause}}.{{note_sentence}} Edit the listing and submit it again.', '/owner/{{entity_id}}', '/dashboard/listings/{{entity_id}}/edit', ARRAY['listing_title', 'reason_code', 'note', 'reason_clause', 'note_sentence']::text[]),
  ('listing.rejected', 'email', 'am', 'listing_status', 'ዝርዝርዎ ማስተካከያ ይፈልጋል', 'ዝርዝርዎ {{listing_title}} {{reason_clause}} አልጸደቀም።{{note_sentence}} ዝርዝሩን አስተካክለው እንደገና ያቅርቡ።', '/owner/{{entity_id}}', '/dashboard/listings/{{entity_id}}/edit', ARRAY['listing_title', 'reason_code', 'note', 'reason_clause', 'note_sentence']::text[]),
  ('listing.removed', 'in_app', 'en', 'listing_status', 'Your listing was removed', 'Your listing {{listing_title}} was removed by a moderator. Reason: {{reason_text}}. Review the reason before you post again.', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'reason', 'reason_text']::text[]),
  ('listing.removed', 'in_app', 'am', 'listing_status', 'ዝርዝርዎ ተወግዷል', 'ዝርዝርዎ {{listing_title}} በገምጋሚ ተወግዷል። ምክንያት፦ {{reason_text}}። እንደገና ከማውጣትዎ በፊት ምክንያቱን ይመልከቱ።', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'reason', 'reason_text']::text[]),
  ('listing.removed', 'email', 'en', 'listing_status', 'Your listing was removed', 'Your listing {{listing_title}} was removed by a moderator. Reason: {{reason_text}}. Review the reason before you post again.', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'reason', 'reason_text']::text[]),
  ('listing.removed', 'email', 'am', 'listing_status', 'ዝርዝርዎ ተወግዷል', 'ዝርዝርዎ {{listing_title}} በገምጋሚ ተወግዷል። ምክንያት፦ {{reason_text}}። እንደገና ከማውጣትዎ በፊት ምክንያቱን ይመልከቱ።', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'reason', 'reason_text']::text[]),
  ('listing.slot_expiring', 'in_app', 'en', 'listing_status', '{{headline}}', 'Your listing {{listing_title}} ends {{when_phrase}}. Renew it to keep it visible in search.', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'days', 'headline', 'when_phrase']::text[]),
  ('listing.slot_expiring', 'in_app', 'am', 'listing_status', '{{headline}}', 'ዝርዝርዎ {{listing_title}} {{when_phrase}} ያበቃል። በፍለጋ ውስጥ እንዲታይ ለማድረግ ያድሱት።', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'days', 'headline', 'when_phrase']::text[]),
  ('verification.approved', 'in_app', 'en', 'security', 'Your {{doc}} was approved', 'Your {{doc}} was approved and the {{badge}} badge now shows on {{place}}. Open your profile to see it.', '/account/verification', '/account/profile', ARRAY['kind', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.approved', 'in_app', 'am', 'security', '{{doc}} ጸድቋል', '{{doc}} ጸድቆ {{badge}} ምልክት አሁን {{place}} ይታያል። ለማየት መገለጫዎን ይክፈቱ።', '/account/verification', '/account/profile', ARRAY['kind', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.approved', 'email', 'en', 'security', 'Your {{doc}} was approved', 'Your {{doc}} was approved and the {{badge}} badge now shows on {{place}}. Open your profile to see it.', '/account/verification', '/account/profile', ARRAY['kind', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.approved', 'email', 'am', 'security', '{{doc}} ጸድቋል', '{{doc}} ጸድቆ {{badge}} ምልክት አሁን {{place}} ይታያል። ለማየት መገለጫዎን ይክፈቱ።', '/account/verification', '/account/profile', ARRAY['kind', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.rejected', 'in_app', 'en', 'security', 'Your {{doc}} was not approved', 'Your {{doc}} was not approved because {{reason_clause}}.{{note_sentence}} Check the details and submit it again.', '/account/verification', '/account/profile', ARRAY['kind', 'reason_code', 'note', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.rejected', 'in_app', 'am', 'security', '{{doc}} አልጸደቀም', '{{doc}} {{reason_clause}} አልጸደቀም።{{note_sentence}} ዝርዝሮቹን ይመልከቱና እንደገና ያቅርቡ።', '/account/verification', '/account/profile', ARRAY['kind', 'reason_code', 'note', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.rejected', 'email', 'en', 'security', 'Your {{doc}} was not approved', 'Your {{doc}} was not approved because {{reason_clause}}.{{note_sentence}} Check the details and submit it again.', '/account/verification', '/account/profile', ARRAY['kind', 'reason_code', 'note', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.rejected', 'email', 'am', 'security', '{{doc}} አልጸደቀም', '{{doc}} {{reason_clause}} አልጸደቀም።{{note_sentence}} ዝርዝሮቹን ይመልከቱና እንደገና ያቅርቡ።', '/account/verification', '/account/profile', ARRAY['kind', 'reason_code', 'note', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.revoked', 'in_app', 'en', 'security', 'Your {{badge}} badge was removed', 'The {{badge}} badge was removed from {{place}} because {{reason_clause}}.{{note_sentence}} Your listings stay live. Submit a new document to earn the badge again.', '/account/verification', '/account/profile', ARRAY['kind', 'reason_code', 'note', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.revoked', 'in_app', 'am', 'security', '{{badge}} ምልክትዎ ተወግዷል', '{{badge}} ምልክት {{reason_clause}} ተወግዷል።{{note_sentence}} ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት አዲስ ሰነድ ያቅርቡ።', '/account/verification', '/account/profile', ARRAY['kind', 'reason_code', 'note', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.revoked', 'email', 'en', 'security', 'Your {{badge}} badge was removed', 'The {{badge}} badge was removed from {{place}} because {{reason_clause}}.{{note_sentence}} Your listings stay live. Submit a new document to earn the badge again.', '/account/verification', '/account/profile', ARRAY['kind', 'reason_code', 'note', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.revoked', 'email', 'am', 'security', '{{badge}} ምልክትዎ ተወግዷል', '{{badge}} ምልክት {{reason_clause}} ተወግዷል።{{note_sentence}} ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት አዲስ ሰነድ ያቅርቡ።', '/account/verification', '/account/profile', ARRAY['kind', 'reason_code', 'note', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.expiring', 'in_app', 'en', 'security', 'Your {{badge}} badge ends soon', 'The document behind your {{badge}} badge expires {{when_phrase}}. Submit the renewed document before then to keep the badge.', '/account/verification', '/account/profile', ARRAY['kind', 'days', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.expiring', 'in_app', 'am', 'security', '{{badge}} ምልክትዎ ሊያበቃ ነው', 'ከ{{badge}} ምልክትዎ ጀርባ ያለው ሰነድ {{when_phrase}} ጊዜው ያበቃል። ምልክቱን ለማቆየት የታደሰውን ሰነድ ከዚያ በፊት ያቅርቡ።', '/account/verification', '/account/profile', ARRAY['kind', 'days', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.expiring', 'email', 'en', 'security', 'Your {{badge}} badge ends soon', 'The document behind your {{badge}} badge expires {{when_phrase}}. Submit the renewed document before then to keep the badge.', '/account/verification', '/account/profile', ARRAY['kind', 'days', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.expiring', 'email', 'am', 'security', '{{badge}} ምልክትዎ ሊያበቃ ነው', 'ከ{{badge}} ምልክትዎ ጀርባ ያለው ሰነድ {{when_phrase}} ጊዜው ያበቃል። ምልክቱን ለማቆየት የታደሰውን ሰነድ ከዚያ በፊት ያቅርቡ።', '/account/verification', '/account/profile', ARRAY['kind', 'days', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.expired', 'in_app', 'en', 'security', 'Your {{badge}} badge has ended', 'The document behind your {{badge}} badge has expired, so the badge was removed. Your listings stay live. Submit the renewed document to earn it back.', '/account/verification', '/account/profile', ARRAY['kind', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.expired', 'in_app', 'am', 'security', '{{badge}} ምልክትዎ አብቅቷል', 'ከ{{badge}} ምልክትዎ ጀርባ ያለው ሰነድ ጊዜው ስላለፈ ምልክቱ ተወግዷል። ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት የታደሰውን ሰነድ ያቅርቡ።', '/account/verification', '/account/profile', ARRAY['kind', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.expired', 'email', 'en', 'security', 'Your {{badge}} badge has ended', 'The document behind your {{badge}} badge has expired, so the badge was removed. Your listings stay live. Submit the renewed document to earn it back.', '/account/verification', '/account/profile', ARRAY['kind', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('verification.expired', 'email', 'am', 'security', '{{badge}} ምልክትዎ አብቅቷል', 'ከ{{badge}} ምልክትዎ ጀርባ ያለው ሰነድ ጊዜው ስላለፈ ምልክቱ ተወግዷል። ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት የታደሰውን ሰነድ ያቅርቡ።', '/account/verification', '/account/profile', ARRAY['kind', 'badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase']::text[]),
  ('order.confirmed', 'in_app', 'en', 'billing', 'Payment confirmed', 'We confirmed your payment for order {{reference}}. What it covers is now ready to use. Open the order to see the details.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.confirmed', 'in_app', 'am', 'billing', 'ክፍያዎ ተረጋግጧል', 'ለትዕዛዝ {{reference}} ያደረጉትን ክፍያ አረጋግጠናል። ክፍያው የሚሸፍነው አሁን ለአገልግሎት ዝግጁ ነው። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.confirmed', 'email', 'en', 'billing', 'Payment confirmed', 'We confirmed your payment for order {{reference}}. What it covers is now ready to use. Open the order to see the details.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.confirmed', 'email', 'am', 'billing', 'ክፍያዎ ተረጋግጧል', 'ለትዕዛዝ {{reference}} ያደረጉትን ክፍያ አረጋግጠናል። ክፍያው የሚሸፍነው አሁን ለአገልግሎት ዝግጁ ነው። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.rejected', 'in_app', 'en', 'billing', 'Payment not accepted', 'We could not accept the receipt for order {{reference}} because {{reason_clause}}. Open the order and upload a new receipt.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference', 'reason_code', 'reason_clause']::text[]),
  ('order.rejected', 'in_app', 'am', 'billing', 'ክፍያዎ አልተቀበልንም', 'ለትዕዛዝ {{reference}} የላኩትን ደረሰኝ {{reason_clause}} መቀበል አልቻልንም። ትዕዛዙን ከፍተው አዲስ ደረሰኝ ይጫኑ።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference', 'reason_code', 'reason_clause']::text[]),
  ('order.rejected', 'email', 'en', 'billing', 'Payment not accepted', 'We could not accept the receipt for order {{reference}} because {{reason_clause}}. Open the order and upload a new receipt.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference', 'reason_code', 'reason_clause']::text[]),
  ('order.rejected', 'email', 'am', 'billing', 'ክፍያዎ አልተቀበልንም', 'ለትዕዛዝ {{reference}} የላኩትን ደረሰኝ {{reason_clause}} መቀበል አልቻልንም። ትዕዛዙን ከፍተው አዲስ ደረሰኝ ይጫኑ።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference', 'reason_code', 'reason_clause']::text[]),
  ('order.refunded', 'in_app', 'en', 'billing', 'Order refunded', 'Order {{reference}} was refunded and anything you had not used yet was taken back. Open the order to see the details.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.refunded', 'in_app', 'am', 'billing', 'ትዕዛዝዎ ተመላሽ ተደርጓል', 'ትዕዛዝ {{reference}} ተመላሽ ተደርጓል፤ ያልተጠቀሙበት ሁሉ ተመልሷል። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.refunded', 'email', 'en', 'billing', 'Order refunded', 'Order {{reference}} was refunded and anything you had not used yet was taken back. Open the order to see the details.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.refunded', 'email', 'am', 'billing', 'ትዕዛዝዎ ተመላሽ ተደርጓል', 'ትዕዛዝ {{reference}} ተመላሽ ተደርጓል፤ ያልተጠቀሙበት ሁሉ ተመልሷል። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.expired', 'in_app', 'en', 'billing', 'Order expired', 'Order {{reference}} expired because we did not receive a payment in time. A listing that was waiting on it is a draft again. Open your listings to start again.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.expired', 'in_app', 'am', 'billing', 'ትዕዛዝዎ ጊዜው አልፎበታል', 'ክፍያ በጊዜው ስላልደረሰን ትዕዛዝ {{reference}} ጊዜው አልፎበታል። በትዕዛዙ ላይ ይጠባበቅ የነበረ ዝርዝር ወደ ረቂቅ ተመልሷል። እንደገና ለመጀመር ዝርዝሮችዎን ይክፈቱ።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.expired', 'email', 'en', 'billing', 'Order expired', 'Order {{reference}} expired because we did not receive a payment in time. A listing that was waiting on it is a draft again. Open your listings to start again.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.expired', 'email', 'am', 'billing', 'ትዕዛዝዎ ጊዜው አልፎበታል', 'ክፍያ በጊዜው ስላልደረሰን ትዕዛዝ {{reference}} ጊዜው አልፎበታል። በትዕዛዙ ላይ ይጠባበቅ የነበረ ዝርዝር ወደ ረቂቅ ተመልሷል። እንደገና ለመጀመር ዝርዝሮችዎን ይክፈቱ።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference']::text[]),
  ('order.reminder', 'in_app', 'en', 'billing', 'Your order expires soon', 'Order {{reference}} expires in less than 24 hours. Pay and upload your receipt before then, or the order will be cancelled.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference', 'expires_at']::text[]),
  ('order.reminder', 'in_app', 'am', 'billing', 'ትዕዛዝዎ ሊያበቃ ነው', 'ትዕዛዝ {{reference}} ከ24 ሰዓት በታች ጊዜ ውስጥ ያበቃል። ከዚያ በፊት ከፍለው ደረሰኝዎን ይጫኑ፤ አለበለዚያ ትዕዛዙ ይሰረዛል።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference', 'expires_at']::text[]),
  ('order.reminder', 'email', 'en', 'billing', 'Your order expires soon', 'Order {{reference}} expires in less than 24 hours. Pay and upload your receipt before then, or the order will be cancelled.', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference', 'expires_at']::text[]),
  ('order.reminder', 'email', 'am', 'billing', 'ትዕዛዝዎ ሊያበቃ ነው', 'ትዕዛዝ {{reference}} ከ24 ሰዓት በታች ጊዜ ውስጥ ያበቃል። ከዚያ በፊት ከፍለው ደረሰኝዎን ይጫኑ፤ አለበለዚያ ትዕዛዙ ይሰረዛል።', '/orders/{{entity_id}}', '/dashboard/orders/{{entity_id}}', ARRAY['reference', 'expires_at']::text[]),
  ('boost.started', 'in_app', 'en', 'listing_status', 'Your {{product}} boost is live', 'The {{product}} boost for {{listing_title}} has started. The listing now shows {{place}}.', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'kind', 'product', 'place', 'credit_sentence']::text[]),
  ('boost.started', 'in_app', 'am', 'listing_status', 'የ{{product}} ማስተዋወቂያዎ ተጀምሯል', 'ለ{{listing_title}} የ{{product}} ማስተዋወቂያ ተጀምሯል። ዝርዝሩ አሁን {{place}} ይታያል።', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'kind', 'product', 'place', 'credit_sentence']::text[]),
  ('boost.ending', 'in_app', 'en', 'listing_status', 'Your {{product}} boost ends tomorrow', 'The {{product}} boost for {{listing_title}} ends within a day. Open the listing to boost it again if you want it to keep its place.', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'kind', 'product', 'place', 'credit_sentence']::text[]),
  ('boost.ending', 'in_app', 'am', 'listing_status', 'የ{{product}} ማስተዋወቂያዎ ነገ ያበቃል', 'ለ{{listing_title}} የ{{product}} ማስተዋወቂያ በአንድ ቀን ውስጥ ያበቃል። ቦታውን ማቆየት ከፈለጉ ዝርዝሩን ከፍተው እንደገና ያስተዋውቁት።', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'kind', 'product', 'place', 'credit_sentence']::text[]),
  ('boost.cancelled', 'in_app', 'en', 'listing_status', 'Your {{product}} boost was cancelled', 'The {{product}} boost for {{listing_title}} was cancelled because the listing is no longer on the marketplace.{{credit_sentence}}', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'kind', 'days', 'product', 'place', 'credit_sentence']::text[]),
  ('boost.cancelled', 'in_app', 'am', 'listing_status', 'የ{{product}} ማስተዋወቂያዎ ተሰርዟል', 'ዝርዝሩ ከገበያው ስለወጣ ለ{{listing_title}} የ{{product}} ማስተዋወቂያ ተሰርዟል።{{credit_sentence}}', '/owner/{{entity_id}}', '/dashboard', ARRAY['listing_title', 'kind', 'days', 'product', 'place', 'credit_sentence']::text[]),
  ('subscription.renewal_due', 'in_app', 'en', 'billing', '{{headline}}', 'Pay the renewal order to keep your plan without a gap. The new period starts the day this one ends.', '/plan', '/dashboard/plan', ARRAY['days', 'headline', 'lapsed_detail']::text[]),
  ('subscription.renewal_due', 'in_app', 'am', 'billing', '{{headline}}', 'ያለ ክፍተት ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ። አዲሱ ጊዜ የዚህ ጊዜ በሚያበቃበት ቀን ይጀምራል።', '/plan', '/dashboard/plan', ARRAY['days', 'headline', 'lapsed_detail']::text[]),
  ('subscription.renewal_due', 'email', 'en', 'billing', '{{headline}}', 'Pay the renewal order to keep your plan without a gap. The new period starts the day this one ends.', '/plan', '/dashboard/plan', ARRAY['days', 'headline', 'lapsed_detail']::text[]),
  ('subscription.renewal_due', 'email', 'am', 'billing', '{{headline}}', 'ያለ ክፍተት ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ። አዲሱ ጊዜ የዚህ ጊዜ በሚያበቃበት ቀን ይጀምራል።', '/plan', '/dashboard/plan', ARRAY['days', 'headline', 'lapsed_detail']::text[]),
  ('subscription.past_due', 'in_app', 'en', 'billing', 'Your plan payment is overdue', 'Your plan period ended and the renewal was not paid. Your listings stay live for {{grace_days}} more days. Pay the renewal order to keep your plan.', '/plan', '/dashboard/plan', ARRAY['grace_days', 'headline', 'lapsed_detail']::text[]),
  ('subscription.past_due', 'in_app', 'am', 'billing', 'የዕቅድዎ ክፍያ ዘግይቷል', 'የዕቅድዎ ጊዜ አብቅቷል፤ እድሳቱም አልተከፈለም። ዝርዝሮችዎ ለተጨማሪ {{grace_days}} ቀናት ክፍት ሆነው ይቆያሉ። ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ።', '/plan', '/dashboard/plan', ARRAY['grace_days', 'headline', 'lapsed_detail']::text[]),
  ('subscription.past_due', 'email', 'en', 'billing', 'Your plan payment is overdue', 'Your plan period ended and the renewal was not paid. Your listings stay live for {{grace_days}} more days. Pay the renewal order to keep your plan.', '/plan', '/dashboard/plan', ARRAY['grace_days', 'headline', 'lapsed_detail']::text[]),
  ('subscription.past_due', 'email', 'am', 'billing', 'የዕቅድዎ ክፍያ ዘግይቷል', 'የዕቅድዎ ጊዜ አብቅቷል፤ እድሳቱም አልተከፈለም። ዝርዝሮችዎ ለተጨማሪ {{grace_days}} ቀናት ክፍት ሆነው ይቆያሉ። ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ።', '/plan', '/dashboard/plan', ARRAY['grace_days', 'headline', 'lapsed_detail']::text[]),
  ('subscription.lapsed', 'in_app', 'en', 'billing', 'Your plan has ended', 'Your plan ended because the renewal was not paid. {{lapsed_detail}}', '/plan', '/dashboard/plan', ARRAY['paused', 'headline', 'lapsed_detail']::text[]),
  ('subscription.lapsed', 'in_app', 'am', 'billing', 'ዕቅድዎ አብቅቷል', 'እድሳቱ ስላልተከፈለ ዕቅድዎ አብቅቷል። {{lapsed_detail}}', '/plan', '/dashboard/plan', ARRAY['paused', 'headline', 'lapsed_detail']::text[]),
  ('subscription.lapsed', 'email', 'en', 'billing', 'Your plan has ended', 'Your plan ended because the renewal was not paid. {{lapsed_detail}}', '/plan', '/dashboard/plan', ARRAY['paused', 'headline', 'lapsed_detail']::text[]),
  ('subscription.lapsed', 'email', 'am', 'billing', 'ዕቅድዎ አብቅቷል', 'እድሳቱ ስላልተከፈለ ዕቅድዎ አብቅቷል። {{lapsed_detail}}', '/plan', '/dashboard/plan', ARRAY['paused', 'headline', 'lapsed_detail']::text[]),
  ('subscription.cancelled', 'in_app', 'en', 'billing', 'Your plan has ended', 'Your plan ended as you asked. Your listings stay live until their own end date. You can start a plan again at any time.', '/plan', '/dashboard/plan', ARRAY['headline', 'lapsed_detail']::text[]),
  ('subscription.cancelled', 'in_app', 'am', 'billing', 'ዕቅድዎ አብቅቷል', 'እንደጠየቁት ዕቅድዎ አብቅቷል። ዝርዝሮችዎ እስከ ራሳቸው የመጨረሻ ቀን ድረስ ክፍት ሆነው ይቆያሉ። በማንኛውም ጊዜ ዕቅድ እንደገና መጀመር ይችላሉ።', '/plan', '/dashboard/plan', ARRAY['headline', 'lapsed_detail']::text[]),
  ('subscription.cancelled', 'email', 'en', 'billing', 'Your plan has ended', 'Your plan ended as you asked. Your listings stay live until their own end date. You can start a plan again at any time.', '/plan', '/dashboard/plan', ARRAY['headline', 'lapsed_detail']::text[]),
  ('subscription.cancelled', 'email', 'am', 'billing', 'ዕቅድዎ አብቅቷል', 'እንደጠየቁት ዕቅድዎ አብቅቷል። ዝርዝሮችዎ እስከ ራሳቸው የመጨረሻ ቀን ድረስ ክፍት ሆነው ይቆያሉ። በማንኛውም ጊዜ ዕቅድ እንደገና መጀመር ይችላሉ።', '/plan', '/dashboard/plan', ARRAY['headline', 'lapsed_detail']::text[]),
  ('viewing.reminder_24h', 'in_app', 'en', 'viewings', 'Viewing tomorrow', 'Your viewing of {{listing_title}} is on {{when}}. Open the viewing to see the location and your notes.', '/viewings/{{entity_id}}', '/viewings/{{entity_id}}', ARRAY['listing_title', 'starts_at', 'when']::text[]),
  ('viewing.reminder_24h', 'in_app', 'am', 'viewings', 'ነገ ቀጠሮ አለዎት', 'የ{{listing_title}} ቀጠሮዎ {{when}} ነው። ቦታውንና ማስታወሻዎችዎን ለማየት ቀጠሮውን ይክፈቱ።', '/viewings/{{entity_id}}', '/viewings/{{entity_id}}', ARRAY['listing_title', 'starts_at', 'when']::text[]),
  ('viewing.reminder_1h', 'in_app', 'en', 'viewings', 'Viewing in one hour', 'Your viewing of {{listing_title}} starts at {{when}}. Open the viewing to find the location.', '/viewings/{{entity_id}}', '/viewings/{{entity_id}}', ARRAY['listing_title', 'starts_at', 'when']::text[]),
  ('viewing.reminder_1h', 'in_app', 'am', 'viewings', 'ቀጠሮው በአንድ ሰዓት ውስጥ ይጀምራል', 'የ{{listing_title}} ቀጠሮዎ {{when}} ይጀምራል። ቦታውን ለማግኘት ቀጠሮውን ይክፈቱ።', '/viewings/{{entity_id}}', '/viewings/{{entity_id}}', ARRAY['listing_title', 'starts_at', 'when']::text[]),
  ('viewing.outcome_due', 'in_app', 'en', 'viewings', 'Record how the viewing went', 'The viewing of {{listing_title}} on {{when}} has ended. Mark it as completed, or as a no-show if the visitor did not come.', '/viewings/{{entity_id}}', '/viewings/{{entity_id}}', ARRAY['listing_title', 'starts_at', 'when']::text[]),
  ('viewing.outcome_due', 'in_app', 'am', 'viewings', 'ቀጠሮው እንዴት እንደሄደ ይመዝግቡ', 'የ{{listing_title}} ቀጠሮ በ{{when}} አብቅቷል። እንደተጠናቀቀ ወይም ጎብኚው ካልመጣ እንዳልመጣ ምልክት ያድርጉ።', '/viewings/{{entity_id}}', '/viewings/{{entity_id}}', ARRAY['listing_title', 'starts_at', 'when']::text[]),
  ('viewing.requested', 'push', 'en', 'viewings', '{{sender_name}} · {{listing_title}}', 'Viewing requested{{from_when}}. Open it to confirm a time or propose others.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.requested', 'push', 'am', 'viewings', '{{sender_name}} · {{listing_title}}', 'የቀጠሮ ጥያቄ{{from_when}}። ሰዓት ለማረጋገጥ ወይም ሌላ ለመጠቆም ይክፈቱት።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.rescheduled', 'push', 'en', 'viewings', '{{sender_name}} · {{listing_title}}', 'New viewing times proposed{{from_when}}. Open it to confirm one.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.rescheduled', 'push', 'am', 'viewings', '{{sender_name}} · {{listing_title}}', 'አዲስ የቀጠሮ ሰዓቶች ቀርበዋል{{from_when}}። አንዱን ለማረጋገጥ ይክፈቱት።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.confirmed', 'push', 'en', 'viewings', '{{sender_name}} · {{listing_title}}', 'Viewing confirmed{{for_when}}. Open it to see the location.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.confirmed', 'push', 'am', 'viewings', '{{sender_name}} · {{listing_title}}', 'ቀጠሮ ተረጋግጧል{{for_when}}። ቦታውን ለማየት ይክፈቱት።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.declined', 'push', 'en', 'viewings', '{{sender_name}} · {{listing_title}}', 'Viewing declined. Open the conversation to propose another time.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.declined', 'push', 'am', 'viewings', '{{sender_name}} · {{listing_title}}', 'ቀጠሮው ውድቅ ተደርጓል። ሌላ ሰዓት ለመጠቆም ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.cancelled', 'push', 'en', 'viewings', '{{sender_name}} · {{listing_title}}', 'Viewing cancelled. Open the conversation to arrange another time.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.cancelled', 'push', 'am', 'viewings', '{{sender_name}} · {{listing_title}}', 'ቀጠሮው ተሰርዟል። ሌላ ሰዓት ለመስማማት ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.completed', 'push', 'en', 'viewings', '{{sender_name}} · {{listing_title}}', 'Viewing marked as completed. Open the conversation to continue.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.completed', 'push', 'am', 'viewings', '{{sender_name}} · {{listing_title}}', 'ቀጠሮው እንደተጠናቀቀ ተመዝግቧል። ለመቀጠል ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.no_show', 'push', 'en', 'viewings', '{{sender_name}} · {{listing_title}}', 'Viewing marked as a no-show. Open the conversation to continue.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.no_show', 'push', 'am', 'viewings', '{{sender_name}} · {{listing_title}}', 'ጎብኚው እንዳልመጣ ተመዝግቧል። ለመቀጠል ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.expired', 'push', 'en', 'viewings', '{{sender_name}} · {{listing_title}}', 'Viewing request expired because it was not answered in time. Open the conversation to ask again.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('viewing.expired', 'push', 'am', 'viewings', '{{sender_name}} · {{listing_title}}', 'የቀጠሮ ጥያቄው በጊዜው ምላሽ ስላላገኘ ጊዜው አልፏል። እንደገና ለመጠየቅ ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'starts_at', 'from_when', 'for_when']::text[]),
  ('offer.submitted', 'push', 'en', 'offers', '{{sender_name}} · {{listing_title}}', 'New offer{{amount_clause}}. Open it to accept, counter or decline.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.submitted', 'push', 'am', 'offers', '{{sender_name}} · {{listing_title}}', 'አዲስ ቅናሽ{{amount_clause}}። ለመቀበል፣ ተቃራኒ ቅናሽ ለማቅረብ ወይም ውድቅ ለማድረግ ይክፈቱት።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.countered', 'push', 'en', 'offers', '{{sender_name}} · {{listing_title}}', 'Counter-offer{{amount_clause}}. Open it to accept, counter or decline.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.countered', 'push', 'am', 'offers', '{{sender_name}} · {{listing_title}}', 'ተቃራኒ ቅናሽ{{amount_clause}}። ለመቀበል፣ ተቃራኒ ቅናሽ ለማቅረብ ወይም ውድቅ ለማድረግ ይክፈቱት።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.accepted', 'push', 'en', 'offers', '{{sender_name}} · {{listing_title}}', 'Offer{{amount_clause}} accepted. Open the conversation to agree the next step.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.accepted', 'push', 'am', 'offers', '{{sender_name}} · {{listing_title}}', 'ቅናሽ ተቀባይነት አግኝቷል{{amount_clause}}። የሚቀጥለውን ደረጃ ለመስማማት ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.declined', 'push', 'en', 'offers', '{{sender_name}} · {{listing_title}}', 'Offer declined. Open the conversation to continue.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.declined', 'push', 'am', 'offers', '{{sender_name}} · {{listing_title}}', 'ቅናሹ ውድቅ ተደርጓል። ለመቀጠል ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.withdrawn', 'push', 'en', 'offers', '{{sender_name}} · {{listing_title}}', 'Offer withdrawn. Open the conversation to continue.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.withdrawn', 'push', 'am', 'offers', '{{sender_name}} · {{listing_title}}', 'ቅናሹ ተመልሷል። ለመቀጠል ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.expired', 'push', 'en', 'offers', '{{sender_name}} · {{listing_title}}', 'Offer expired because it was not answered in time. Open the conversation to continue.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.expired', 'push', 'am', 'offers', '{{sender_name}} · {{listing_title}}', 'ቅናሹ በጊዜው ምላሽ ስላላገኘ ጊዜው አልፏል። ለመቀጠል ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.rescinded', 'push', 'en', 'offers', '{{sender_name}} · {{listing_title}}', 'Accepted offer withdrawn. Open the conversation to continue.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('offer.rescinded', 'push', 'am', 'offers', '{{sender_name}} · {{listing_title}}', 'ተቀባይነት ያገኘው ቅናሽ ተሰርዟል። ለመቀጠል ውይይቱን ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'amount', 'amount_clause']::text[]),
  ('message.new', 'push', 'en', 'messages', '{{sender_name}} · {{listing_title}}', '{{line}}', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'preview', 'photo', 'line']::text[]),
  ('message.new', 'push', 'am', 'messages', '{{sender_name}} · {{listing_title}}', '{{line}}', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['sender_name', 'listing_title', 'preview', 'photo', 'line']::text[]),
  ('message.digest', 'email', 'en', 'messages', 'You have {{total}} unread {{messages_word}} on Gezalink', 'These conversations are waiting for your reply:
{{thread_lines}}
Read and reply at the link below.', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['total', 'messages_word', 'thread_lines']::text[]),
  ('message.digest', 'email', 'am', 'messages', '{{total}} ያልተነበቡ መልእክቶች በGezalink ላይ ይጠብቁዎታል', 'ያልተነበቡ መልእክቶች አልዎት፦
{{thread_lines}}
ለማንበብና ለመመለስ ከታች ያለውን አገናኝ ይክፈቱ።', '/inbox/{{entity_id}}', '/inbox/{{entity_id}}', ARRAY['total', 'messages_word', 'thread_lines']::text[]),
  ('saved_search.alert', 'in_app', 'en', 'saved_search_alerts', 'New properties matching "{{search_name}}"', 'We found {{count_phrase}} that match your saved search. Open it to see them.', '/saved-searches', '/saved-searches', ARRAY['search_name', 'count', 'count_phrase']::text[]),
  ('saved_search.alert', 'in_app', 'am', 'saved_search_alerts', 'ከ"{{search_name}}" ጋር የሚጣጣሙ አዲስ ንብረቶች', 'ከተቀመጠው ፍለጋዎ ጋር የሚጣጣሙ {{count_phrase}} አግኝተናል። ለማየት ይክፈቱት።', '/saved-searches', '/saved-searches', ARRAY['search_name', 'count', 'count_phrase']::text[]);
-- END GENERATED SEED

-- 8. grants --------------------------------------------------------------------------------------------------------------------------
DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['_notification_pair_ok(text, text)', 'fn_notification_templates_guard()', '_notification_allowed(uuid, text, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  -- the check constraints call the pair function as the table's writer
  GRANT EXECUTE ON FUNCTION public._notification_pair_ok(text, text) TO authenticated;
  FOREACH f IN ARRAY ARRAY[
    '_notification_caller(boolean)', '_my_notification_preferences()', '_set_notification_preference(text, text, boolean)',
    '_set_notification_locale(text)', '_update_notification_template(text, text, text, text, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END
$grants$;
