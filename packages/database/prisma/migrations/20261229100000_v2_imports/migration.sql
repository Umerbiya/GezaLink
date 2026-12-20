-- Agent inventory import, Phase 1 (docs/imports/phase_0_spike.md): an Admin brings an agency account's listings and media in as DRAFTS.
--
-- What an import is, and is not. The listings it makes are owned by the selected agency account (never by the Admin), they are `draft`,
-- and nothing here submits, bills, boosts, reviews or publishes one: the agency submits through the normal workflow, so moderation, the
-- entitlement gate and the posting fee all apply exactly as for a listing the agency typed itself. Nothing missing from a later sheet is
-- ever changed. Everything is behind the flag `v2_imports` (OFF) and the matrix key `import.manage` (Admin only).
--
--   1. the flag `v2_imports`.
--   2. enums and the four tables `import_batches`, `import_rows`, `import_media`, `import_events`. No application role reads or writes them:
--      every read and write is a staff-only SECURITY DEFINER function that starts with `_require_staff(admin)` (reads) or `_import_actor()`
--      (writes: an ACTIVE admin).
--   3. the columns the rest of the platform sees: `listings.external_ref` (the agency's own reference, unique per owner, case-insensitive),
--      `import_batch_id`, `imported_by_id`, `imported_at`, `import_content_hash`; `listing_media.content_sha256` and `import_media_id`.
--      `authenticated` already holds table-level SELECT on both tables, so it can read them where row security shows it the row: the
--      account that owns a listing (its own reference), and staff. No other role or row is exposed, and no existing read changes.
--   4. three guard entities, all `enforce`: `import_batch`, `import_row`, `import_media`. A status moves only through its door.
--   5. the doors: create a batch, move it (confirm / cancel / finish), save the sheet's rows (classified here, in SQL, by the same function
--      the commit re-runs), decide a review-required row, commit one row (idempotent on the row id), fail a row, declare / upload / verify /
--      discard / attach a media file, roll a batch back. Every door writes an `import_events` row and the batch-level ones an audit row.
--   6. the reads: the batch list, one batch, a page of rows with their media.
--
-- Reconciliation (one outcome per row): `new`, `updated`, `unchanged`, `skipped`, `review_required`, and `failed` (a row whose data is invalid
-- or whose commit failed). A row is matched to a listing by (owner, lower(external_ref)) and only a listing that an import made. It is
-- `updated` only when the listing is still a `draft` or `rejected` one that nobody touched since the import wrote it (`updated_at` equals
-- `imported_at`, and so does its metadata's); an edited, live, in-review, paused or closed listing is `review_required` and nothing is
-- written. A sheet row that matches the content the last import wrote (`import_content_hash`) is `unchanged`.
--
-- The multilingual limitation: a listing has one `title` and one `description`, so the door writes the COMBINED text the caller computed and
-- keeps the English and Amharic fields apart in `import_rows.content` (`i18n`). That is temporary, not the architecture (see the Phase 0 doc).

-- 1. the flag ------------------------------------------------------------------------------------------------------------------------
INSERT INTO public.feature_flags (key, enabled, audience, description)
VALUES ('v2_imports', false, '{}'::jsonb, 'Admin import of an agency''s listings and media as drafts (Imports console).')
ON CONFLICT (key) DO NOTHING;

-- 2. enums and tables ----------------------------------------------------------------------------------------------------------------
CREATE TYPE "ImportBatchStatus" AS ENUM ('draft', 'committing', 'committed', 'cancelled', 'rolled_back');
CREATE TYPE "ImportRowPlan"     AS ENUM ('new', 'updated', 'unchanged', 'skipped', 'review_required');
CREATE TYPE "ImportRowState"    AS ENUM ('staged', 'committed', 'failed');
CREATE TYPE "ImportMediaState"  AS ENUM ('declared', 'uploaded', 'verified', 'rejected', 'attached', 'discarded');

-- `owner_id` is the account the listings belong to. `source_kind` says what kind of account that is (only `agency` is accepted today:
-- `_import_subject_eligible` is the one place that learns another kind) and `origin` how the data arrived (`admin_upload` today).
CREATE TABLE public.import_batches (
  id              uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        uuid                 NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  source_kind     text                 NOT NULL DEFAULT 'agency',
  origin          text                 NOT NULL DEFAULT 'admin_upload',
  label           text,
  file_name       text,
  sheet_sha256    text,
  status          "ImportBatchStatus"  NOT NULL DEFAULT 'draft',
  created_by      uuid                 NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  confirmed_by    uuid                 REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  confirmed_at    timestamptz,
  committed_at    timestamptz,
  cancelled_at    timestamptz,
  rolled_back_at  timestamptz,
  rollback_summary jsonb,
  note            text,
  created_at      timestamptz          NOT NULL DEFAULT clock_timestamp(),
  updated_at      timestamptz          NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT import_batches_source_kind CHECK (source_kind ~ '^[a-z][a-z_]{0,29}$'),
  CONSTRAINT import_batches_origin CHECK (origin ~ '^[a-z][a-z_]{0,29}$'),
  CONSTRAINT import_batches_label_length CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 120),
  CONSTRAINT import_batches_file_name_length CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  CONSTRAINT import_batches_sheet_sha256 CHECK (sheet_sha256 IS NULL OR sheet_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT import_batches_note_length CHECK (note IS NULL OR char_length(note) <= 500)
);
COMMENT ON TABLE public.import_batches IS 'One admin import of one account''s listings (Phase 1 of the agent inventory import). Written only by the _import_* doors under the guard entity `import_batch`; no application role reads it directly.';
CREATE INDEX import_batches_owner_id_created_at_idx ON public.import_batches (owner_id, created_at DESC);
CREATE INDEX import_batches_status_idx ON public.import_batches (status) WHERE status IN ('draft', 'committing');

CREATE TABLE public.import_rows (
  id               uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id         uuid             NOT NULL REFERENCES public.import_batches (id) ON UPDATE CASCADE ON DELETE CASCADE,
  row_number       integer          NOT NULL,
  external_ref     text             NOT NULL,
  -- the sheet's fields as normalized by the caller: the listing columns, the metadata columns, and `i18n` (the English and Amharic text apart)
  content          jsonb            NOT NULL,
  content_hash     text             NOT NULL,
  plan             "ImportRowPlan",
  plan_reason      text,
  plan_listing_id  uuid             REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE SET NULL,
  errors           jsonb            NOT NULL DEFAULT '[]'::jsonb,
  warnings         jsonb            NOT NULL DEFAULT '[]'::jsonb,
  state            "ImportRowState" NOT NULL DEFAULT 'staged',
  -- the listing this row created or updated; what was written (the content as applied)
  listing_id       uuid             REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE SET NULL,
  applied          jsonb,
  error_code       text,
  error_detail     text,
  attempts         integer          NOT NULL DEFAULT 0,
  decision         text,
  decided_by       uuid             REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  decided_at       timestamptz,
  committed_at     timestamptz,
  created_at       timestamptz      NOT NULL DEFAULT clock_timestamp(),
  updated_at       timestamptz      NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT import_rows_row_number CHECK (row_number >= 1),
  CONSTRAINT import_rows_external_ref CHECK (btrim(external_ref) = external_ref AND char_length(external_ref) BETWEEN 1 AND 100),
  CONSTRAINT import_rows_content_object CHECK (jsonb_typeof(content) = 'object'),
  CONSTRAINT import_rows_content_hash CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT import_rows_errors_array CHECK (jsonb_typeof(errors) = 'array' AND jsonb_typeof(warnings) = 'array'),
  CONSTRAINT import_rows_decision CHECK (decision IS NULL OR decision IN ('apply', 'skip')),
  CONSTRAINT import_rows_error_code CHECK (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT import_rows_error_detail_length CHECK (error_detail IS NULL OR char_length(error_detail) <= 500),
  CONSTRAINT import_rows_attempts CHECK (attempts >= 0),
  -- a committed row names its listing unless the sheet matched nothing to write (unchanged still names the listing it matched)
  CONSTRAINT import_rows_committed_listing CHECK (state <> 'committed' OR coalesce(plan IN ('new', 'updated', 'unchanged'), false)),
  CONSTRAINT import_rows_failed_code CHECK (state <> 'failed' OR error_code IS NOT NULL)
);
CREATE UNIQUE INDEX import_rows_batch_id_row_number_key ON public.import_rows (batch_id, row_number);
CREATE INDEX import_rows_batch_id_state_idx ON public.import_rows (batch_id, state);
CREATE INDEX import_rows_batch_id_plan_idx ON public.import_rows (batch_id, plan);
CREATE INDEX import_rows_batch_id_ref_idx ON public.import_rows (batch_id, lower(external_ref));
CREATE INDEX import_rows_listing_id_idx ON public.import_rows (listing_id) WHERE listing_id IS NOT NULL;

-- A file of a row. `staging_key` is in the PRIVATE bucket under `imports/<batch>/` (that prefix is not public, so `bucketForKey` keeps it
-- private); the destination key is derived from the listing and this row's id, so a retried copy overwrites the same object.
CREATE TABLE public.import_media (
  id               uuid               PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id         uuid               NOT NULL REFERENCES public.import_batches (id) ON UPDATE CASCADE ON DELETE CASCADE,
  row_id           uuid               NOT NULL REFERENCES public.import_rows (id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind             "MediaType"        NOT NULL,
  file_name        text               NOT NULL,
  ext              text               NOT NULL,
  content_type     text               NOT NULL,
  position         integer            NOT NULL DEFAULT 0,
  is_cover         boolean            NOT NULL DEFAULT false,
  state            "ImportMediaState" NOT NULL DEFAULT 'declared',
  staging_key      text               NOT NULL,
  declared_bytes   bigint             NOT NULL,
  upload_id        text,
  size_bytes       bigint,
  sha256           text,
  phash            text,
  width            integer,
  height           integer,
  is_blank         boolean,
  container        text,
  checked_at      timestamptz,
  final_key        text,
  listing_media_id uuid,
  attached_at      timestamptz,
  error_code       text,
  created_at       timestamptz        NOT NULL DEFAULT clock_timestamp(),
  updated_at       timestamptz        NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT import_media_file_name CHECK (char_length(file_name) BETWEEN 1 AND 200 AND file_name !~ '[[:cntrl:]]'),
  CONSTRAINT import_media_ext CHECK (ext IN ('jpg', 'png', 'webp', 'mp4', 'webm')),
  CONSTRAINT import_media_content_type CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm')),
  CONSTRAINT import_media_kind_matches_type CHECK ((kind = 'image') = (content_type LIKE 'image/%')),
  CONSTRAINT import_media_position CHECK (position BETWEEN 0 AND 999),
  CONSTRAINT import_media_cover_is_photo CHECK (NOT is_cover OR kind = 'image'),
  CONSTRAINT import_media_staging_key CHECK (staging_key = 'imports/' || batch_id::text || '/' || id::text || '.' || ext),
  CONSTRAINT import_media_declared_bytes CHECK (declared_bytes > 0),
  CONSTRAINT import_media_sha256 CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT import_media_phash CHECK (phash IS NULL OR phash ~ '^[0-9a-f]{16}$'),
  CONSTRAINT import_media_error_code CHECK (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT import_media_verified_facts CHECK (state NOT IN ('verified', 'attached') OR (sha256 IS NOT NULL AND size_bytes IS NOT NULL AND checked_at IS NOT NULL)),
  CONSTRAINT import_media_rejected_code CHECK (state <> 'rejected' OR error_code IS NOT NULL)
);
CREATE UNIQUE INDEX import_media_staging_key_key ON public.import_media (staging_key);
CREATE UNIQUE INDEX import_media_row_position_key ON public.import_media (row_id, position) WHERE state <> 'discarded';
CREATE UNIQUE INDEX import_media_row_file_key ON public.import_media (row_id, lower(file_name)) WHERE state <> 'discarded';
CREATE UNIQUE INDEX import_media_row_one_cover_key ON public.import_media (row_id) WHERE is_cover AND state <> 'discarded';
CREATE UNIQUE INDEX import_media_row_one_video_key ON public.import_media (row_id) WHERE kind = 'video' AND state <> 'discarded';
CREATE UNIQUE INDEX import_media_listing_media_id_key ON public.import_media (listing_media_id) WHERE listing_media_id IS NOT NULL;
CREATE INDEX import_media_batch_id_state_idx ON public.import_media (batch_id, state);

CREATE TABLE public.import_events (
  id        uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id  uuid        NOT NULL REFERENCES public.import_batches (id) ON UPDATE CASCADE ON DELETE CASCADE,
  row_id    uuid,
  media_id  uuid,
  actor_id  uuid        REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  kind      text        NOT NULL,
  detail    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT import_events_kind CHECK (kind ~ '^[a-z][a-z0-9_]*$')
);
CREATE INDEX import_events_batch_id_at_idx ON public.import_events (batch_id, at);

ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_rows    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_media   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_events  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_batches, public.import_rows, public.import_media, public.import_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.import_batches, public.import_rows, public.import_media, public.import_events TO service_role;

-- 3. what the rest of the platform sees ----------------------------------------------------------------------------------------------
-- Nothing is granted here. `authenticated` has table-level SELECT on both tables (row security decides the rows: the owner of a listing and
-- staff), and column-level INSERT / UPDATE only on the columns its own writers use, which these are not: only the doors write them.
ALTER TABLE public.listings
  ADD COLUMN external_ref        text,
  ADD COLUMN import_batch_id     uuid REFERENCES public.import_batches (id) ON UPDATE CASCADE ON DELETE SET NULL,
  ADD COLUMN imported_by_id      uuid REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  ADD COLUMN imported_at         timestamptz,
  ADD COLUMN import_content_hash text,
  ADD CONSTRAINT listings_external_ref_shape CHECK (external_ref IS NULL OR (btrim(external_ref) = external_ref AND char_length(external_ref) BETWEEN 1 AND 100)),
  ADD CONSTRAINT listings_import_hash_shape CHECK (import_content_hash IS NULL OR import_content_hash ~ '^[0-9a-f]{64}$');
-- One listing per (owner, reference), whatever its status, so an import can never make a second listing for a reference.
CREATE UNIQUE INDEX listings_owner_external_ref_key ON public.listings (owner_id, lower(external_ref)) WHERE external_ref IS NOT NULL;
CREATE INDEX listings_import_batch_id_idx ON public.listings (import_batch_id) WHERE import_batch_id IS NOT NULL;

ALTER TABLE public.listing_media
  ADD COLUMN content_sha256   text,
  ADD COLUMN import_media_id  uuid REFERENCES public.import_media (id) ON UPDATE CASCADE ON DELETE SET NULL,
  ADD CONSTRAINT listing_media_content_sha256 CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$');
-- The same bytes are never attached twice to one listing, and one staged file is attached at most once.
CREATE UNIQUE INDEX listing_media_listing_sha256_key ON public.listing_media (listing_id, content_sha256) WHERE content_sha256 IS NOT NULL;
CREATE UNIQUE INDEX listing_media_import_media_id_key ON public.listing_media (import_media_id) WHERE import_media_id IS NOT NULL;
ALTER TABLE public.import_media
  ADD CONSTRAINT import_media_listing_media_id_fkey FOREIGN KEY (listing_media_id) REFERENCES public.listing_media (id) ON UPDATE CASCADE ON DELETE SET NULL;

-- 4. the guard entities --------------------------------------------------------------------------------------------------------------
-- import_batch: draft -> committing (confirm) | cancelled; committing -> committed; committed -> committing (retry what failed) | rolled_back.
--   cancelled and rolled_back are terminal.
-- import_row: staged -> committed | failed; failed -> committed (retry) | staged (the sheet was corrected and saved again).
-- import_media: declared -> uploaded | discarded; uploaded -> verified | rejected | declared (uploaded again) | discarded;
--   verified -> attached | rejected | discarded; rejected -> declared | discarded. attached and discarded are terminal.
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('import_batch', 'enforce'), ('import_row', 'enforce'), ('import_media', 'enforce');
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('import_batch', 'draft',      'committing'),
  ('import_batch', 'draft',      'cancelled'),
  ('import_batch', 'committing', 'committed'),
  ('import_batch', 'committed',  'committing'),
  ('import_batch', 'committed',  'rolled_back'),
  ('import_row', 'staged', 'committed'),
  ('import_row', 'staged', 'failed'),
  ('import_row', 'failed', 'committed'),
  ('import_row', 'failed', 'staged'),
  ('import_media', 'declared', 'uploaded'),
  ('import_media', 'declared', 'discarded'),
  ('import_media', 'uploaded', 'verified'),
  ('import_media', 'uploaded', 'rejected'),
  ('import_media', 'uploaded', 'declared'),
  ('import_media', 'uploaded', 'discarded'),
  ('import_media', 'verified', 'attached'),
  ('import_media', 'verified', 'rejected'),
  ('import_media', 'verified', 'discarded'),
  ('import_media', 'rejected', 'declared'),
  ('import_media', 'rejected', 'discarded');
CREATE TRIGGER trg_import_batches_transition_guard
  BEFORE UPDATE OF status ON public.import_batches
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('import_batch', 'status');
CREATE TRIGGER trg_import_rows_transition_guard
  BEFORE UPDATE OF state ON public.import_rows
  FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state)
  EXECUTE FUNCTION public.fn_guard_status_transition('import_row', 'state');
CREATE TRIGGER trg_import_media_transition_guard
  BEFORE UPDATE OF state ON public.import_media
  FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state)
  EXECUTE FUNCTION public.fn_guard_status_transition('import_media', 'state');

-- 5a. helpers (callable by no application role) -------------------------------------------------------------------------------------
-- The limits, in one place. `modules/imports/rules.ts` holds the same numbers and a test pins the two together.
CREATE OR REPLACE FUNCTION public._import_limits()
 RETURNS jsonb LANGUAGE sql IMMUTABLE
AS $function$
  SELECT jsonb_build_object('max_rows', 500, 'max_photos', 20, 'max_photo_bytes', 8 * 1024 * 1024, 'max_video_bytes', 50 * 1024 * 1024)
$function$;

-- An ACTIVE admin: the caller of every write door. (`_require_staff` lets a suspended staff member through; a write must not.)
CREATE OR REPLACE FUNCTION public._import_actor()
 RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v uuid := public._require_staff(ARRAY['admin']);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v AND p.status = 'active') THEN
    RAISE EXCEPTION 'account_suspended' USING ERRCODE = 'P0001';
  END IF;
  RETURN v;
END
$function$;

-- Who an import may write for. NULL means eligible; otherwise the reason. THE one place a new kind of account is admitted later (a direct
-- owner, another authorized source): a new branch here, no change to the tables or the doors.
CREATE OR REPLACE FUNCTION public._import_subject_eligible(p_profile uuid, p_kind text DEFAULT 'agency')
 RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v record;
BEGIN
  SELECT p.role, p.status, p.account_type, p.deleted_at INTO v FROM public.profiles p WHERE p.id = p_profile;
  IF NOT FOUND OR v.deleted_at IS NOT NULL OR v.status = 'deleted' THEN RETURN 'owner_not_found'; END IF;
  IF v.role <> 'user' THEN RETURN 'owner_is_staff'; END IF;
  IF v.status <> 'active' THEN RETURN 'owner_not_active'; END IF;
  IF p_kind = 'agency' THEN
    IF v.account_type IS DISTINCT FROM 'agency' OR NOT EXISTS (SELECT 1 FROM public.agency_profiles a WHERE a.profile_id = p_profile) THEN
      RETURN 'owner_not_agency';
    END IF;
    RETURN NULL;
  END IF;
  RETURN 'source_kind_unsupported';
END
$function$;

CREATE OR REPLACE FUNCTION public._import_event(p_batch uuid, p_actor uuid, p_kind text, p_detail jsonb DEFAULT '{}'::jsonb, p_row uuid DEFAULT NULL, p_media uuid DEFAULT NULL)
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$
  INSERT INTO public.import_events (batch_id, row_id, media_id, actor_id, kind, detail) VALUES (p_batch, p_row, p_media, p_actor, p_kind, coalesce(p_detail, '{}'::jsonb))
$function$;

CREATE OR REPLACE FUNCTION public._import_audit(p_action text, p_batch uuid, p_actor uuid, p_old jsonb, p_new jsonb, p_note text DEFAULT NULL)
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note) VALUES (p_action, 'import_batch', p_batch, p_actor, p_old, p_new, p_note)
$function$;

-- The three status writers: each sets the guard's flag around ONE update, so the trigger sees a sanctioned writer and checks the edge.
CREATE OR REPLACE FUNCTION public._import_set_batch_status(p_id uuid, p_to "ImportBatchStatus")
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_prev text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  PERFORM set_config('gezalink.transition', 'import_batch', true);
  UPDATE public.import_batches SET status = p_to, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', v_prev, true);
END
$function$;

CREATE OR REPLACE FUNCTION public._import_set_row_state(p_id uuid, p_to "ImportRowState")
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_prev text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  PERFORM set_config('gezalink.transition', 'import_row', true);
  UPDATE public.import_rows SET state = p_to, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', v_prev, true);
END
$function$;

CREATE OR REPLACE FUNCTION public._import_set_media_state(p_id uuid, p_to "ImportMediaState")
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_prev text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  PERFORM set_config('gezalink.transition', 'import_media', true);
  UPDATE public.import_media SET state = p_to, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', v_prev, true);
END
$function$;

-- The content a sheet row may carry, checked the way a draft is (`saveDraft`: limits only, the submit gate wants the rest). Returns the
-- first problem as a code, or NULL. `p_require_all`: a NEW listing needs title, price, purpose, type and sub-city. Keys the function does
-- not know (`i18n`, ...) are ignored. A key that is present must hold a value that casts; a column that is NOT NULL cannot be set to null.
CREATE OR REPLACE FUNCTION public._import_content_problem(c jsonb, p_require_all boolean)
 RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  k record;
  v_text text;
  v_num numeric;
  v_date date;
BEGIN
  IF c IS NULL OR jsonb_typeof(c) <> 'object' THEN RETURN 'invalid_content'; END IF;
  IF p_require_all THEN
    FOREACH v_text IN ARRAY ARRAY['title', 'price', 'purpose', 'property_type', 'sub_city_id'] LOOP
      IF NOT (c ? v_text) OR jsonb_typeof(c -> v_text) = 'null' THEN RETURN 'missing_' || v_text; END IF;
    END LOOP;
  END IF;
  FOR k IN SELECT * FROM (VALUES
      ('title', 'text', 'invalid_title', true), ('description', 'text', 'invalid_description', false), ('price', 'numeric', 'invalid_price', true),
      ('property_type', '"PropertyType"', 'invalid_property_type', true), ('purpose', '"ListingPurpose"', 'invalid_purpose', true),
      ('sub_city_id', 'uuid', 'invalid_sub_city', true), ('neighborhood', 'text', 'invalid_neighborhood', false),
      ('lat', 'numeric', 'invalid_coordinates', false), ('lng', 'numeric', 'invalid_coordinates', false),
      ('is_negotiable', 'boolean', 'invalid_is_negotiable', true), ('construction_status', '"ConstructionStatus"', 'invalid_construction_status', true),
      ('agent_display_name', 'text', 'invalid_agent_display_name', false), ('available_from', 'date', 'invalid_date', false),
      ('bedrooms', 'integer', 'invalid_bedrooms', true), ('bathrooms', 'integer', 'invalid_bathrooms', true), ('kitchens', 'integer', 'invalid_kitchens', false),
      ('floor_count', 'integer', 'invalid_floor_count', true), ('area_sqm', 'numeric', 'invalid_area', false), ('woreda', 'text', 'invalid_woreda', false),
      ('is_furnished', 'boolean', 'invalid_is_furnished', true), ('has_parking', 'boolean', 'invalid_has_parking', true),
      ('has_generator', 'boolean', 'invalid_has_generator', true), ('has_water_tank', 'boolean', 'invalid_has_water_tank', true),
      ('has_elevator', 'boolean', 'invalid_has_elevator', true), ('has_security_guard', 'boolean', 'invalid_has_security_guard', true),
      ('has_balcony_terrace', 'boolean', 'invalid_has_balcony_terrace', true)
    ) AS t(key, sqltype, code, not_null)
  LOOP
    IF NOT (c ? k.key) THEN CONTINUE; END IF;
    IF jsonb_typeof(c -> k.key) = 'null' THEN
      IF k.not_null THEN RETURN k.code; END IF;
      CONTINUE;
    END IF;
    IF jsonb_typeof(c -> k.key) IN ('object', 'array') THEN RETURN k.code; END IF;
    BEGIN
      EXECUTE format('SELECT %L::%s', c ->> k.key, k.sqltype);
    EXCEPTION WHEN others THEN
      RETURN k.code;
    END;
  END LOOP;
  IF c ? 'title' AND jsonb_typeof(c -> 'title') <> 'null' AND char_length(btrim(c ->> 'title')) NOT BETWEEN 1 AND 200 THEN RETURN 'invalid_title'; END IF;
  IF c ? 'description' AND char_length(coalesce(c ->> 'description', '')) > 10000 THEN RETURN 'invalid_description'; END IF;
  IF c ? 'neighborhood' AND char_length(coalesce(c ->> 'neighborhood', '')) > 120 THEN RETURN 'invalid_neighborhood'; END IF;
  IF c ? 'agent_display_name' AND char_length(coalesce(c ->> 'agent_display_name', '')) > 120 THEN RETURN 'invalid_agent_display_name'; END IF;
  IF c ? 'woreda' AND char_length(coalesce(c ->> 'woreda', '')) > 120 THEN RETURN 'invalid_woreda'; END IF;
  IF c ? 'price' THEN
    v_num := (c ->> 'price')::numeric;
    IF v_num < 0 OR v_num >= 1e13 THEN RETURN 'invalid_price'; END IF;
  END IF;
  IF c ? 'lat' AND jsonb_typeof(c -> 'lat') <> 'null' AND abs((c ->> 'lat')::numeric) > 90 THEN RETURN 'invalid_coordinates'; END IF;
  IF c ? 'lng' AND jsonb_typeof(c -> 'lng') <> 'null' AND abs((c ->> 'lng')::numeric) > 180 THEN RETURN 'invalid_coordinates'; END IF;
  IF c ? 'available_from' AND jsonb_typeof(c -> 'available_from') <> 'null' THEN
    v_date := (c ->> 'available_from')::date;
    IF v_date > current_date + 732 THEN RETURN 'invalid_date'; END IF;
  END IF;
  IF c ? 'area_sqm' AND jsonb_typeof(c -> 'area_sqm') <> 'null' THEN
    v_num := (c ->> 'area_sqm')::numeric;
    IF v_num < 0 OR v_num > 1000000 THEN RETURN 'invalid_area'; END IF;
  END IF;
  FOREACH v_text IN ARRAY ARRAY['bedrooms', 'bathrooms', 'kitchens', 'floor_count'] LOOP
    IF c ? v_text AND jsonb_typeof(c -> v_text) <> 'null' AND ((c ->> v_text)::integer NOT BETWEEN 0 AND 200) THEN RETURN 'invalid_' || v_text; END IF;
  END LOOP;
  IF c ? 'sub_city_id' AND jsonb_typeof(c -> 'sub_city_id') <> 'null' AND NOT public.sub_city_exists((c ->> 'sub_city_id')::uuid) THEN RETURN 'invalid_sub_city'; END IF;
  RETURN NULL;
END
$function$;

-- What would happen to a sheet row with this reference: THE classification, used by the save (the dry run) and re-run under a row lock by the
-- commit. A listing is matched by (owner, lower(external_ref)) only, and only listings an import made carry a reference, so a listing the
-- agency typed itself is never touched.
CREATE OR REPLACE FUNCTION public._import_classify(p_owner uuid, p_ref text, p_hash text, p_lock boolean DEFAULT false, p_force_edited boolean DEFAULT false)
 RETURNS TABLE(o_plan "ImportRowPlan", o_reason text, o_listing uuid)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v record;
  v_touched boolean;
BEGIN
  IF p_lock THEN
    SELECT l.id, l.status, l.deleted_at, l.import_content_hash AS h, l.imported_at, l.updated_at INTO v
      FROM public.listings l WHERE l.owner_id = p_owner AND lower(l.external_ref) = lower(p_ref) FOR UPDATE;
  ELSE
    SELECT l.id, l.status, l.deleted_at, l.import_content_hash AS h, l.imported_at, l.updated_at INTO v
      FROM public.listings l WHERE l.owner_id = p_owner AND lower(l.external_ref) = lower(p_ref);
  END IF;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'new'::"ImportRowPlan", NULL::text, NULL::uuid;
    RETURN;
  END IF;
  IF v.h IS NOT DISTINCT FROM p_hash THEN
    RETURN QUERY SELECT 'unchanged'::"ImportRowPlan", NULL::text, v.id;
    RETURN;
  END IF;
  IF v.deleted_at IS NOT NULL OR v.status IN ('rented', 'sold', 'expired', 'removed', 'archived') THEN
    RETURN QUERY SELECT 'review_required'::"ImportRowPlan", 'listing_closed'::text, v.id;
    RETURN;
  END IF;
  IF v.status NOT IN ('draft', 'rejected') THEN
    RETURN QUERY SELECT 'review_required'::"ImportRowPlan", 'listing_not_editable'::text, v.id;
    RETURN;
  END IF;
  v_touched := v.imported_at IS NULL OR v.updated_at IS DISTINCT FROM v.imported_at
               OR EXISTS (SELECT 1 FROM public.property_metadata pm WHERE pm.id = v.id AND pm.updated_at > v.imported_at);
  IF v_touched AND NOT coalesce(p_force_edited, false) THEN
    RETURN QUERY SELECT 'review_required'::"ImportRowPlan", 'edited_since_import'::text, v.id;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'updated'::"ImportRowPlan", NULL::text, v.id;
END
$function$;

-- Row counts by outcome (`failed` is a state; every other outcome is the plan) and media counts by state.
CREATE OR REPLACE FUNCTION public._import_counts(p_batch uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'rows', (SELECT coalesce(jsonb_object_agg(o, n), '{}'::jsonb) FROM (
               SELECT CASE WHEN r.state = 'failed' THEN 'failed' ELSE r.plan::text END AS o, count(*) AS n
                 FROM public.import_rows r WHERE r.batch_id = p_batch GROUP BY 1) x),
    'committed', (SELECT count(*) FROM public.import_rows r WHERE r.batch_id = p_batch AND r.state = 'committed'),
    'media', (SELECT coalesce(jsonb_object_agg(m.state::text, m.n), '{}'::jsonb) FROM (
               SELECT m0.state, count(*) AS n FROM public.import_media m0 WHERE m0.batch_id = p_batch GROUP BY m0.state) m))
$function$;

-- 5b. batch doors --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._import_create_batch(p_owner uuid, p_label text DEFAULT NULL, p_file_name text DEFAULT NULL, p_sheet_sha256 text DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin  uuid := public._import_actor();
  v_reason text := public._import_subject_eligible(p_owner, 'agency');
  v_id     uuid;
BEGIN
  IF v_reason IS NOT NULL THEN
    RAISE EXCEPTION '%', v_reason USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.import_batches (owner_id, source_kind, label, file_name, sheet_sha256, created_by)
  VALUES (p_owner, 'agency', nullif(btrim(coalesce(p_label, '')), ''), nullif(btrim(coalesce(p_file_name, '')), ''), p_sheet_sha256, v_admin)
  RETURNING id INTO v_id;
  PERFORM public._import_event(v_id, v_admin, 'batch_created', jsonb_build_object('owner_id', p_owner));
  PERFORM public._import_audit('import_batch_created', v_id, v_admin, NULL, jsonb_build_object('owner_id', p_owner, 'label', p_label, 'file_name', p_file_name));
  RETURN v_id;
END
$function$;

-- Confirm (draft -> committing), cancel (draft -> cancelled), finish (committing -> committed) and retry (committed -> committing).
-- A move to the status the batch is already in changes nothing and is not an error (a retried call).
CREATE OR REPLACE FUNCTION public._import_move_batch(p_batch uuid, p_to "ImportBatchStatus", p_note text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin  uuid := public._import_actor();
  v_b      public.import_batches;
  v_reason text;
  v_actionable integer;
BEGIN
  SELECT b.* INTO v_b FROM public.import_batches b WHERE b.id = p_batch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_batch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_to NOT IN ('committing', 'committed', 'cancelled') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status'; END IF;
  IF v_b.status = p_to THEN RETURN jsonb_build_object('status', v_b.status, 'changed', false); END IF;

  IF p_to = 'cancelled' THEN
    IF v_b.status <> 'draft' THEN RAISE EXCEPTION 'import_batch_not_draft'; END IF;
    UPDATE public.import_batches SET cancelled_at = clock_timestamp(), note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note) WHERE id = p_batch;
    -- nothing was created: every staged file is dropped (the objects are removed by the cleanup cron, by the batch's prefix)
    PERFORM public._import_set_media_state(m.id, 'discarded') FROM public.import_media m WHERE m.batch_id = p_batch AND m.state <> 'discarded' AND m.state <> 'attached';
  ELSIF p_to = 'committing' THEN
    IF v_b.status NOT IN ('draft', 'committed') THEN RAISE EXCEPTION 'import_batch_not_draft'; END IF;
    v_reason := public._import_subject_eligible(v_b.owner_id, v_b.source_kind);
    IF v_reason IS NOT NULL THEN RAISE EXCEPTION '%', v_reason; END IF;
    SELECT count(*) INTO v_actionable FROM public.import_rows r WHERE r.batch_id = p_batch AND r.state IN ('staged', 'failed') AND r.plan IN ('new', 'updated');
    IF v_actionable = 0 THEN RAISE EXCEPTION 'import_nothing_to_commit'; END IF;
    IF EXISTS (SELECT 1 FROM public.import_media m JOIN public.import_rows r ON r.id = m.row_id
                WHERE m.batch_id = p_batch AND r.state IN ('staged', 'failed') AND r.plan IN ('new', 'updated') AND m.state IN ('declared', 'uploaded', 'rejected')) THEN
      RAISE EXCEPTION 'import_media_pending';
    END IF;
    IF v_b.status = 'draft' THEN
      UPDATE public.import_batches SET confirmed_by = v_admin, confirmed_at = clock_timestamp() WHERE id = p_batch;
    END IF;
  ELSE -- committed
    IF v_b.status <> 'committing' THEN RAISE EXCEPTION 'import_batch_not_committing'; END IF;
    IF EXISTS (SELECT 1 FROM public.import_rows r WHERE r.batch_id = p_batch AND r.state = 'staged' AND r.plan IN ('new', 'updated')) THEN
      RAISE EXCEPTION 'import_rows_pending';
    END IF;
    -- a file that is verified and belongs to a row that has its listing is still to be attached
    IF EXISTS (SELECT 1 FROM public.import_media m JOIN public.import_rows r ON r.id = m.row_id
                WHERE m.batch_id = p_batch AND m.state = 'verified' AND r.state = 'committed' AND r.listing_id IS NOT NULL AND r.plan IN ('new', 'updated')) THEN
      RAISE EXCEPTION 'import_media_pending';
    END IF;
    UPDATE public.import_batches SET committed_at = clock_timestamp() WHERE id = p_batch;
  END IF;

  PERFORM public._import_set_batch_status(p_batch, p_to);
  PERFORM public._import_event(p_batch, v_admin, 'batch_' || p_to::text, jsonb_build_object('from', v_b.status));
  PERFORM public._import_audit('import_batch_' || p_to::text, p_batch, v_admin, jsonb_build_object('status', v_b.status),
                               jsonb_build_object('status', p_to, 'counts', public._import_counts(p_batch)), p_note);
  RETURN jsonb_build_object('status', p_to, 'changed', true);
END
$function$;

-- 5c. row doors ----------------------------------------------------------------------------------------------------------------------
-- Save the sheet's rows into a DRAFT batch (the dry run). Each element: row_number, external_ref, content, content_hash, errors, warnings.
-- A row with errors the caller found, or content the server's own check refuses, is `failed` (outcome `failed`, code `validation_failed`
-- or the check's code); every other row is classified here. Saving a row number again replaces it (a corrected sheet); `p_replace` also
-- drops the rows the new sheet does not have.
CREATE OR REPLACE FUNCTION public._import_save_rows(p_batch uuid, p_rows jsonb, p_replace boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin  uuid := public._import_actor();
  v_b      public.import_batches;
  v_max    integer := (public._import_limits() ->> 'max_rows')::integer;
  v_prev   text := coalesce(current_setting('gezalink.transition', true), '');
  e        jsonb;
  v_n      integer;
  v_ref    text;
  v_content jsonb;
  v_hash   text;
  v_errors jsonb;
  v_warn   jsonb;
  v_problem text;
  v_state  "ImportRowState";
  v_plan   "ImportRowPlan";
  v_reason text;
  v_match  uuid;
  c        record;
  v_numbers integer[] := ARRAY[]::integer[];
  r        record;
BEGIN
  SELECT b.* INTO v_b FROM public.import_batches b WHERE b.id = p_batch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_batch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_b.status <> 'draft' THEN RAISE EXCEPTION 'import_batch_not_draft'; END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > v_max THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'rows'; END IF;
  v_problem := public._import_subject_eligible(v_b.owner_id, v_b.source_kind);
  IF v_problem IS NOT NULL THEN RAISE EXCEPTION '%', v_problem; END IF;

  PERFORM set_config('gezalink.transition', 'import_row', true);
  FOR e IN SELECT x.value FROM jsonb_array_elements(p_rows) AS x(value) LOOP
    IF jsonb_typeof(e) <> 'object' THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'row'; END IF;
    v_n := (e ->> 'row_number')::integer;
    v_ref := btrim(coalesce(e ->> 'external_ref', ''));
    v_content := e -> 'content';
    v_hash := e ->> 'content_hash';
    v_errors := coalesce(e -> 'errors', '[]'::jsonb);
    v_warn := coalesce(e -> 'warnings', '[]'::jsonb);
    IF v_n IS NULL OR v_n < 1 OR v_ref = '' OR char_length(v_ref) > 100 OR v_content IS NULL OR jsonb_typeof(v_content) <> 'object'
       OR v_hash IS NULL OR v_hash !~ '^[0-9a-f]{64}$' OR jsonb_typeof(v_errors) <> 'array' OR jsonb_typeof(v_warn) <> 'array' THEN
      RAISE EXCEPTION 'invalid_input' USING DETAIL = 'row ' || coalesce(v_n::text, '?');
    END IF;
    v_numbers := v_numbers || v_n;

    v_problem := CASE WHEN jsonb_array_length(v_errors) > 0 THEN 'validation_failed' ELSE public._import_content_problem(v_content, true) END;
    IF v_problem IS NOT NULL THEN
      v_state := 'failed'; v_plan := NULL; v_reason := NULL; v_match := NULL;
    ELSE
      SELECT * INTO c FROM public._import_classify(v_b.owner_id, v_ref, v_hash);
      v_state := 'staged'; v_plan := c.o_plan; v_reason := c.o_reason; v_match := c.o_listing;
    END IF;

    INSERT INTO public.import_rows (batch_id, row_number, external_ref, content, content_hash, plan, plan_reason, plan_listing_id, errors, warnings, state, error_code)
    VALUES (p_batch, v_n, v_ref, v_content, v_hash, v_plan, v_reason, v_match, v_errors, v_warn, v_state, v_problem)
    ON CONFLICT (batch_id, row_number) DO UPDATE SET
      external_ref = excluded.external_ref, content = excluded.content, content_hash = excluded.content_hash, plan = excluded.plan,
      plan_reason = excluded.plan_reason, plan_listing_id = excluded.plan_listing_id, errors = excluded.errors, warnings = excluded.warnings,
      state = excluded.state, error_code = excluded.error_code, error_detail = NULL, decision = NULL, decided_by = NULL, decided_at = NULL,
      listing_id = NULL, applied = NULL, attempts = 0, updated_at = clock_timestamp();
  END LOOP;

  IF p_replace THEN
    DELETE FROM public.import_rows r2 WHERE r2.batch_id = p_batch AND r2.row_number <> ALL (v_numbers);
  END IF;
  IF (SELECT count(*) FROM public.import_rows r3 WHERE r3.batch_id = p_batch) > v_max THEN RAISE EXCEPTION 'import_too_many_rows'; END IF;

  -- A reference that appears twice is imported once: the first row wins, the later ones are skipped. Recomputed for the whole batch, because
  -- a row saved now can make an older row a duplicate, or stop making one.
  UPDATE public.import_rows r4 SET plan = 'skipped', plan_reason = 'duplicate_in_sheet', plan_listing_id = NULL, updated_at = clock_timestamp()
   WHERE r4.batch_id = p_batch AND r4.state = 'staged' AND r4.plan IS DISTINCT FROM 'skipped'
     AND EXISTS (SELECT 1 FROM public.import_rows o WHERE o.batch_id = p_batch AND lower(o.external_ref) = lower(r4.external_ref) AND o.row_number < r4.row_number);
  FOR r IN SELECT r5.id, r5.external_ref, r5.content_hash FROM public.import_rows r5
            WHERE r5.batch_id = p_batch AND r5.state = 'staged' AND r5.plan_reason = 'duplicate_in_sheet'
              AND NOT EXISTS (SELECT 1 FROM public.import_rows o WHERE o.batch_id = p_batch AND lower(o.external_ref) = lower(r5.external_ref) AND o.row_number < r5.row_number)
  LOOP
    SELECT * INTO c FROM public._import_classify(v_b.owner_id, r.external_ref, r.content_hash);
    UPDATE public.import_rows SET plan = c.o_plan, plan_reason = c.o_reason, plan_listing_id = c.o_listing, updated_at = clock_timestamp() WHERE id = r.id;
  END LOOP;
  PERFORM set_config('gezalink.transition', v_prev, true);

  PERFORM public._import_event(p_batch, v_admin, 'rows_saved', jsonb_build_object('rows', jsonb_array_length(p_rows), 'replace', p_replace));
  RETURN public._import_counts(p_batch);
END
$function$;

-- An Admin's decision on a review-required row. `skip`: leave the listing as it is. `apply`: write the sheet over a draft or rejected
-- listing the agency edited since the import (the Admin has seen that it will overwrite); a closed, live, in-review or paused listing can only be skipped.
CREATE OR REPLACE FUNCTION public._import_decide_row(p_row uuid, p_decision text, p_note text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_r     public.import_rows;
  v_b     public.import_batches;
BEGIN
  IF p_decision NOT IN ('apply', 'skip') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'decision'; END IF;
  SELECT r.* INTO v_r FROM public.import_rows r WHERE r.id = p_row FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_row_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT b.* INTO v_b FROM public.import_batches b WHERE b.id = v_r.batch_id FOR SHARE;
  IF v_b.status NOT IN ('draft', 'committed') THEN RAISE EXCEPTION 'import_batch_not_draft'; END IF;
  IF v_r.state <> 'staged' OR v_r.plan IS DISTINCT FROM 'review_required' THEN RAISE EXCEPTION 'import_row_not_reviewable'; END IF;
  IF p_decision = 'apply' AND v_r.plan_reason IS DISTINCT FROM 'edited_since_import' THEN RAISE EXCEPTION 'import_row_cannot_apply'; END IF;
  UPDATE public.import_rows SET decision = p_decision, decided_by = v_admin, decided_at = clock_timestamp(),
         plan = CASE p_decision WHEN 'apply' THEN 'updated'::"ImportRowPlan" ELSE 'skipped'::"ImportRowPlan" END,
         plan_reason = CASE p_decision WHEN 'apply' THEN 'admin_applied' ELSE 'admin_skipped' END, updated_at = clock_timestamp()
   WHERE id = p_row;
  PERFORM public._import_event(v_r.batch_id, v_admin, 'row_decided', jsonb_build_object('decision', p_decision, 'reason', v_r.plan_reason, 'note', p_note), p_row);
  PERFORM public._import_audit('import_row_decided', v_r.batch_id, v_admin, jsonb_build_object('plan', 'review_required', 'reason', v_r.plan_reason),
                               jsonb_build_object('decision', p_decision, 'row', p_row, 'external_ref', v_r.external_ref), p_note);
  RETURN jsonb_build_object('decision', p_decision);
END
$function$;

-- Records that a row could not be committed (an unexpected failure the caller caught). The row stays retryable.
CREATE OR REPLACE FUNCTION public._import_fail_row(p_row uuid, p_code text, p_detail text DEFAULT NULL)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_r     public.import_rows;
BEGIN
  IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_]*$' THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'code'; END IF;
  SELECT r.* INTO v_r FROM public.import_rows r WHERE r.id = p_row FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_row_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_r.state = 'committed' THEN RAISE EXCEPTION 'import_row_committed'; END IF;
  UPDATE public.import_rows SET error_code = p_code, error_detail = left(p_detail, 500), attempts = attempts + 1, updated_at = clock_timestamp() WHERE id = p_row;
  IF v_r.state = 'staged' THEN PERFORM public._import_set_row_state(p_row, 'failed'); END IF;
  PERFORM public._import_event(v_r.batch_id, v_admin, 'row_failed', jsonb_build_object('code', p_code, 'detail', left(p_detail, 500)), p_row);
END
$function$;

-- Commit ONE row of a `committing` batch: create the draft listing (or update the untouched one) and its metadata. Idempotent on the row id:
-- a committed row returns what it did and writes nothing. The classification is run again under the listing's row lock, so a listing that was
-- edited, submitted or created since the dry run is not overwritten: the row becomes review-required instead. An expected refusal (a bad
-- value, an owner who is no longer eligible) fails the row and returns, so the caller carries on with the next one.
-- Never submits, bills or publishes: the listing is a `draft` of the agency's.
CREATE OR REPLACE FUNCTION public._import_commit_row(p_row uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin  uuid := public._import_actor();
  v_r      public.import_rows;
  v_b      public.import_batches;
  v_reason text;
  v_problem text;
  c        record;
  v_now    timestamptz := clock_timestamp();
  v_id     uuid;
  k        jsonb;
BEGIN
  SELECT r.* INTO v_r FROM public.import_rows r WHERE r.id = p_row FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_row_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT b.* INTO v_b FROM public.import_batches b WHERE b.id = v_r.batch_id FOR SHARE;
  IF v_b.status <> 'committing' THEN RAISE EXCEPTION 'import_batch_not_committing'; END IF;
  IF v_r.state = 'committed' THEN RETURN jsonb_build_object('outcome', v_r.plan::text, 'listing_id', v_r.listing_id, 'repeated', true); END IF;
  IF v_r.plan IS NULL OR v_r.plan IN ('skipped', 'review_required') THEN
    RETURN jsonb_build_object('outcome', coalesce(v_r.plan::text, 'failed'), 'listing_id', NULL, 'repeated', false);
  END IF;

  v_reason := public._import_subject_eligible(v_b.owner_id, v_b.source_kind);
  IF v_reason IS NOT NULL THEN
    PERFORM public._import_fail_row(p_row, v_reason, NULL);
    RETURN jsonb_build_object('outcome', 'failed', 'code', v_reason);
  END IF;

  SELECT * INTO c FROM public._import_classify(v_b.owner_id, v_r.external_ref, v_r.content_hash, true, coalesce(v_r.decision = 'apply', false));
  IF c.o_plan = 'review_required' THEN
    UPDATE public.import_rows SET plan = 'review_required', plan_reason = c.o_reason, plan_listing_id = c.o_listing, updated_at = v_now WHERE id = p_row;
    PERFORM public._import_event(v_r.batch_id, v_admin, 'row_review_required', jsonb_build_object('reason', c.o_reason), p_row);
    RETURN jsonb_build_object('outcome', 'review_required', 'reason', c.o_reason, 'listing_id', c.o_listing, 'repeated', false);
  END IF;
  IF c.o_plan = 'unchanged' THEN
    UPDATE public.import_rows SET plan = 'unchanged', plan_reason = NULL, plan_listing_id = c.o_listing, listing_id = c.o_listing, committed_at = v_now, updated_at = v_now WHERE id = p_row;
    PERFORM public._import_set_row_state(p_row, 'committed');
    UPDATE public.import_rows SET error_code = NULL, error_detail = NULL WHERE id = p_row;
    PERFORM public._import_event(v_r.batch_id, v_admin, 'row_committed', jsonb_build_object('outcome', 'unchanged'), p_row);
    RETURN jsonb_build_object('outcome', 'unchanged', 'listing_id', c.o_listing, 'repeated', false);
  END IF;

  v_problem := public._import_content_problem(v_r.content, c.o_plan = 'new');
  IF v_problem IS NOT NULL THEN
    PERFORM public._import_fail_row(p_row, v_problem, NULL);
    RETURN jsonb_build_object('outcome', 'failed', 'code', v_problem);
  END IF;
  k := v_r.content;

  IF c.o_plan = 'new' THEN
    INSERT INTO public.listings (title, description, price, property_type, purpose, sub_city_id, neighborhood, lat, lng, is_negotiable,
                                 construction_status, agent_display_name, available_from, owner_id, status, updated_at,
                                 external_ref, import_batch_id, imported_by_id, imported_at, import_content_hash)
    VALUES (btrim(k ->> 'title'), nullif(btrim(coalesce(k ->> 'description', '')), ''), (k ->> 'price')::numeric,
            (k ->> 'property_type')::"PropertyType", (k ->> 'purpose')::"ListingPurpose", (k ->> 'sub_city_id')::uuid,
            nullif(btrim(coalesce(k ->> 'neighborhood', '')), ''), (k ->> 'lat')::numeric, (k ->> 'lng')::numeric,
            coalesce((k ->> 'is_negotiable')::boolean, false), coalesce((k ->> 'construction_status')::"ConstructionStatus", 'ready_to_move'),
            nullif(btrim(coalesce(k ->> 'agent_display_name', '')), ''), (k ->> 'available_from')::date,
            v_b.owner_id, 'draft', v_now, v_r.external_ref, v_r.batch_id, v_admin, v_now, v_r.content_hash)
    RETURNING id INTO v_id;
  ELSE
    v_id := c.o_listing;
    UPDATE public.listings l SET
      title = CASE WHEN k ? 'title' THEN btrim(k ->> 'title') ELSE l.title END,
      description = CASE WHEN k ? 'description' THEN nullif(btrim(coalesce(k ->> 'description', '')), '') ELSE l.description END,
      price = CASE WHEN k ? 'price' THEN (k ->> 'price')::numeric ELSE l.price END,
      property_type = CASE WHEN k ? 'property_type' THEN (k ->> 'property_type')::"PropertyType" ELSE l.property_type END,
      purpose = CASE WHEN k ? 'purpose' THEN (k ->> 'purpose')::"ListingPurpose" ELSE l.purpose END,
      sub_city_id = CASE WHEN k ? 'sub_city_id' THEN (k ->> 'sub_city_id')::uuid ELSE l.sub_city_id END,
      neighborhood = CASE WHEN k ? 'neighborhood' THEN nullif(btrim(coalesce(k ->> 'neighborhood', '')), '') ELSE l.neighborhood END,
      lat = CASE WHEN k ? 'lat' THEN (k ->> 'lat')::numeric ELSE l.lat END,
      lng = CASE WHEN k ? 'lng' THEN (k ->> 'lng')::numeric ELSE l.lng END,
      is_negotiable = CASE WHEN k ? 'is_negotiable' THEN (k ->> 'is_negotiable')::boolean ELSE l.is_negotiable END,
      construction_status = CASE WHEN k ? 'construction_status' THEN (k ->> 'construction_status')::"ConstructionStatus" ELSE l.construction_status END,
      agent_display_name = CASE WHEN k ? 'agent_display_name' THEN nullif(btrim(coalesce(k ->> 'agent_display_name', '')), '') ELSE l.agent_display_name END,
      available_from = CASE WHEN k ? 'available_from' THEN (k ->> 'available_from')::date ELSE l.available_from END,
      import_batch_id = v_r.batch_id, imported_by_id = v_admin, imported_at = v_now, import_content_hash = v_r.content_hash, updated_at = v_now
     WHERE l.id = v_id;
  END IF;

  INSERT INTO public.property_metadata (id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda, has_parking, has_generator,
                                        has_water_tank, has_elevator, has_security_guard, has_balcony_terrace, created_at, updated_at)
  VALUES (v_id, coalesce((k ->> 'bedrooms')::integer, 0), coalesce((k ->> 'bathrooms')::integer, 0), (k ->> 'kitchens')::integer, (k ->> 'area_sqm')::numeric,
          coalesce((k ->> 'floor_count')::integer, 0), coalesce((k ->> 'is_furnished')::boolean, false), nullif(btrim(coalesce(k ->> 'woreda', '')), ''),
          coalesce((k ->> 'has_parking')::boolean, false), coalesce((k ->> 'has_generator')::boolean, false), coalesce((k ->> 'has_water_tank')::boolean, false),
          coalesce((k ->> 'has_elevator')::boolean, false), coalesce((k ->> 'has_security_guard')::boolean, false),
          coalesce((k ->> 'has_balcony_terrace')::boolean, false), v_now, v_now)
  ON CONFLICT (id) DO UPDATE SET
    bedrooms = CASE WHEN k ? 'bedrooms' THEN excluded.bedrooms ELSE property_metadata.bedrooms END,
    bathrooms = CASE WHEN k ? 'bathrooms' THEN excluded.bathrooms ELSE property_metadata.bathrooms END,
    kitchens = CASE WHEN k ? 'kitchens' THEN excluded.kitchens ELSE property_metadata.kitchens END,
    area_sqm = CASE WHEN k ? 'area_sqm' THEN excluded.area_sqm ELSE property_metadata.area_sqm END,
    floor_count = CASE WHEN k ? 'floor_count' THEN excluded.floor_count ELSE property_metadata.floor_count END,
    is_furnished = CASE WHEN k ? 'is_furnished' THEN excluded.is_furnished ELSE property_metadata.is_furnished END,
    woreda = CASE WHEN k ? 'woreda' THEN excluded.woreda ELSE property_metadata.woreda END,
    has_parking = CASE WHEN k ? 'has_parking' THEN excluded.has_parking ELSE property_metadata.has_parking END,
    has_generator = CASE WHEN k ? 'has_generator' THEN excluded.has_generator ELSE property_metadata.has_generator END,
    has_water_tank = CASE WHEN k ? 'has_water_tank' THEN excluded.has_water_tank ELSE property_metadata.has_water_tank END,
    has_elevator = CASE WHEN k ? 'has_elevator' THEN excluded.has_elevator ELSE property_metadata.has_elevator END,
    has_security_guard = CASE WHEN k ? 'has_security_guard' THEN excluded.has_security_guard ELSE property_metadata.has_security_guard END,
    has_balcony_terrace = CASE WHEN k ? 'has_balcony_terrace' THEN excluded.has_balcony_terrace ELSE property_metadata.has_balcony_terrace END,
    updated_at = v_now;

  UPDATE public.import_rows SET plan = c.o_plan, plan_reason = NULL, plan_listing_id = v_id, listing_id = v_id, applied = v_r.content, committed_at = v_now,
         attempts = attempts + 1, updated_at = v_now WHERE id = p_row;
  PERFORM public._import_set_row_state(p_row, 'committed');
  UPDATE public.import_rows SET error_code = NULL, error_detail = NULL WHERE id = p_row;
  PERFORM public._import_event(v_r.batch_id, v_admin, 'row_committed', jsonb_build_object('outcome', c.o_plan::text, 'listing_id', v_id), p_row);
  RETURN jsonb_build_object('outcome', c.o_plan::text, 'listing_id', v_id, 'repeated', false);
END
$function$;

-- 5d. media doors --------------------------------------------------------------------------------------------------------------------
-- Declare a file of a row (the dry run's upload). Returns the media id and the PRIVATE staging key the browser's presigned upload targets. The
-- same file name with the same size is the same file (a resumed upload gets its row back); the key never holds the file name.
CREATE OR REPLACE FUNCTION public._import_media_declare(
  p_row uuid, p_content_type text, p_file_name text, p_size_bytes bigint, p_position integer DEFAULT NULL, p_is_cover boolean DEFAULT false)
 RETURNS TABLE(o_media uuid, o_staging_key text, o_state text, o_existing boolean)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_r     public.import_rows;
  v_b     public.import_batches;
  v_lim   jsonb := public._import_limits();
  v_kind  "MediaType";
  v_ext   text;
  v_name  text := btrim(coalesce(p_file_name, ''));
  v_ex    public.import_media;
  v_pos   integer;
  v_id    uuid := gen_random_uuid();
  v_cap   bigint;
BEGIN
  SELECT r.* INTO v_r FROM public.import_rows r WHERE r.id = p_row FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_row_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT b.* INTO v_b FROM public.import_batches b WHERE b.id = v_r.batch_id FOR SHARE;
  IF v_b.status <> 'draft' THEN RAISE EXCEPTION 'import_batch_not_draft'; END IF;
  v_ext := CASE p_content_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' WHEN 'video/mp4' THEN 'mp4' WHEN 'video/webm' THEN 'webm' END;
  IF v_ext IS NULL THEN RAISE EXCEPTION 'unsupported_media_type'; END IF;
  v_kind := CASE WHEN p_content_type LIKE 'image/%' THEN 'image'::"MediaType" ELSE 'video'::"MediaType" END;
  IF v_name = '' OR char_length(v_name) > 200 OR v_name ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'file_name'; END IF;
  IF p_size_bytes IS NULL OR p_size_bytes < 1 THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'size_bytes'; END IF;
  v_cap := (v_lim ->> CASE v_kind WHEN 'image' THEN 'max_photo_bytes' ELSE 'max_video_bytes' END)::bigint;
  IF p_size_bytes > v_cap THEN
    RAISE EXCEPTION 'file_too_large';
  END IF;

  SELECT m.* INTO v_ex FROM public.import_media m WHERE m.row_id = p_row AND lower(m.file_name) = lower(v_name) AND m.state <> 'discarded';
  IF FOUND THEN
    IF v_ex.declared_bytes <> p_size_bytes OR v_ex.content_type <> p_content_type THEN RAISE EXCEPTION 'import_media_name_taken'; END IF;
    RETURN QUERY SELECT v_ex.id, v_ex.staging_key, v_ex.state::text, true;
    RETURN;
  END IF;

  IF v_kind = 'image' AND (SELECT count(*) FROM public.import_media m WHERE m.row_id = p_row AND m.kind = 'image' AND m.state <> 'discarded') >= (v_lim ->> 'max_photos')::integer THEN
    RAISE EXCEPTION 'too_many_photos';
  END IF;
  IF v_kind = 'video' AND EXISTS (SELECT 1 FROM public.import_media m WHERE m.row_id = p_row AND m.kind = 'video' AND m.state <> 'discarded') THEN
    RAISE EXCEPTION 'too_many_videos';
  END IF;
  v_pos := coalesce(p_position, (SELECT coalesce(max(m.position) + 1, 0) FROM public.import_media m WHERE m.row_id = p_row AND m.state <> 'discarded'));
  IF p_is_cover AND v_kind <> 'image' THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'cover'; END IF;
  IF p_is_cover THEN
    UPDATE public.import_media SET is_cover = false, updated_at = clock_timestamp() WHERE row_id = p_row AND is_cover AND state <> 'discarded' AND state <> 'attached';
  END IF;

  INSERT INTO public.import_media (id, batch_id, row_id, kind, file_name, ext, content_type, position, is_cover, staging_key, declared_bytes)
  VALUES (v_id, v_r.batch_id, p_row, v_kind, v_name, v_ext, p_content_type, v_pos, coalesce(p_is_cover, false),
          'imports/' || v_r.batch_id::text || '/' || v_id::text || '.' || v_ext, p_size_bytes);
  PERFORM public._import_event(v_r.batch_id, v_admin, 'media_declared', jsonb_build_object('kind', v_kind::text, 'bytes', p_size_bytes), p_row, v_id);
  RETURN QUERY SELECT v_id, 'imports/' || v_r.batch_id::text || '/' || v_id::text || '.' || v_ext, 'declared'::text, false;
END
$function$;

-- A multipart upload was started for the file: remember its id so an interrupted upload can be resumed (`ListParts`) or aborted.
CREATE OR REPLACE FUNCTION public._import_media_set_upload_id(p_media uuid, p_upload_id text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_m     public.import_media;
BEGIN
  IF p_upload_id IS NOT NULL AND (char_length(p_upload_id) NOT BETWEEN 1 AND 1024) THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'upload_id'; END IF;
  SELECT m.* INTO v_m FROM public.import_media m WHERE m.id = p_media FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_media_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_m.state <> 'declared' THEN RAISE EXCEPTION 'import_media_wrong_state'; END IF;
  UPDATE public.import_media SET upload_id = p_upload_id, updated_at = clock_timestamp() WHERE id = p_media;
  PERFORM public._import_event(v_m.batch_id, v_admin, 'media_upload_started', '{}'::jsonb, v_m.row_id, p_media);
END
$function$;

-- The upload finished: `p_size_bytes` is what the bucket holds (a HEAD), never what the browser says. A size over the limit is rejected here.
CREATE OR REPLACE FUNCTION public._import_media_mark_uploaded(p_media uuid, p_size_bytes bigint)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_m     public.import_media;
  v_lim   jsonb := public._import_limits();
  v_cap   bigint;
BEGIN
  SELECT m.* INTO v_m FROM public.import_media m WHERE m.id = p_media FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_media_not_found' USING ERRCODE = 'P0002'; END IF;
  v_cap := (v_lim ->> CASE v_m.kind WHEN 'image' THEN 'max_photo_bytes' ELSE 'max_video_bytes' END)::bigint;
  IF v_m.state = 'uploaded' AND v_m.size_bytes = p_size_bytes THEN RETURN 'uploaded'; END IF;
  IF v_m.state <> 'declared' THEN RAISE EXCEPTION 'import_media_wrong_state'; END IF;
  IF p_size_bytes IS NULL OR p_size_bytes < 1 THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'size_bytes'; END IF;
  PERFORM public._import_set_media_state(p_media, 'uploaded');
  UPDATE public.import_media SET size_bytes = p_size_bytes, upload_id = NULL, updated_at = clock_timestamp() WHERE id = p_media;
  IF p_size_bytes > v_cap THEN
    UPDATE public.import_media SET error_code = 'file_too_large' WHERE id = p_media;
    PERFORM public._import_set_media_state(p_media, 'rejected');
    PERFORM public._import_event(v_m.batch_id, v_admin, 'media_rejected', jsonb_build_object('code', 'file_too_large'), v_m.row_id, p_media);
    RETURN 'rejected';
  END IF;
  PERFORM public._import_event(v_m.batch_id, v_admin, 'media_uploaded', jsonb_build_object('bytes', p_size_bytes), v_m.row_id, p_media);
  RETURN 'uploaded';
END
$function$;

-- The server-side verification of an uploaded file (a decode, a hash, a thumbnail): its result, or the reason it failed (`p_error`). The same
-- bytes twice in one row is `duplicate_media`. A photo must come with its hash and size; a video with its container.
CREATE OR REPLACE FUNCTION public._import_media_record_verification(
  p_media uuid, p_sha256 text, p_size_bytes bigint, p_phash text DEFAULT NULL, p_width integer DEFAULT NULL, p_height integer DEFAULT NULL,
  p_is_blank boolean DEFAULT NULL, p_container text DEFAULT NULL, p_error text DEFAULT NULL)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_m     public.import_media;
  v_code  text := p_error;
BEGIN
  SELECT m.* INTO v_m FROM public.import_media m WHERE m.id = p_media FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_media_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_m.state = 'verified' AND v_m.sha256 IS NOT DISTINCT FROM p_sha256 THEN RETURN 'verified'; END IF;
  IF v_m.state <> 'uploaded' THEN RAISE EXCEPTION 'import_media_wrong_state'; END IF;
  IF v_code IS NOT NULL AND v_code !~ '^[a-z][a-z0-9_]*$' THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'error'; END IF;
  IF v_code IS NULL THEN
    IF p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' OR p_size_bytes IS NULL OR p_size_bytes < 1 THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'sha256'; END IF;
    IF v_m.kind = 'image' AND (p_phash IS NULL OR p_phash !~ '^[0-9a-f]{16}$' OR p_width IS NULL OR p_height IS NULL OR p_width < 1 OR p_height < 1) THEN
      RAISE EXCEPTION 'invalid_input' USING DETAIL = 'image_facts';
    END IF;
    IF v_m.kind = 'video' AND p_container IS DISTINCT FROM v_m.ext THEN v_code := 'video_container_mismatch'; END IF;
    IF v_code IS NULL AND EXISTS (SELECT 1 FROM public.import_media o WHERE o.row_id = v_m.row_id AND o.id <> p_media AND o.sha256 = p_sha256 AND o.state IN ('verified', 'attached')) THEN
      v_code := 'duplicate_media';
    END IF;
  END IF;
  IF v_code IS NOT NULL THEN
    UPDATE public.import_media SET error_code = v_code WHERE id = p_media;
    PERFORM public._import_set_media_state(p_media, 'rejected');
    PERFORM public._import_event(v_m.batch_id, v_admin, 'media_rejected', jsonb_build_object('code', v_code), v_m.row_id, p_media);
    RETURN 'rejected';
  END IF;
  UPDATE public.import_media SET sha256 = p_sha256, size_bytes = p_size_bytes, phash = p_phash, width = p_width, height = p_height, is_blank = p_is_blank,
         container = p_container, checked_at = clock_timestamp(), error_code = NULL WHERE id = p_media;
  PERFORM public._import_set_media_state(p_media, 'verified');
  PERFORM public._import_event(v_m.batch_id, v_admin, 'media_verified', jsonb_build_object('bytes', p_size_bytes), v_m.row_id, p_media);
  RETURN 'verified';
END
$function$;

-- Drop a file (a wrong one, a rejected one, a cancelled batch's). An attached file is not dropped here: it is a listing's photo now.
CREATE OR REPLACE FUNCTION public._import_media_discard(p_media uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_m     public.import_media;
  v_b     public.import_batches;
BEGIN
  SELECT m.* INTO v_m FROM public.import_media m WHERE m.id = p_media FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_media_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_m.state = 'discarded' THEN RETURN; END IF;
  IF v_m.state = 'attached' THEN RAISE EXCEPTION 'import_media_attached'; END IF;
  SELECT b.* INTO v_b FROM public.import_batches b WHERE b.id = v_m.batch_id FOR SHARE;
  -- while committing too: a file the listing refused at attach is discarded by the commit run itself
  IF v_b.status NOT IN ('draft', 'committing', 'committed') THEN RAISE EXCEPTION 'import_batch_not_draft'; END IF;
  PERFORM public._import_set_media_state(p_media, 'discarded');
  UPDATE public.import_media SET is_cover = false WHERE id = p_media;
  PERFORM public._import_event(v_m.batch_id, v_admin, 'media_discarded', '{}'::jsonb, v_m.row_id, p_media);
END
$function$;

-- Where a verified file goes: `listings/<listing>/<media>.<ext>` (photos) or `videos/<listing>/<media>.<ext>`. Derived from the ids only, so a
-- retried copy overwrites the same object and a half-done attach can be finished. Needs the row's listing to exist.
CREATE OR REPLACE FUNCTION public._import_media_final_key(p_media uuid)
 RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_m public.import_media;
  v_listing uuid;
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  SELECT m.* INTO v_m FROM public.import_media m WHERE m.id = p_media;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_media_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT r.listing_id INTO v_listing FROM public.import_rows r WHERE r.id = v_m.row_id;
  IF v_listing IS NULL THEN RAISE EXCEPTION 'import_row_not_committed'; END IF;
  RETURN CASE v_m.kind WHEN 'image' THEN 'listings/' ELSE 'videos/' END || v_listing::text || '/' || v_m.id::text || '.' || v_m.ext;
END
$function$;

-- One staged file's facts for the upload and verification code (which key, which multipart upload, what state, the listing it will belong to).
-- Admin only. The browser never gets `upload_id` from here: the server uses it to sign parts and to complete.
CREATE OR REPLACE FUNCTION public._import_media_get(p_media uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v jsonb;
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  SELECT jsonb_build_object('id', m.id, 'batch_id', m.batch_id, 'row_id', m.row_id, 'kind', m.kind::text, 'state', m.state::text, 'file_name', m.file_name,
                            'ext', m.ext, 'content_type', m.content_type, 'staging_key', m.staging_key, 'declared_bytes', m.declared_bytes, 'upload_id', m.upload_id,
                            'size_bytes', m.size_bytes, 'sha256', m.sha256, 'error_code', m.error_code, 'final_key', m.final_key,
                            'listing_id', r.listing_id, 'batch_status', b.status::text)
    INTO v
    FROM public.import_media m JOIN public.import_rows r ON r.id = m.row_id JOIN public.import_batches b ON b.id = m.batch_id
   WHERE m.id = p_media;
  IF v IS NULL THEN RAISE EXCEPTION 'import_media_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN v;
END
$function$;

-- Attach a verified file to its row's listing (the caller has already copied the object to `_import_media_final_key`). Idempotent: the unique
-- `import_media_id` and the unique (listing, sha256) mean a file is attached once, whoever retries. Only a draft or rejected listing of the
-- batch's owner takes media; the photo limit is enforced here (the TypeScript check is not the only one); the first photo, or the one marked
-- as the cover, is the listing's primary.
CREATE OR REPLACE FUNCTION public._import_attach_media(p_media uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_m     public.import_media;
  v_r     public.import_rows;
  v_b     public.import_batches;
  v_l     record;
  v_key   text;
  v_lim   jsonb := public._import_limits();
  v_id    uuid;
  v_primary boolean;
BEGIN
  SELECT m.* INTO v_m FROM public.import_media m WHERE m.id = p_media FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_media_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_m.state = 'attached' THEN RETURN v_m.listing_media_id; END IF;
  IF v_m.state <> 'verified' THEN RAISE EXCEPTION 'import_media_wrong_state'; END IF;
  SELECT b.* INTO v_b FROM public.import_batches b WHERE b.id = v_m.batch_id FOR SHARE;
  IF v_b.status <> 'committing' THEN RAISE EXCEPTION 'import_batch_not_committing'; END IF;
  SELECT r.* INTO v_r FROM public.import_rows r WHERE r.id = v_m.row_id;
  IF v_r.state <> 'committed' OR v_r.listing_id IS NULL OR v_r.plan NOT IN ('new', 'updated') THEN RAISE EXCEPTION 'import_row_not_committed'; END IF;
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = v_r.listing_id FOR UPDATE;
  IF NOT FOUND OR v_l.owner_id <> v_b.owner_id THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_l.deleted_at IS NOT NULL OR v_l.status NOT IN ('draft', 'rejected') THEN RAISE EXCEPTION 'listing_not_editable'; END IF;
  v_key := public._import_media_final_key(p_media);

  IF v_m.kind = 'image' THEN
    IF (SELECT count(*) FROM public.listing_media lm WHERE lm.listing_id = v_l.id AND lm.media_type = 'image' AND lm.pending_revision_id IS NULL) >= (v_lim ->> 'max_photos')::integer THEN
      RAISE EXCEPTION 'too_many_photos';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.listing_media lm WHERE lm.listing_id = v_l.id AND lm.media_type = 'video' AND lm.status <> 'failed') THEN
    RAISE EXCEPTION 'video_exists';
  END IF;

  v_primary := v_m.kind = 'image' AND (v_m.is_cover OR NOT EXISTS (SELECT 1 FROM public.listing_media lm WHERE lm.listing_id = v_l.id AND lm.is_primary));
  IF v_primary THEN
    UPDATE public.listing_media SET is_primary = false WHERE listing_id = v_l.id AND is_primary;
  END IF;
  INSERT INTO public.listing_media (listing_id, storage_url, watermark_status, watermarked_url, upload_source, is_primary, sort_order, uploaded_by_id,
                                    media_type, provider, status, size_bytes, phash, width, height, is_blank, analyzed_at, content_sha256, import_media_id)
  VALUES (v_l.id, v_key, 'applied', v_key, 'owner_upload', v_primary, CASE v_m.kind WHEN 'video' THEN -1 ELSE v_m.position END, v_admin,
          v_m.kind, 'r2', 'ready', v_m.size_bytes, v_m.phash, v_m.width, v_m.height, v_m.is_blank,
          CASE v_m.kind WHEN 'image' THEN clock_timestamp() END, v_m.sha256, v_m.id)
  RETURNING id INTO v_id;
  UPDATE public.import_media SET listing_media_id = v_id, final_key = v_key, attached_at = clock_timestamp() WHERE id = p_media;
  PERFORM public._import_set_media_state(p_media, 'attached');
  PERFORM public._import_event(v_m.batch_id, v_admin, 'media_attached', jsonb_build_object('listing_id', v_l.id), v_m.row_id, p_media);
  RETURN v_id;
END
$function$;

-- 5e. rollback -----------------------------------------------------------------------------------------------------------------------
-- Undo a finished batch as far as it is safe: a listing THIS batch created that is still a draft nobody edited is archived and its reference
-- released (so a corrected re-import makes a fresh draft); every other listing stays exactly as it is, and the result says how many and why.
-- A listing the batch only updated is never touched. The staged and attached objects are left to the cleanup cron.
CREATE OR REPLACE FUNCTION public._import_rollback_batch(p_batch uuid, p_note text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := public._import_actor();
  v_b     public.import_batches;
  r       record;
  v_l     record;
  v_archived integer := 0;
  v_kept_status integer := 0;
  v_kept_edited integer := 0;
  v_summary jsonb;
BEGIN
  SELECT b.* INTO v_b FROM public.import_batches b WHERE b.id = p_batch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_batch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_b.status = 'rolled_back' THEN RETURN v_b.rollback_summary; END IF;
  IF v_b.status <> 'committed' THEN RAISE EXCEPTION 'import_batch_not_committed'; END IF;
  FOR r IN SELECT ir.id, ir.listing_id FROM public.import_rows ir
            WHERE ir.batch_id = p_batch AND ir.state = 'committed' AND ir.plan = 'new' AND ir.listing_id IS NOT NULL ORDER BY ir.row_number LOOP
    SELECT l.id, l.status, l.deleted_at, l.updated_at, l.imported_at, l.import_batch_id INTO v_l FROM public.listings l WHERE l.id = r.listing_id FOR UPDATE;
    IF NOT FOUND OR v_l.import_batch_id IS DISTINCT FROM p_batch THEN
      v_kept_edited := v_kept_edited + 1;  -- a later batch wrote it since: not this batch's to undo
    ELSIF v_l.status <> 'draft' OR v_l.deleted_at IS NOT NULL THEN
      v_kept_status := v_kept_status + 1;
    ELSIF v_l.updated_at IS DISTINCT FROM v_l.imported_at
          OR EXISTS (SELECT 1 FROM public.property_metadata pm WHERE pm.id = v_l.id AND pm.updated_at > v_l.imported_at) THEN
      v_kept_edited := v_kept_edited + 1;
    ELSE
      PERFORM public._transition_listing(v_l.id, 'archived', 'draft');
      UPDATE public.listings SET external_ref = NULL, import_content_hash = NULL WHERE id = v_l.id;
      v_archived := v_archived + 1;
    END IF;
  END LOOP;
  v_summary := jsonb_build_object('archived', v_archived, 'kept_not_draft', v_kept_status, 'kept_edited', v_kept_edited);
  UPDATE public.import_batches SET rolled_back_at = clock_timestamp(), rollback_summary = v_summary,
         note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note) WHERE id = p_batch;
  PERFORM public._import_set_batch_status(p_batch, 'rolled_back');
  PERFORM public._import_event(p_batch, v_admin, 'batch_rolled_back', v_summary);
  PERFORM public._import_audit('import_batch_rolled_back', p_batch, v_admin, jsonb_build_object('status', 'committed'),
                               jsonb_build_object('status', 'rolled_back', 'summary', v_summary), p_note);
  RETURN v_summary;
END
$function$;

-- 6. reads (staff-only: an admin; the tables themselves grant nothing) ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._import_batches_search(p_owner uuid DEFAULT NULL, p_status text DEFAULT NULL, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, owner_id uuid, owner_name text, business_name text, status text, label text, file_name text, created_by uuid,
               created_at timestamptz, confirmed_at timestamptz, committed_at timestamptz, rolled_back_at timestamptz, counts jsonb, total_count bigint)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  IF p_status IS NOT NULL AND p_status NOT IN ('draft', 'committing', 'committed', 'cancelled', 'rolled_back') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status'; END IF;
  RETURN QUERY
  SELECT b.id, b.owner_id, p.full_name, a.business_name, b.status::text, b.label, b.file_name, b.created_by, b.created_at, b.confirmed_at,
         b.committed_at, b.rolled_back_at, public._import_counts(b.id), count(*) OVER ()
    FROM public.import_batches b
    JOIN public.profiles p ON p.id = b.owner_id
    LEFT JOIN public.agency_profiles a ON a.profile_id = b.owner_id
   WHERE (p_owner IS NULL OR b.owner_id = p_owner) AND (p_status IS NULL OR b.status::text = p_status)
   ORDER BY b.created_at DESC, b.id
   LIMIT v_limit OFFSET v_offset;
END
$function$;

-- The picker: agency accounts by business name, person name or slug (or the exact id), with the reason one cannot be imported for.
-- Same eligibility function the batch door asks, so the picker never offers an account the door would refuse for a reason it can see.
CREATE OR REPLACE FUNCTION public._import_agencies_search(p_q text DEFAULT NULL, p_limit integer DEFAULT 10)
 RETURNS TABLE(profile_id uuid, full_name text, business_name text, slug text, status text, ineligible_reason text, import_batches bigint)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 25);
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_like text;
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  IF v_q IS NOT NULL AND length(v_q) > 100 THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'q'; END IF;
  v_like := CASE WHEN v_q IS NULL THEN NULL ELSE '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
  RETURN QUERY
  SELECT a.profile_id, p.full_name, a.business_name, a.slug, p.status::text, public._import_subject_eligible(a.profile_id, 'agency'),
         (SELECT count(*) FROM public.import_batches b WHERE b.owner_id = a.profile_id)
    FROM public.agency_profiles a
    JOIN public.profiles p ON p.id = a.profile_id
   WHERE p.deleted_at IS NULL
     AND (v_q IS NULL OR lower(a.business_name) LIKE v_like OR lower(coalesce(p.full_name, '')) LIKE v_like OR a.slug LIKE v_like OR a.profile_id::text = v_q)
   ORDER BY (public._import_subject_eligible(a.profile_id, 'agency') IS NULL) DESC, a.business_name, a.profile_id
   LIMIT v_limit;
END
$function$;

CREATE OR REPLACE FUNCTION public._import_batch_detail(p_batch uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v jsonb;
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  SELECT jsonb_build_object(
           'id', b.id, 'owner_id', b.owner_id, 'owner_name', p.full_name, 'business_name', a.business_name, 'source_kind', b.source_kind, 'origin', b.origin,
           'status', b.status, 'label', b.label, 'file_name', b.file_name, 'sheet_sha256', b.sheet_sha256, 'created_by', b.created_by,
           'confirmed_by', b.confirmed_by, 'confirmed_at', b.confirmed_at, 'committed_at', b.committed_at, 'cancelled_at', b.cancelled_at,
           'rolled_back_at', b.rolled_back_at, 'rollback_summary', b.rollback_summary, 'note', b.note, 'created_at', b.created_at,
           'owner_eligible', public._import_subject_eligible(b.owner_id, b.source_kind) IS NULL,
           'owner_ineligible_reason', public._import_subject_eligible(b.owner_id, b.source_kind),
           'counts', public._import_counts(b.id))
    INTO v
    FROM public.import_batches b JOIN public.profiles p ON p.id = b.owner_id LEFT JOIN public.agency_profiles a ON a.profile_id = b.owner_id
   WHERE b.id = p_batch;
  IF v IS NULL THEN RAISE EXCEPTION 'import_batch_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN v;
END
$function$;

-- A page of rows with their files. `p_outcome` is one of the six outcomes (`failed` is the state, the rest the plan).
CREATE OR REPLACE FUNCTION public._import_rows_page(p_batch uuid, p_outcome text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, row_number integer, external_ref text, outcome text, plan_reason text, state text, error_code text, error_detail text, errors jsonb,
               warnings jsonb, content jsonb, listing_id uuid, plan_listing_id uuid, decision text, media jsonb, total_count bigint)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  IF p_outcome IS NOT NULL AND p_outcome NOT IN ('new', 'updated', 'unchanged', 'skipped', 'review_required', 'failed') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'outcome'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.import_batches b WHERE b.id = p_batch) THEN RAISE EXCEPTION 'import_batch_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN QUERY
  SELECT r.id, r.row_number, r.external_ref, CASE WHEN r.state = 'failed' THEN 'failed' ELSE r.plan::text END, r.plan_reason, r.state::text, r.error_code,
         r.error_detail, r.errors, r.warnings, r.content, r.listing_id, r.plan_listing_id, r.decision,
         coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'file_name', m.file_name, 'position', m.position, 'is_cover', m.is_cover,
                                                        'state', m.state, 'staging_key', m.staging_key, 'size_bytes', m.size_bytes, 'width', m.width,
                                                        'height', m.height, 'error_code', m.error_code, 'final_key', m.final_key) ORDER BY m.position)
                     FROM public.import_media m WHERE m.row_id = r.id AND m.state <> 'discarded'), '[]'::jsonb),
         count(*) OVER ()
    FROM public.import_rows r
   WHERE r.batch_id = p_batch AND (p_outcome IS NULL OR CASE WHEN r.state = 'failed' THEN 'failed' ELSE r.plan::text END = p_outcome)
   ORDER BY r.row_number
   LIMIT v_limit OFFSET v_offset;
END
$function$;

-- 7. grants --------------------------------------------------------------------------------------------------------------------------
-- The doors and reads: an application session may EXECUTE them, and each one checks the caller is an (active) admin itself. The helpers
-- (status writers, the classifier, the content check, the event and audit writers) are for the doors only and are granted to nobody.
DO $grants$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_import_create_batch', '_import_move_batch', '_import_save_rows', '_import_decide_row', '_import_fail_row', '_import_commit_row',
                         '_import_media_declare', '_import_media_set_upload_id', '_import_media_mark_uploaded', '_import_media_record_verification',
                         '_import_media_discard', '_import_media_final_key', '_import_media_get', '_import_attach_media', '_import_rollback_batch',
                         '_import_batches_search', '_import_agencies_search', '_import_batch_detail', '_import_rows_page')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_import_limits', '_import_actor', '_import_subject_eligible', '_import_event', '_import_audit', '_import_set_batch_status',
                         '_import_set_row_state', '_import_set_media_state', '_import_content_problem', '_import_classify', '_import_counts')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END
$grants$;
