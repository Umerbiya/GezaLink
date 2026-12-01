-- v2 S0.2, part 2 of 2: feature flags (docs/nov_30/implementation_plan/stage-0-foundations.md §S0.2).
--
-- One row per flag. `audience` narrows who a *enabled* flag is on for:
--   {}                          everyone
--   {"roles": ["super_admin"]}  actors holding one of these roles
--   {"profile_ids": ["<uuid>"]} these profiles
--   {"percent": 25}             a stable 25% of signed-in profiles (hash of flag key + profile id)
-- Several keys are OR-ed. Evaluation lives in packages/api/src/modules/admin/flags.ts.
--
-- Access: no grant to anon/authenticated. The only door for them is list_feature_flags()
-- (SECURITY DEFINER), which is what apps/api reaches through withUser(). Until the S6.1 admin
-- console exists, an operator toggles a flag with plain SQL as service_role:
--   UPDATE public.feature_flags SET enabled = true WHERE key = 'v2_moderation';

CREATE TABLE public.feature_flags (
  key         text        PRIMARY KEY,
  enabled     boolean     NOT NULL DEFAULT false,
  audience    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  description text        NOT NULL DEFAULT '',
  -- Soft reference to profiles.id, like audit_logs.actor_id. Null for an operator's SQL session.
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT feature_flags_key_format CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT feature_flags_audience_object CHECK (jsonb_typeof(audience) = 'object')
);

ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feature_flags FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.feature_flags TO service_role;

-- Stamp who/when on every write. `updated_by` is the signed-in caller when there is one; an
-- operator's SQL session has no auth.uid(), so an explicit `SET updated_by = …` is honoured there.
CREATE FUNCTION public._feature_flags_stamp() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN
    NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  ELSE
    NEW.updated_by := COALESCE(
      auth.uid(),
      CASE WHEN NEW.updated_by IS DISTINCT FROM OLD.updated_by THEN NEW.updated_by END
    );
  END IF;
  RETURN NEW;
END
$$;

-- Append-only audit trail. `audit_logs.entity_id` is a uuid and a flag key is text, so the
-- entity id is the md5 of the key (a stable uuid); the key itself is in `note` and in the snapshots.
CREATE FUNCTION public._feature_flags_audit() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text := COALESCE(NEW.key, OLD.key);
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.enabled = OLD.enabled
     AND NEW.audience = OLD.audience
     AND NEW.description = OLD.description THEN
    RETURN NULL;  -- a no-op write is not a change
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (
    'feature_flag_changed',
    'feature_flag',
    md5('feature_flag:' || v_key)::uuid,
    COALESCE(auth.uid(), NEW.updated_by),
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
    v_key
  );
  RETURN NULL;
END
$$;

-- The set-based door for non-service roles. Returns every flag; evaluation (audience) happens in
-- TypeScript, so the answer does not depend on who calls.
CREATE FUNCTION public.list_feature_flags() RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('key', key, 'enabled', enabled, 'audience', audience) ORDER BY key),
    '[]'::jsonb
  )
  FROM public.feature_flags
$$;

REVOKE ALL ON FUNCTION public.list_feature_flags() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_feature_flags() TO anon, authenticated, service_role;

-- The caller's role, for audience evaluation. `authenticated` has no grant on `profiles`, so a Prisma
-- read under withUser() fails with 42501 (the same reason list_cities() exists). Null for a guest, an
-- unknown profile or a soft-deleted one.
CREATE FUNCTION public.current_profile_role() RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role::text FROM public.profiles WHERE id = auth.uid() AND deleted_at IS NULL
$$;

REVOKE ALL ON FUNCTION public.current_profile_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_profile_role() TO anon, authenticated, service_role;

-- Seed: every v2 flag, off. ON CONFLICT so a re-run never flips a flag an operator has turned on.
-- Inserted before the triggers exist, so seeding is not twelve audit rows of noise.
INSERT INTO public.feature_flags (key, description) VALUES
  ('v2_admin_console',         'New admin console (S6.1) replaces the v1 staff dashboard.'),
  ('v2_listing_wizard',        'Self-serve listing wizard for owners, agents and agencies.'),
  ('v2_moderation',            'Pre-publication moderation queue for new and edited listings.'),
  ('v2_verification',          'Lister and listing verification, and the trust badges they unlock.'),
  ('v2_billing',               'Catalog, orders and manual payments are visible.'),
  ('v2_boosts',                'Listing boosts are on sale.'),
  ('v2_subscriptions',         'Agent and agency subscription plans are on sale.'),
  ('v2_messaging',             'In-app chat between a seeker and a lister.'),
  ('v2_offers',                'Offers on a listing (v2 negotiation flow).'),
  ('v2_viewings',              'Viewing requests and scheduling.'),
  ('v2_phone_reveal',          'Gated phone-number reveal for listers.'),
  ('v1_partner_sunset_notice', 'Show the partner-app sunset notice to brokers.')
ON CONFLICT (key) DO NOTHING;

CREATE TRIGGER trg_feature_flags_stamp
  BEFORE INSERT OR UPDATE ON public.feature_flags
  FOR EACH ROW EXECUTE FUNCTION public._feature_flags_stamp();

CREATE TRIGGER trg_feature_flags_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.feature_flags
  FOR EACH ROW EXECUTE FUNCTION public._feature_flags_audit();
