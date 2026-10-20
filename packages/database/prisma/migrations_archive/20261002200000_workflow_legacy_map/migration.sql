-- Workflow rewrite, Phase 1.8: Backfill script support (history-preserving)
-- (docs/new/implementation_plan/stage-1.md §Phase 1.8, workflow_diagnosis.md §8, D9).
--
-- Two PERMANENT tables that record, for every legacy CRM row, where its meaning
-- landed in the target model:
--
--   legacy_record_map    one row per (source row -> target row) relationship.
--                         Never dropped (replaces the superseded workflow_backfill_map,
--                         which Stage 5.3 was going to drop; this one survives it).
--   legacy_crm_archive   a full JSON snapshot of every row of every dropped table,
--                         plus the dropped column values of kept tables. Append-only.
--
-- Both are written only by scripts/backfill-workflow-v2.ts (Stage 2 initial run,
-- Stage 5.1 final delta) and read only through get_legacy_record() (super_admin).
-- No workflow code reads either at runtime.
--
-- This migration also adds the "backfill-only write" guard the backfill needs on
-- three tables it back-dates or writes history-only rows into
-- (stage-1.md §1.8 "Rules": "Both are written with set_config('gezalink.backfill',
-- 'on', true), and a trigger rejects either outside that flag"):
--   - activities.type = 'legacy_event'              (Phase 1.8 step 7, 13, 14)
--   - a back-dated created_at on activities, requirement_advisor_events or
--     inquiries                                      (Phase 1.8 steps 3, 5, 6, 14)
-- Live code never sets created_at explicitly (it relies on the column DEFAULT), so
-- this is additive: the guard only fires on a value far enough in the past that it
-- could only have been set on purpose.
--
-- Checked against infra/postgres/extracted/live-schema.sql (extracted 2026-10-02):
--   - neither table name, nor any constraint/index/function/trigger name below,
--     exists in `public`;
--   - "legacy_record_map" replaces the never-shipped "workflow_backfill_map" name
--     stage-1.md's own history mentions — that name was never created on any target;
--   - get_legacy_record / fn_guard_backfill_only do not exist;
--   - the three guarded tables (activities, requirement_advisor_events, inquiries)
--     come from 20261002150000_workflow_requirements / 20261002160000_workflow_inquiries_activities.

-- ---------------------------------------------------------------------------
-- legacy_record_map
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."legacy_record_map" (
    "id"           UUID NOT NULL DEFAULT gen_random_uuid(),
    "source_table" TEXT NOT NULL,
    "source_id"    UUID NOT NULL,
    -- 'customers' | 'property_requirements' | 'requirement_listings' | 'inquiries'
    -- | 'activities' | 'requirement_advisor_events' | 'follow_ups' | <same table> | 'none'
    "target_table" TEXT NOT NULL,
    -- NULL only for relation = 'archived_only'.
    "target_id"    UUID,
    "relation"     TEXT NOT NULL,
    "note"         TEXT,
    "migrated_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "legacy_record_map_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_legacy_map_relation" CHECK ("relation" IN (
        'customer', 'requirement', 'inquiry', 'interaction', 'timeline',
        'advisor_history', 'same_row', 'follow_up', 'archived_only')),
    CONSTRAINT "ck_legacy_map_archived_only_note" CHECK (
        "relation" <> 'archived_only' OR ("note" IS NOT NULL AND "target_id" IS NULL)),
    CONSTRAINT "ck_legacy_map_target_present" CHECK (
        "relation" = 'archived_only' OR "target_id" IS NOT NULL)
);

-- Idempotency key. A functional unique index (coalesce over a nullable column) is
-- not expressible in Prisma, so it is raw SQL only, same posture as the partial
-- unique index on customer_contacts (Phase 1.2).
CREATE UNIQUE INDEX "uq_legacy_map" ON "public"."legacy_record_map"
    ("source_table", "source_id", "target_table", "relation",
     coalesce("target_id", '00000000-0000-0000-0000-000000000000'::uuid));

-- The idempotency check's own lookup shape (per source row, before the insert).
CREATE INDEX "ix_legacy_map_source" ON "public"."legacy_record_map" ("source_table", "source_id");
CREATE INDEX "ix_legacy_map_target" ON "public"."legacy_record_map" ("target_table", "target_id");

-- ---------------------------------------------------------------------------
-- legacy_crm_archive
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."legacy_crm_archive" (
    "source_table" TEXT NOT NULL,
    "source_id"    UUID NOT NULL,
    "row_data"     JSONB NOT NULL,
    "archived_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "legacy_crm_archive_pkey" PRIMARY KEY ("source_table", "source_id", "archived_at")
);

CREATE INDEX "ix_legacy_crm_archive_source" ON "public"."legacy_crm_archive" ("source_table", "source_id");

-- ---------------------------------------------------------------------------
-- RBAC: deny-all, same block as every Stage 1 table. service_role (the backfill
-- script's connection) gets DML; nothing else gets anything.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH t IN ARRAY ARRAY['legacy_record_map', 'legacy_crm_archive']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    IF has_owner THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO gezalink_owner', t);
    END IF;

    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
    END IF;
  END LOOP;
END
$$;

COMMENT ON TABLE public.legacy_record_map IS
  'Workflow rewrite (Phase 1.8, D9): one row per (legacy row -> target row) relationship. '
  'Permanent — never dropped, unlike the legacy tables themselves. Written only by '
  'scripts/backfill-workflow-v2.ts; read only via get_legacy_record() (super_admin).';
COMMENT ON TABLE public.legacy_crm_archive IS
  'Workflow rewrite (Phase 1.8, D9): append-only JSON snapshot of every row of every '
  'dropped legacy CRM table, plus dropped column values of kept tables. Never read by '
  'workflow code; auditor/compliance record only, via get_legacy_record() (super_admin).';

-- ---------------------------------------------------------------------------
-- get_legacy_record: the one read path (super_admin only)
-- ---------------------------------------------------------------------------

CREATE FUNCTION public.get_legacy_record(p_source_table text, p_source_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_map     jsonb;
  v_archive jsonb;
BEGIN
  PERFORM public._require_staff(ARRAY['super_admin']);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'target_table', m.target_table, 'target_id', m.target_id,
           'relation', m.relation, 'note', m.note, 'migrated_at', m.migrated_at)
           ORDER BY m.migrated_at), '[]'::jsonb)
    INTO v_map
    FROM public.legacy_record_map m
   WHERE m.source_table = p_source_table AND m.source_id = p_source_id;

  SELECT a.row_data INTO v_archive
    FROM public.legacy_crm_archive a
   WHERE a.source_table = p_source_table AND a.source_id = p_source_id
   ORDER BY a.archived_at DESC
   LIMIT 1;

  RETURN jsonb_build_object('source_table', p_source_table, 'source_id', p_source_id,
                             'map', v_map, 'archive', v_archive);
END
$$;

-- ---------------------------------------------------------------------------
-- Backfill-only write guard
-- ---------------------------------------------------------------------------
-- Only the backfill script (gezalink.backfill = 'on') may insert a legacy_event
-- activity, or back-date created_at on activities / requirement_advisor_events /
-- inquiries. Live code never sets created_at explicitly, so the back-dating check
-- (more than a minute behind the clock) cannot fire on an ordinary write.

CREATE FUNCTION public.fn_guard_backfill_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(current_setting('gezalink.backfill', true), '') = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'activities' AND NEW.type = 'legacy_event' THEN
    RAISE EXCEPTION 'backfill_only_write' USING ERRCODE = 'P0001',
      DETAIL = 'legacy_event activities may only be inserted by the Phase 1.8 backfill';
  END IF;

  IF NEW.created_at < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'backfill_only_write' USING ERRCODE = 'P0001',
      DETAIL = format('%s.created_at back-dated outside the Phase 1.8 backfill', TG_TABLE_NAME);
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER "trg_backfill_only_activities"
    BEFORE INSERT ON "public"."activities"
    FOR EACH ROW EXECUTE FUNCTION public.fn_guard_backfill_only();

CREATE TRIGGER "trg_backfill_only_requirement_advisor_events"
    BEFORE INSERT ON "public"."requirement_advisor_events"
    FOR EACH ROW EXECUTE FUNCTION public.fn_guard_backfill_only();

CREATE TRIGGER "trg_backfill_only_inquiries"
    BEFORE INSERT ON "public"."inquiries"
    FOR EACH ROW EXECUTE FUNCTION public.fn_guard_backfill_only();

-- ---------------------------------------------------------------------------
-- RBAC for the two new functions: owned like every other function on the
-- self-hosted target. get_legacy_record is callable by service_role (the portal
-- Server Action that will wrap it is written when Stage 6 needs it); the trigger
-- function is callable by nobody directly.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  IF has_owner THEN
    ALTER FUNCTION public.get_legacy_record(text, uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public.fn_guard_backfill_only() OWNER TO gezalink_owner;
  END IF;

  REVOKE ALL ON FUNCTION public.get_legacy_record(text, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.fn_guard_backfill_only() FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.get_legacy_record(text, uuid) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.fn_guard_backfill_only() FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.get_legacy_record(text, uuid) TO service_role;
    -- fn_guard_backfill_only is a trigger function: nobody needs EXECUTE on it,
    -- not even service_role (Postgres invokes trigger functions directly).
    REVOKE ALL ON FUNCTION public.fn_guard_backfill_only() FROM service_role;
  END IF;
END
$$;
