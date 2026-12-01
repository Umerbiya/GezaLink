-- v2 S3.1: the listing lifecycle service's database half.
--
-- A TypeScript module service runs under `withUser` as the `authenticated` role (decision R6), and until now that role
-- held no grant on a single listing table (the listing writes all went through SECURITY DEFINER `owner_*` RPCs). This
-- migration gives the service exactly what it needs and nothing more:
--
--   RLS decides WHICH ROWS    the lister's own rows, plus read for admin and moderator (S3.3 reads the queue).
--   Column grants decide WHAT  content columns only. status, published_at, ranked_at, expires_at, activated_at,
--                              last_renewed_at, rejection_reason, archived_at, deleted_at and show_map are not
--                              writable by `authenticated` at all: the lifecycle columns move through the door below,
--                              and show_map stays an administrative decision.
--   The guard decides WHICH    `_move_listing` is the only function `authenticated` can run that sets
--   STATUS MOVES              `gezalink.transition`, and `fn_guard_status_transition` still checks every edge.
--
-- Authorization stays in TypeScript (`assertCan` against PERMISSION_MATRIX). The doors repeat only what is cheap to repeat:
-- the caller is signed in, the row is theirs or the caller is staff, and a lister cannot take a staff edge (approve, reject,
-- remove, apply a revision). Finance may take the single pending_payment -> pending_review edge a payment confirmation drives.
--
-- Also here: `current_actor()` (closes the S0.3 gap that `loadActor` cannot run under `withUser`), `listing_revisions`
-- with its own status door, and the price-history trigger (every writer, not only the ones that remember to insert).

-- 1. current_actor() --------------------------------------------------------------------------------------------------------------
-- `authenticated` has no grant on `profiles`, so the actor of a request is read through a SECURITY DEFINER function that
-- returns only the caller's own row (the same shape as `current_profile_role()`).
CREATE OR REPLACE FUNCTION public.current_actor()
 RETURNS TABLE(id uuid, role text, status text, deleted_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.role::text, p.status::text, p.deleted_at FROM public.profiles p WHERE p.id = auth.uid()
$function$;

REVOKE ALL ON FUNCTION public.current_actor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_actor() TO authenticated, service_role;

-- 2. listing_revisions ------------------------------------------------------------------------------------------------------------
-- A material edit to a live listing (spec listing-lifecycle §1) is a pending row here; the listing keeps showing its old
-- content until a moderator applies it. `changes` is {"listing": {...}, "metadata": {...}}, the same field names as the
-- columns, and `reasons` says why it was material (price_change, purpose, property_type, location).
CREATE TYPE "ListingRevisionStatus" AS ENUM ('pending', 'applied', 'rejected', 'withdrawn');

CREATE TABLE public.listing_revisions (
  id           uuid                    NOT NULL DEFAULT gen_random_uuid(),
  listing_id   uuid                    NOT NULL,
  requested_by uuid                    NOT NULL,
  changes      jsonb                   NOT NULL,
  reasons      text[]                  NOT NULL,
  status       "ListingRevisionStatus" NOT NULL DEFAULT 'pending',
  reviewed_by  uuid,
  reviewed_at  timestamptz,
  reason_code  text,
  note         text,
  created_at   timestamptz             NOT NULL DEFAULT now(),
  updated_at   timestamptz             NOT NULL DEFAULT now(),
  CONSTRAINT listing_revisions_pkey PRIMARY KEY (id),
  CONSTRAINT listing_revisions_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT listing_revisions_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT listing_revisions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT listing_revisions_reason_format CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT listing_revisions_reasons_present CHECK (cardinality(reasons) > 0)
);
-- one open revision per listing: a second edit replaces the first (superseded as `withdrawn`) rather than queueing behind it
CREATE UNIQUE INDEX listing_revisions_one_pending_key ON public.listing_revisions (listing_id) WHERE status = 'pending';
CREATE INDEX listing_revisions_status_created_at_idx ON public.listing_revisions (status, created_at);
ALTER TABLE public.listing_revisions ENABLE ROW LEVEL SECURITY;
-- every table is reachable by the privileged role the portal and the crons connect as (RLS is bypassed by it, so the table is
-- closed to anon, and to authenticated except for the grants in section 6)
GRANT ALL ON public.listing_revisions TO service_role;

-- 3. the revision status door and its guard ---------------------------------------------------------------------------------------
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('listing_revision', 'pending', 'applied'),
  ('listing_revision', 'pending', 'rejected'),
  ('listing_revision', 'pending', 'withdrawn');
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('listing_revision', 'enforce');

CREATE TRIGGER trg_listing_revision_transition_guard
  BEFORE UPDATE OF status ON public.listing_revisions
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('listing_revision', 'status');

CREATE OR REPLACE FUNCTION public._move_revision(
  p_id uuid, p_to "ListingRevisionStatus", p_from "ListingRevisionStatus" DEFAULT NULL,
  p_reason_code text DEFAULT NULL, p_note text DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_cur   public."ListingRevisionStatus";
  v_owner uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT r.status, l.owner_id INTO v_cur, v_owner
    FROM public.listing_revisions r JOIN public.listings l ON l.id = r.listing_id
   WHERE r.id = p_id FOR UPDATE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'revision_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- the lister may take their own edit back; applying or rejecting it is the moderator's (spec §1)
  IF coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator')
     AND (v_owner <> v_uid OR p_to <> 'withdrawn') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'listing_revision', true);
  UPDATE public.listing_revisions
     SET status = p_to,
         reviewed_by = CASE WHEN p_to IN ('applied', 'rejected') THEN v_uid ELSE reviewed_by END,
         reviewed_at = CASE WHEN p_to IN ('applied', 'rejected') THEN now() ELSE reviewed_at END,
         reason_code = p_reason_code,
         note = p_note,
         updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$function$;

REVOKE ALL ON FUNCTION public._move_revision(uuid, "ListingRevisionStatus", "ListingRevisionStatus", text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._move_revision(uuid, "ListingRevisionStatus", "ListingRevisionStatus", text, text) TO authenticated, service_role;

-- 3b. what a moderator last approved ---------------------------------------------------------------------------------------------
-- "Renew after expiry skips re-review if the content is unchanged" (spec §1) needs to know whether it is. `reviewed_hash`
-- is a hash of the reviewable content (text, type, purpose, location; not the price, which has its own history, and not the
-- photos) taken when a moderator approved it, and again when a revision is applied. The lister cannot write it.
ALTER TABLE public.listings ADD COLUMN reviewed_hash text;

CREATE OR REPLACE FUNCTION public._listing_content_hash(l public.listings)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT md5(concat_ws('|', l.title, coalesce(l.description, ''), l.property_type::text, l.purpose::text, l.sub_city_id::text,
                       coalesce(l.neighborhood, ''), coalesce(l.lat::text, ''), coalesce(l.lng::text, '')))
$function$;

-- every listing that has ever been live starts with its current content as the reviewed one
UPDATE public.listings l SET reviewed_hash = public._listing_content_hash(l)
 WHERE l.status IN ('active', 'paused', 'under_offer', 'expired', 'rented', 'sold');

-- staff-only: a moderator applying a revision has approved the new content
CREATE OR REPLACE FUNCTION public._stamp_listing_review(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  UPDATE public.listings l SET reviewed_hash = public._listing_content_hash(l) WHERE l.id = p_id;
END
$function$;
REVOKE ALL ON FUNCTION public._stamp_listing_review(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._stamp_listing_review(uuid) TO authenticated, service_role;

-- "the account type stays null until the first listing" (roles-and-permissions §1): `profiles` is not writable by `authenticated`
CREATE OR REPLACE FUNCTION public.ensure_lister_account()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.profiles SET account_type = 'individual'
   WHERE id = auth.uid() AND role = 'user' AND account_type IS NULL AND deleted_at IS NULL
$function$;
REVOKE ALL ON FUNCTION public.ensure_lister_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_lister_account() TO authenticated, service_role;

-- 4. the listing door -------------------------------------------------------------------------------------------------------------
-- The service-role door `_transition_listing` (cron, the legacy RPCs) is unchanged. This one is the one `authenticated` may
-- run, and it writes the side-effect columns of the spec's transition table in the same statement as the status:
--
--   to active from pending_review | expired   published_at (first publish only), ranked_at, activated_at, expires_at
--   to active from expired                    also last_renewed_at
--   to rejected | removed                     rejection_reason = p_reason
--   from rejected                             rejection_reason cleared (the lister has acted on it)
--   to archived                               archived_at and deleted_at (the lister deleted it)
--
-- Moderation moves leave an audit row (listing_approved / listing_rejected / listing_removed).
CREATE OR REPLACE FUNCTION public._move_listing(
  p_id uuid, p_to "ListingStatus", p_from "ListingStatus" DEFAULT NULL,
  p_expires_at timestamptz DEFAULT NULL, p_reason text DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_cur   public."ListingStatus";
  v_owner uuid;
  v_live  boolean;
  v_role  text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.status, l.owner_id INTO v_cur, v_owner FROM public.listings l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Who may take which edge (spec §1, "Actor"). The matrix in TypeScript is the authority; this is the second wall, so that a
  -- lister cannot approve, reject or remove their own listing even with a SQL foothold. Admin and moderator take every edge;
  -- the lister takes their own listing's edges except those three; finance takes only the one a payment confirmation drives.
  v_role := coalesce(public.current_profile_role(), '');
  IF v_role NOT IN ('admin', 'moderator') THEN
    IF v_role = 'finance' THEN
      IF NOT (v_cur = 'pending_payment' AND p_to = 'pending_review') THEN RAISE EXCEPTION 'forbidden'; END IF;
    ELSIF v_owner <> v_uid
          OR p_to IN ('removed', 'rejected')
          OR (p_to = 'active' AND v_cur = 'pending_review') THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;

  v_live := p_to = 'active' AND v_cur IN ('pending_review', 'expired');

  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET
    status           = p_to,
    published_at     = CASE WHEN v_live THEN coalesce(published_at, now()) ELSE published_at END,
    ranked_at        = CASE WHEN v_live THEN now() ELSE ranked_at END,
    activated_at     = CASE WHEN v_live THEN now() ELSE activated_at END,
    expires_at       = CASE WHEN v_live THEN coalesce(p_expires_at, expires_at) ELSE expires_at END,
    last_renewed_at  = CASE WHEN v_live AND v_cur = 'expired' THEN now() ELSE last_renewed_at END,
    rejection_reason = CASE WHEN p_to IN ('rejected', 'removed') THEN p_reason
                            WHEN v_cur = 'rejected' THEN NULL
                            ELSE rejection_reason END,
    archived_at      = CASE WHEN p_to = 'archived' THEN now() ELSE archived_at END,
    deleted_at       = CASE WHEN p_to = 'archived' THEN coalesce(deleted_at, now()) ELSE deleted_at END,
    updated_at       = now()
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  -- approval is the moment the content became the reviewed content
  IF v_live AND v_cur = 'pending_review' THEN
    UPDATE public.listings l SET reviewed_hash = public._listing_content_hash(l) WHERE l.id = p_id;
  END IF;

  IF p_to IN ('rejected', 'removed') OR (p_to = 'active' AND v_cur = 'pending_review') THEN
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    VALUES (
      CASE p_to WHEN 'active' THEN 'listing_approved' WHEN 'rejected' THEN 'listing_rejected' ELSE 'listing_removed' END,
      'listing', p_id, v_uid,
      jsonb_build_object('status', v_cur), jsonb_build_object('status', p_to), p_reason);
  END IF;
  RETURN true;
END
$function$;

REVOKE ALL ON FUNCTION public._move_listing(uuid, "ListingStatus", "ListingStatus", timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._move_listing(uuid, "ListingStatus", "ListingStatus", timestamptz, text) TO authenticated, service_role;

-- 5. price history on every writer ------------------------------------------------------------------------------------------------
-- A price the market never saw is not a price change: a draft, a listing in review and a rejected one that was never
-- published are edited freely and leave no history, or a listing corrected before publication would carry a "price reduced"
-- badge from its first day. Every other price change is recorded here, whoever wrote it (the TS service, a legacy RPC,
-- an admin tool, psql), which is why this is a trigger and not a line in the service.
CREATE OR REPLACE FUNCTION public.fn_listing_price_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.published_at IS NULL AND OLD.status IN ('draft', 'pending_payment', 'pending_review', 'rejected') THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.listing_price_history (listing_id, old_price, new_price, changed_by)
  VALUES (NEW.id, OLD.price, NEW.price, auth.uid());
  RETURN NULL;
END
$function$;

CREATE TRIGGER trg_listing_price_history
  AFTER UPDATE OF price ON public.listings
  FOR EACH ROW WHEN (OLD.price IS DISTINCT FROM NEW.price)
  EXECUTE FUNCTION public.fn_listing_price_history();

-- the legacy RPC wrote the row itself; the trigger does it now (a second row would be a duplicate the badge counts twice)
-- (body identical to the S2.3 version except for the removed INSERT INTO listing_price_history)
CREATE OR REPLACE FUNCTION public.owner_update_listing(p_id uuid, p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner            uuid;
  v_status           public."ListingStatus";
  v_new              public."ListingStatus";
  begin
  select owner_id, status
    into v_owner, v_status
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if not public._profile_active(auth.uid()) then
    raise exception 'account_suspended';
  end if;
  if v_status not in ('draft', 'pending_review', 'active', 'paused', 'rejected') then
    raise exception 'invalid_status';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;

  -- v2: a live listing stays live while an edit waits for review (spec listing-lifecycle §1, listing_revisions, S3.1), so an
  -- edit no longer moves the status. v1 sent an edited active listing back to review.
  v_new := v_status;

  update public.listings set
    title                = trim(p_title),
    description          = nullif(trim(coalesce(p_description, '')), ''),
    price                = p_price,
    property_type        = p_property_type::public."PropertyType",
    purpose              = p_purpose::public."ListingPurpose",
    sub_city_id          = p_sub_city_id,
    is_negotiable        = coalesce(p_is_negotiable, false),
    construction_status  = coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    lat                  = p_lat,
    lng                  = p_lng,

    updated_at           = now()
  where id = p_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    p_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  )
  on conflict (id) do update set
    bedrooms              = excluded.bedrooms,
    bathrooms             = excluded.bathrooms,
    kitchens              = excluded.kitchens,
    area_sqm              = excluded.area_sqm,
    floor_count           = excluded.floor_count,
    is_furnished          = excluded.is_furnished,
    woreda                = excluded.woreda,
    nearby_schools        = excluded.nearby_schools,
    nearby_hospitals      = excluded.nearby_hospitals,
    nearby_markets        = excluded.nearby_markets,
    has_parking           = excluded.has_parking,
    has_generator         = excluded.has_generator,
    has_water_tank        = excluded.has_water_tank,
    has_elevator          = excluded.has_elevator,
    has_security_guard    = excluded.has_security_guard,
    has_balcony_terrace   = excluded.has_balcony_terrace,
    updated_at            = now();

  return public._legacy_listing_status(v_new);
end;
$function$;

-- 6. grants and policies for the service ------------------------------------------------------------------------------------------
-- Staff read: admin and moderator see every listing (S3.3 reads the queue under these); finance sees only those awaiting payment.
-- The columns granted for UPDATE are the lister's content columns; `status` and `show_map` are not among them. They are
-- granted for INSERT only because Prisma writes every column default explicitly, and the insert policy pins them
-- (`status = 'draft'`, `show_map = false`), so a new listing cannot start anywhere but at the start.

-- listings
GRANT SELECT ON public.listings TO authenticated;
GRANT INSERT (id, title, description, price, property_type, purpose, sub_city_id, owner_id, lat, lng, neighborhood,
              agent_display_name, is_negotiable, construction_status, status, show_map, created_at, updated_at)
  ON public.listings TO authenticated;
GRANT UPDATE (title, description, price, property_type, purpose, sub_city_id, lat, lng, neighborhood,
              agent_display_name, is_negotiable, construction_status, updated_at)
  ON public.listings TO authenticated;
-- Finance reads only the listings that are waiting for a payment (to match a receipt to the listing it pays for, and to confirm it).
CREATE POLICY listings_select ON public.listings FOR SELECT TO authenticated
  USING (owner_id = auth.uid()
         OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator')
         OR (public.current_profile_role() = 'finance' AND status = 'pending_payment'));
CREATE POLICY listings_insert_own ON public.listings FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid() AND status = 'draft' AND show_map = false AND deleted_at IS NULL);
CREATE POLICY listings_update ON public.listings FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator'))
  WITH CHECK (owner_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator'));

-- property_metadata (keyed by the listing id)
GRANT SELECT, INSERT, UPDATE ON public.property_metadata TO authenticated;
CREATE POLICY property_metadata_select ON public.property_metadata FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = property_metadata.id));
CREATE POLICY property_metadata_insert ON public.property_metadata FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = property_metadata.id AND l.owner_id = auth.uid()));
CREATE POLICY property_metadata_update ON public.property_metadata FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = property_metadata.id
                  AND (l.owner_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = property_metadata.id
                  AND (l.owner_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator'))));

-- listing_media: the lister writes, staff read. A row's status and provider are what the upload flow sets, so the lister
-- cannot mark a pending video ready; the media routes and the reconcile cron do that as service_role.
GRANT SELECT, DELETE ON public.listing_media TO authenticated;
GRANT INSERT (id, listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order,
              uploaded_by_id, media_type, provider, status, size_bytes, created_at)
  ON public.listing_media TO authenticated;
GRANT UPDATE (is_primary, sort_order) ON public.listing_media TO authenticated;
CREATE POLICY listing_media_select ON public.listing_media FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_media.listing_id));
CREATE POLICY listing_media_insert ON public.listing_media FOR INSERT TO authenticated
  WITH CHECK (uploaded_by_id = auth.uid()
              AND EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_media.listing_id AND l.owner_id = auth.uid()));
CREATE POLICY listing_media_update ON public.listing_media FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_media.listing_id AND l.owner_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_media.listing_id AND l.owner_id = auth.uid()));
CREATE POLICY listing_media_delete ON public.listing_media FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_media.listing_id AND l.owner_id = auth.uid()));

-- listing_price_history: read only. The trigger writes it.
GRANT SELECT ON public.listing_price_history TO authenticated;
CREATE POLICY listing_price_history_select ON public.listing_price_history FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_price_history.listing_id));

-- listing_revisions: the lister proposes (insert), staff and the lister read; the status door moves it.
GRANT SELECT ON public.listing_revisions TO authenticated;
GRANT INSERT (id, listing_id, requested_by, changes, reasons) ON public.listing_revisions TO authenticated;
CREATE POLICY listing_revisions_select ON public.listing_revisions FOR SELECT TO authenticated
  USING (requested_by = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator')
         OR EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_revisions.listing_id AND l.owner_id = auth.uid()));
CREATE POLICY listing_revisions_insert ON public.listing_revisions FOR INSERT TO authenticated
  WITH CHECK (requested_by = auth.uid()
              AND EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_revisions.listing_id AND l.owner_id = auth.uid()));

-- verifications: a user reads their own rows (the submit gate asks whether the phone is verified); staff read all.
GRANT SELECT ON public.verifications TO authenticated;
CREATE POLICY verifications_select ON public.verifications FOR SELECT TO authenticated
  USING (profile_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator'));

-- sub_cities and cities are read through the existing list_* functions; the service validates a sub-city id with this.
CREATE OR REPLACE FUNCTION public.sub_city_exists(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.sub_cities WHERE id = p_id)
$function$;
REVOKE ALL ON FUNCTION public.sub_city_exists(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sub_city_exists(uuid) TO authenticated, service_role;
