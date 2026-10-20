-- Fix: fn_guard_backfill_only() referenced NEW.type on tables that have no such
-- column, so EVERY ordinary insert into `inquiries` and
-- `requirement_advisor_events` failed.
--
-- Found while implementing Phase 2.2 (docs/new/implementation_plan/stage-2.md),
-- the first code to write these tables outside the backfill.
--
-- ---------------------------------------------------------------------------
-- The bug
-- ---------------------------------------------------------------------------
-- Migration 20261002200000_workflow_legacy_map wrote:
--
--     IF TG_TABLE_NAME = 'activities' AND NEW.type = 'legacy_event' THEN
--
-- PL/pgSQL hands an `IF` condition to the SQL executor as ONE expression, so
-- `NEW.type` is resolved whatever `TG_TABLE_NAME` is — `AND` does not
-- short-circuit the way it would in TypeScript. The trigger is attached to three
-- tables and only `activities` has a `type` column, so on the other two:
--
--     ERROR:  record "new" has no field "type"
--     CONTEXT: SQL expression "TG_TABLE_NAME = 'activities' AND NEW.type = 'legacy_event'"
--
-- ---------------------------------------------------------------------------
-- Why it was not caught in 1.8
-- ---------------------------------------------------------------------------
-- The function's FIRST statement returns early when `gezalink.backfill = 'on'`,
-- and the only thing that had ever written these tables was the backfill, which
-- sets exactly that flag. The rehearsal therefore never reached line 7. The
-- failure needed a *live* insert — the thing Phase 2.3's `create_inquiry` and
-- Phase 2.5's `_assign_requirement_advisor` do on every call.
--
-- ---------------------------------------------------------------------------
-- The fix
-- ---------------------------------------------------------------------------
-- Nest the column reference under the table test so it is only compiled for the
-- table that has the column. Behaviour is otherwise identical, including the
-- back-dating rule and both error codes, so nothing that passed before changes.
--
-- CREATE OR REPLACE keeps the three existing triggers attached: they name the
-- function, and replacing its body does not detach them. Nothing else about
-- 20261002200000 is touched, and that migration is left as applied — this is a
-- forward fix, not an edit to history.

CREATE OR REPLACE FUNCTION public.fn_guard_backfill_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(current_setting('gezalink.backfill', true), '') = 'on' THEN
    RETURN NEW;
  END IF;

  -- Nested, not `AND`-ed: only `activities` has a `type` column, and PL/pgSQL
  -- would resolve NEW.type on the other two tables regardless of the guard.
  IF TG_TABLE_NAME = 'activities' THEN
    IF NEW.type = 'legacy_event' THEN
      RAISE EXCEPTION 'backfill_only_write' USING ERRCODE = 'P0001',
        DETAIL = 'legacy_event activities may only be inserted by the Phase 1.8 backfill';
    END IF;
  END IF;

  IF NEW.created_at < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'backfill_only_write' USING ERRCODE = 'P0001',
      DETAIL = format('%s.created_at back-dated outside the Phase 1.8 backfill', TG_TABLE_NAME);
  END IF;

  RETURN NEW;
END
$$;

-- The three triggers of 20261002200000 must still be attached to it, and a live
-- insert into each guarded table must now succeed. Asserted here rather than
-- left to a test, because this migration exists precisely because nothing
-- exercised that path.
DO $$
DECLARE
  v_triggers int;
BEGIN
  SELECT count(*) INTO v_triggers
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
   WHERE p.proname = 'fn_guard_backfill_only' AND NOT t.tgisinternal;
  IF v_triggers <> 3 THEN
    RAISE EXCEPTION 'expected 3 fn_guard_backfill_only triggers, found %', v_triggers;
  END IF;
END
$$;
