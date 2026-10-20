-- Workflow rewrite, Phase 1.6: Transition guards and integrity triggers
-- (docs/new/implementation_plan/stage-1.md §Phase 1.6).
--
-- Makes "no module mutates status directly" a database fact, for Prisma and SQL
-- writers alike, and adds the row-level integrity rules the target model needs.
--
--   workflow_transitions          reference data: the legal (from, to) edges per entity
--   fn_guard_status_transition    ONE table-driven guard, attached as four triggers:
--     trg_requirement_transition_guard   property_requirements.status
--     trg_offer_transition_guard         offers.status_v2            (expand-phase twin)
--     trg_showing_transition_guard       showing_requests.status_v2  (expand-phase twin)
--     trg_customer_transition_guard      customers.status
--   trg_showing_executor_rules    executor frozen once started; executed_by_id rules (D6)
--   trg_showing_executor_audit    audit_logs 'showing_executor_changed' per executor change
--   trg_requirement_touch_*       last_activity_at from activities / inquiries /
--                                 showing_requests / offer_events (the expiry clock)
--   trg_audit_legacy_actions      rejects legacy CRM AuditAction values — created
--                                 DISABLED; Stage 2 enables it
--   trg_agreement_rules           agreements.filled_by_id / offer_id frozen once set (D10)
--   trg_customer_merged_readonly_*  no new requirement/inquiry/offer on a merged customer
--   trg_customer_blocked_*        no SELF-SERVE requirement/offer for a blocked customer
--
-- ---------------------------------------------------------------------------
-- The session-variable contract (transaction-local GUCs; nothing else sets them)
-- ---------------------------------------------------------------------------
--   gezalink.transition  = '<entity>'  set with set_config(..., true) ONLY inside the
--                          sanctioned _transition_* functions (Phase 1.7). The guard
--                          requires it to equal the entity being changed. The
--                          functions MUST reset it to '' right after their UPDATE:
--                          the value is transaction-scoped, and left set it would
--                          license every later status UPDATE of that entity in the
--                          same transaction.
--   gezalink.actor       = '<profile uuid>'  who is acting; read by the executor audit.
--                          Falls back to auth.uid() (today's RPCs set request.jwt.claims).
--   gezalink.actor_kind  = 'customer'  set by consumer (self-serve) RPCs only.
--   gezalink.backfill    = 'on'  Phase 1.8 only (see executed_by_id below).
-- These are integrity guards against code paths that bypass the domain functions,
-- not a privilege boundary: anyone who can run arbitrary SQL as service_role can
-- also set a GUC. Client roles cannot write any guarded table directly (offers and
-- showing_requests have no INSERT/UPDATE grant or policy for anon/authenticated;
-- the new tables are deny-all), and set_config is not exposed through PostgREST.
--
-- ---------------------------------------------------------------------------
-- Guard semantics
-- ---------------------------------------------------------------------------
-- BEFORE UPDATE OF <col> ... WHEN (OLD.<col> IS DISTINCT FROM NEW.<col>), so a
-- write that leaves the value unchanged (Prisma writing a full record, SET status =
-- status) is not a transition and is not checked. A real change raises
-- 'illegal_transition' unless the session variable names the entity AND:
--   - (OLD, NEW) is a row in workflow_transitions, or
--   - OLD is NULL (only possible on the two *_v2 twins, which start NULL during
--     expand): the first value is set through the sanctioned path (Phase 1.8's
--     backfill and Stage 2's RPCs both go through _transition_offer/_showing),
--     to any status — there is no edge to check against.
-- NEW = NULL (un-setting a status) is always illegal. Terminal states have no
-- outgoing rows, so they are immutable by construction. INSERT is not guarded
-- (stage-1.md guards mutation; creation is the domain functions' business).
--
-- Old code is unaffected: today's writers change offers.status and
-- showing_requests.status (the legacy columns), never status_v2; and nothing
-- writes property_requirements or customers yet.
--
-- ---------------------------------------------------------------------------
-- Deviations from / precisions on stage-1.md, deliberate
-- ---------------------------------------------------------------------------
-- 1. The executor audit is a separate AFTER trigger (trg_showing_executor_audit),
--    not part of the BEFORE trigger: an AFTER trigger records the row as finally
--    written, after every BEFORE trigger, and only for a statement that succeeded.
-- 2. "Frozen once set" (executor after start, executed_by_id, agreements.filled_by_id
--    and offer_id) still lets the column follow its OWN foreign-key action: these
--    FKs are ON DELETE SET NULL / ON UPDATE CASCADE (fk_showing_rep,
--    fk_showing_executed_by, fk_agreement_filled_by, fk_agreement_offer), and a
--    hard freeze would make a profile undeletable, with a trigger error instead of
--    an FK one. A change is exempt only when the OLD referenced row no longer
--    exists, which is exactly the RI-action case and nothing a caller can arrange.
-- 3. Executor freeze, during expand, is judged on BOTH status columns: the showing
--    is started/terminal if status_v2 OR the legacy status says so (OLD or NEW).
--    Today only scheduling.ts / subcity-field.ts write assigned_rep_id, and only on
--    INSERT, so no current code path is affected.
-- 4. executed_by_id may also be set (still only to the executor) when
--    gezalink.backfill = 'on': Phase 1.8 step 9 stamps it on showings that started
--    long ago, which is not a "transition into in_progress". New codes:
--    'executed_by_frozen' (rule c; stage-1.md names only executor_frozen and
--    executed_by_mismatch), 'customer_merged', 'customer_blocked'.
-- 5. trg_customer_merged_readonly also fires on UPDATE OF customer_id, not only
--    INSERT: Phase 1.8 attaches customers to existing offers by UPDATE, and pointing
--    an existing row at a merged customer is the same hole as creating one there.
--    The customer row is read FOR SHARE, which conflicts with a concurrent merge's
--    UPDATE, so a merge cannot slip in between the check and the write.
-- 6. trg_audit_legacy_actions is created now but DISABLED (stage-1.md: "enabled in
--    Stage 2, not here, so old code keeps working during expand"). Stage 2 runs
--    ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_legacy_actions.
--
-- Behaviour change for old code, intended: trg_agreement_rules rejects
-- save_agreement_draft / saveAgreementDraft when a DIFFERENT actor re-saves an
-- existing client_draft_id (both write filled_by_id = caller on update). That is
-- the client_draft_id hijack (diagnosis §6 item 12). A re-save by the original
-- filler writes the same value and passes. offer_id has no writer yet.
--
-- Checked against infra/postgres/extracted/live-schema.sql (extracted 2026-10-02,
-- server 17.6) and the replica:
--   - no table, trigger or function named here exists; live trigger functions use
--     the fn_ prefix (fn_set_geo_from_listing, fn_lock_transaction_financials), so
--     these do too;
--   - existing triggers on the touched tables: trg_showings_geo (BEFORE INSERT OR
--     UPDATE OF listing_id on showing_requests) only; none on offers, offer_events,
--     agreements, audit_logs;
--   - audit_logs(action "AuditAction", entity_type text, entity_id uuid NOT NULL,
--     actor_id uuid, old_value jsonb, new_value jsonb, note text); entity_type
--     'showing_request' is the existing convention (28 uses in packages/api);
--   - 'showing_executor_changed' comes from 20261002130000_workflow_enums (committed
--     there, so usable here);
--   - the legacy AuditAction values matched by '^(lead|contact_attempt|property_request|callback)_'
--     are exactly the 17 CRM ones; nothing else in the enum has those prefixes;
--   - showing_requests, offer_events, activities, inquiries all have created_at.
--
-- Trigger functions are SECURITY DEFINER with search_path = public, because the
-- touch and audit triggers write tables (property_requirements, audit_logs) that a
-- writer of the triggering table need not be able to write. They are owned by
-- gezalink_owner where that role exists (self-hosted), like every other function
-- there, and EXECUTE is revoked from everyone (a trigger function cannot be called
-- directly anyway).

-- ---------------------------------------------------------------------------
-- workflow_transitions — reference data, read-only
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."workflow_transitions" (
    "entity"      TEXT NOT NULL,
    "from_status" TEXT NOT NULL,
    "to_status"   TEXT NOT NULL,

    CONSTRAINT "workflow_transitions_pkey" PRIMARY KEY ("entity", "from_status", "to_status"),
    CONSTRAINT "ck_workflow_transition_entity"
        CHECK ("entity" IN ('requirement', 'offer', 'showing', 'customer')),
    CONSTRAINT "ck_workflow_transition_not_self" CHECK ("from_status" <> "to_status")
);

INSERT INTO "public"."workflow_transitions" ("entity", "from_status", "to_status") VALUES
    -- Requirement. fulfilled / cancelled / expired are terminal: a returning
    -- customer gets a NEW requirement.
    ('requirement', 'new',        'qualifying'),
    ('requirement', 'new',        'active'),
    ('requirement', 'new',        'cancelled'),
    ('requirement', 'qualifying', 'active'),
    ('requirement', 'qualifying', 'cancelled'),
    ('requirement', 'active',     'paused'),
    ('requirement', 'active',     'fulfilled'),
    ('requirement', 'active',     'cancelled'),
    ('requirement', 'active',     'expired'),
    ('requirement', 'paused',     'active'),
    ('requirement', 'paused',     'fulfilled'),
    ('requirement', 'paused',     'cancelled'),
    ('requirement', 'paused',     'expired'),
    -- Offer (status_v2). submitted = the property side's turn; countered = the
    -- customer's turn. rejected / withdrawn / expired / fell_through are terminal.
    ('offer', 'draft',     'submitted'),
    ('offer', 'draft',     'withdrawn'),
    ('offer', 'submitted', 'countered'),
    ('offer', 'submitted', 'accepted'),
    ('offer', 'submitted', 'rejected'),
    ('offer', 'submitted', 'withdrawn'),
    ('offer', 'submitted', 'expired'),
    ('offer', 'countered', 'submitted'),
    ('offer', 'countered', 'accepted'),
    ('offer', 'countered', 'rejected'),
    ('offer', 'countered', 'withdrawn'),
    ('offer', 'countered', 'expired'),
    ('offer', 'accepted',  'fell_through'),
    -- Showing (status_v2). Rescheduling changes scheduled_at, not status.
    -- completed / cancelled / no_show are terminal.
    ('showing', 'requested',   'confirmed'),
    ('showing', 'requested',   'cancelled'),
    ('showing', 'confirmed',   'in_progress'),
    ('showing', 'confirmed',   'cancelled'),
    ('showing', 'in_progress', 'completed'),
    ('showing', 'in_progress', 'no_show'),
    ('showing', 'in_progress', 'cancelled'),
    -- Customer: every pair of the three states, both ways.
    ('customer', 'active',   'inactive'),
    ('customer', 'inactive', 'active'),
    ('customer', 'active',   'blocked'),
    ('customer', 'blocked',  'active'),
    ('customer', 'inactive', 'blocked'),
    ('customer', 'blocked',  'inactive');

-- Every seeded label must be a real label of the entity's enum. A cast failure
-- aborts the migration, so a typo cannot ship as an edge that never matches.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM public.workflow_transitions LOOP
    CASE r.entity
      WHEN 'requirement' THEN PERFORM r.from_status::public."RequirementStatus", r.to_status::public."RequirementStatus";
      WHEN 'offer'       THEN PERFORM r.from_status::public."OfferStatusV2",     r.to_status::public."OfferStatusV2";
      WHEN 'showing'     THEN PERFORM r.from_status::public."ShowingStatusV2",   r.to_status::public."ShowingStatusV2";
      WHEN 'customer'    THEN PERFORM r.from_status::public."CustomerStatus",    r.to_status::public."CustomerStatus";
    END CASE;
  END LOOP;
END
$$;

COMMENT ON TABLE public.workflow_transitions IS
  'Workflow rewrite (Phase 1.6): the legal status edges per entity, read by '
  'fn_guard_status_transition. Reference data, seeded by migration; read-only.';

-- ---------------------------------------------------------------------------
-- The transition guard (one function, four triggers)
-- ---------------------------------------------------------------------------
-- TG_ARGV[0] = entity name (must equal gezalink.transition), TG_ARGV[1] = column.

CREATE FUNCTION public.fn_guard_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity text := TG_ARGV[0];
  v_col    text := TG_ARGV[1];
  v_from   text := to_jsonb(OLD) ->> v_col;
  v_to     text := to_jsonb(NEW) ->> v_col;
BEGIN
  IF v_from IS NOT DISTINCT FROM v_to THEN
    RETURN NEW;
  END IF;

  IF coalesce(current_setting('gezalink.transition', true), '') <> v_entity
     OR v_to IS NULL
     OR (v_from IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM public.workflow_transitions t
            WHERE t.entity = v_entity AND t.from_status = v_from AND t.to_status = v_to))
  THEN
    RAISE EXCEPTION 'illegal_transition' USING
      ERRCODE = 'P0001',
      DETAIL  = format('%s %s: %s -> %s', v_entity, NEW.id, coalesce(v_from, 'NULL'), coalesce(v_to, 'NULL'));
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER "trg_requirement_transition_guard"
    BEFORE UPDATE OF "status" ON "public"."property_requirements"
    FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status")
    EXECUTE FUNCTION public.fn_guard_status_transition('requirement', 'status');

CREATE TRIGGER "trg_offer_transition_guard"
    BEFORE UPDATE OF "status_v2" ON "public"."offers"
    FOR EACH ROW WHEN (OLD."status_v2" IS DISTINCT FROM NEW."status_v2")
    EXECUTE FUNCTION public.fn_guard_status_transition('offer', 'status_v2');

CREATE TRIGGER "trg_showing_transition_guard"
    BEFORE UPDATE OF "status_v2" ON "public"."showing_requests"
    FOR EACH ROW WHEN (OLD."status_v2" IS DISTINCT FROM NEW."status_v2")
    EXECUTE FUNCTION public.fn_guard_status_transition('showing', 'status_v2');

CREATE TRIGGER "trg_customer_transition_guard"
    BEFORE UPDATE OF "status" ON "public"."customers"
    FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status")
    EXECUTE FUNCTION public.fn_guard_status_transition('customer', 'status');

-- ---------------------------------------------------------------------------
-- Showing executor rules (D6)
-- ---------------------------------------------------------------------------
-- (a) The executor (assigned_rep_id; executor_id after Stage 5.3) may change only
--     while the showing is requested/confirmed. Once started or terminal, on either
--     status column, before or after this update: 'executor_frozen'.
-- (b) executed_by_id may be set only on the transition into in_progress (status_v2),
--     and only to the executor as of this update: 'executed_by_mismatch'.
-- (c) Once set, executed_by_id never changes: 'executed_by_frozen'.
-- (a)/(c) exempt the column's own FK action (header, deviation 2).
-- None of this touches property_requirements.

CREATE FUNCTION public.fn_showing_executor_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_started_states text[] := ARRAY['in_progress', 'completed', 'cancelled', 'no_show', 'bypassed'];
BEGIN
  -- (a)
  IF OLD.assigned_rep_id IS DISTINCT FROM NEW.assigned_rep_id
     AND (   OLD.status::text = ANY (v_started_states) OR NEW.status::text = ANY (v_started_states)
          OR coalesce(OLD.status_v2::text = ANY (v_started_states), false)
          OR coalesce(NEW.status_v2::text = ANY (v_started_states), false))
     AND NOT (OLD.assigned_rep_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.assigned_rep_id))
  THEN
    RAISE EXCEPTION 'executor_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
  END IF;

  IF OLD.executed_by_id IS DISTINCT FROM NEW.executed_by_id THEN
    IF OLD.executed_by_id IS NOT NULL THEN
      -- (c)
      IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.executed_by_id) THEN
        RAISE EXCEPTION 'executed_by_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
      END IF;
    ELSIF NEW.executed_by_id IS DISTINCT FROM NEW.assigned_rep_id
       OR NOT (   (NEW.status_v2 IS NOT DISTINCT FROM 'in_progress' AND OLD.status_v2 IS DISTINCT FROM 'in_progress')
               OR coalesce(current_setting('gezalink.backfill', true), '') = 'on')
    THEN
      -- (b)
      RAISE EXCEPTION 'executed_by_mismatch' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
    END IF;
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER "trg_showing_executor_rules"
    BEFORE UPDATE ON "public"."showing_requests"
    FOR EACH ROW
    WHEN (OLD."assigned_rep_id" IS DISTINCT FROM NEW."assigned_rep_id"
       OR OLD."executed_by_id"  IS DISTINCT FROM NEW."executed_by_id")
    EXECUTE FUNCTION public.fn_showing_executor_rules();

-- (d) Every executor change is audited. Actor: gezalink.actor, else auth.uid()
-- (today's SECURITY DEFINER RPCs run with request.jwt.claims), else NULL = system.
-- A malformed gezalink.actor is ignored rather than failing the caller's write.

CREATE FUNCTION public.fn_showing_executor_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_txt text := nullif(current_setting('gezalink.actor', true), '');
  v_actor     uuid;
BEGIN
  IF v_actor_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_actor := v_actor_txt::uuid;
  ELSE
    v_actor := auth.uid();
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
  VALUES ('showing_executor_changed', 'showing_request', NEW.id, v_actor,
          jsonb_build_object('executor_id', OLD.assigned_rep_id),
          jsonb_build_object('executor_id', NEW.assigned_rep_id));

  RETURN NULL;
END
$$;

CREATE TRIGGER "trg_showing_executor_audit"
    AFTER UPDATE OF "assigned_rep_id" ON "public"."showing_requests"
    FOR EACH ROW WHEN (OLD."assigned_rep_id" IS DISTINCT FROM NEW."assigned_rep_id")
    EXECUTE FUNCTION public.fn_showing_executor_audit();

-- ---------------------------------------------------------------------------
-- Requirement touch: the expiry clock lives in one place
-- ---------------------------------------------------------------------------
-- last_activity_at = greatest(last_activity_at, NEW.created_at), not now(), so
-- back-dated history from the Phase 1.8 backfill keeps its real recency
-- (diagnosis §8.4). offer_events carry no requirement; it is read from the offer.
-- The UPDATE does not touch status, so the transition guard is not involved.

CREATE FUNCTION public.fn_requirement_touch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_requirement uuid;
  v_at          timestamptz := (to_jsonb(NEW) ->> 'created_at')::timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'offer_events' THEN
    SELECT o.requirement_id INTO v_requirement FROM public.offers o WHERE o.id = NEW.offer_id;
  ELSE
    v_requirement := (to_jsonb(NEW) ->> 'requirement_id')::uuid;
  END IF;

  IF v_requirement IS NOT NULL AND v_at IS NOT NULL THEN
    UPDATE public.property_requirements
       SET last_activity_at = v_at
     WHERE id = v_requirement
       AND last_activity_at < v_at;
  END IF;

  RETURN NULL;
END
$$;

CREATE TRIGGER "trg_requirement_touch_activity"
    AFTER INSERT ON "public"."activities"
    FOR EACH ROW WHEN (NEW."requirement_id" IS NOT NULL)
    EXECUTE FUNCTION public.fn_requirement_touch();

CREATE TRIGGER "trg_requirement_touch_inquiry"
    AFTER INSERT ON "public"."inquiries"
    FOR EACH ROW WHEN (NEW."requirement_id" IS NOT NULL)
    EXECUTE FUNCTION public.fn_requirement_touch();

CREATE TRIGGER "trg_requirement_touch_showing"
    AFTER INSERT ON "public"."showing_requests"
    FOR EACH ROW WHEN (NEW."requirement_id" IS NOT NULL)
    EXECUTE FUNCTION public.fn_requirement_touch();

CREATE TRIGGER "trg_requirement_touch_offer_event"
    AFTER INSERT ON "public"."offer_events"
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_requirement_touch();

-- ---------------------------------------------------------------------------
-- Legacy CRM audit actions (created DISABLED; Stage 2 enables)
-- ---------------------------------------------------------------------------
-- Historical rows keep their values unchanged (diagnosis D9 principle 4); this
-- only stops NEW rows once Stage 2's code no longer writes them.

CREATE FUNCTION public.fn_audit_legacy_actions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.action::text ~ '^(lead|contact_attempt|property_request|callback)_' THEN
    RAISE EXCEPTION 'legacy_audit_action' USING ERRCODE = 'P0001', DETAIL = NEW.action::text;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "trg_audit_legacy_actions"
    BEFORE INSERT ON "public"."audit_logs"
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_audit_legacy_actions();

ALTER TABLE "public"."audit_logs" DISABLE TRIGGER "trg_audit_legacy_actions";

-- ---------------------------------------------------------------------------
-- Agreement rules (D10): filled_by_id and offer_id never change once set
-- ---------------------------------------------------------------------------
-- Closes the client_draft_id hijack (diagnosis §6 item 12). The FK-action
-- exemption is header deviation 2.

CREATE FUNCTION public.fn_agreement_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (OLD.filled_by_id IS NOT NULL AND OLD.filled_by_id IS DISTINCT FROM NEW.filled_by_id
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.filled_by_id))
  OR (OLD.offer_id IS NOT NULL AND OLD.offer_id IS DISTINCT FROM NEW.offer_id
      AND EXISTS (SELECT 1 FROM public.offers o WHERE o.id = OLD.offer_id))
  THEN
    RAISE EXCEPTION 'agreement_frozen_field' USING ERRCODE = 'P0001', DETAIL = format('agreement %s', NEW.id);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "trg_agreement_rules"
    BEFORE UPDATE OF "filled_by_id", "offer_id" ON "public"."agreements"
    FOR EACH ROW
    WHEN ((OLD."filled_by_id" IS NOT NULL AND OLD."filled_by_id" IS DISTINCT FROM NEW."filled_by_id")
       OR (OLD."offer_id"     IS NOT NULL AND OLD."offer_id"     IS DISTINCT FROM NEW."offer_id"))
    EXECUTE FUNCTION public.fn_agreement_rules();

-- ---------------------------------------------------------------------------
-- Customer write guards: merged (read-only) and blocked (no self-serve creation)
-- ---------------------------------------------------------------------------

CREATE FUNCTION public.fn_customer_merged_readonly()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merged_into uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.customer_id IS NOT DISTINCT FROM NEW.customer_id THEN
    RETURN NEW;
  END IF;

  -- FOR SHARE: waits for, and then sees, a concurrent merge of this customer.
  SELECT c.merged_into_id INTO v_merged_into
    FROM public.customers c WHERE c.id = NEW.customer_id FOR SHARE;

  IF v_merged_into IS NOT NULL THEN
    RAISE EXCEPTION 'customer_merged' USING
      ERRCODE = 'P0001',
      DETAIL  = format('customer %s was merged into %s', NEW.customer_id, v_merged_into);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "trg_customer_merged_readonly_requirement"
    BEFORE INSERT OR UPDATE OF "customer_id" ON "public"."property_requirements"
    FOR EACH ROW WHEN (NEW."customer_id" IS NOT NULL)
    EXECUTE FUNCTION public.fn_customer_merged_readonly();

CREATE TRIGGER "trg_customer_merged_readonly_inquiry"
    BEFORE INSERT OR UPDATE OF "customer_id" ON "public"."inquiries"
    FOR EACH ROW WHEN (NEW."customer_id" IS NOT NULL)
    EXECUTE FUNCTION public.fn_customer_merged_readonly();

CREATE TRIGGER "trg_customer_merged_readonly_offer"
    BEFORE INSERT OR UPDATE OF "customer_id" ON "public"."offers"
    FOR EACH ROW WHEN (NEW."customer_id" IS NOT NULL)
    EXECUTE FUNCTION public.fn_customer_merged_readonly();

-- Self-serve = gezalink.actor_kind = 'customer', set by consumer RPCs. Staff may
-- still create work for a blocked customer.

CREATE FUNCTION public.fn_customer_blocked()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(current_setting('gezalink.actor_kind', true), '') = 'customer'
     AND EXISTS (SELECT 1 FROM public.customers c
                  WHERE c.id = NEW.customer_id AND c.status = 'blocked' FOR SHARE)
  THEN
    RAISE EXCEPTION 'customer_blocked' USING ERRCODE = 'P0001', DETAIL = format('customer %s', NEW.customer_id);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "trg_customer_blocked_requirement"
    BEFORE INSERT ON "public"."property_requirements"
    FOR EACH ROW WHEN (NEW."customer_id" IS NOT NULL)
    EXECUTE FUNCTION public.fn_customer_blocked();

CREATE TRIGGER "trg_customer_blocked_offer"
    BEFORE INSERT ON "public"."offers"
    FOR EACH ROW WHEN (NEW."customer_id" IS NOT NULL)
    EXECUTE FUNCTION public.fn_customer_blocked();

-- ---------------------------------------------------------------------------
-- RBAC
-- ---------------------------------------------------------------------------
-- workflow_transitions: RLS on, no policy, revoked from the client roles;
-- service_role may only READ it (reference data). Trigger functions: owned like
-- every other function on the self-hosted target, EXECUTE revoked from all.

DO $$
DECLARE
  f text;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  ALTER TABLE public.workflow_transitions ENABLE ROW LEVEL SECURITY;
  IF has_owner THEN
    ALTER TABLE public.workflow_transitions OWNER TO gezalink_owner;
  END IF;
  REVOKE ALL ON public.workflow_transitions FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.workflow_transitions FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT ON public.workflow_transitions TO service_role;
  END IF;

  FOREACH f IN ARRAY ARRAY[
    'fn_guard_status_transition', 'fn_showing_executor_rules', 'fn_showing_executor_audit',
    'fn_requirement_touch', 'fn_audit_legacy_actions', 'fn_agreement_rules',
    'fn_customer_merged_readonly', 'fn_customer_blocked']
  LOOP
    IF has_owner THEN
      EXECUTE format('ALTER FUNCTION public.%I() OWNER TO gezalink_owner', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END
$$;
