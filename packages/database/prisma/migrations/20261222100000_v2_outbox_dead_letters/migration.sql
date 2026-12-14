-- dec-13 R4.1 (AUD-012): the outbox's dead letters are visible and can be replayed or discarded by an Admin.
--
-- A `job_outbox` row is parked (`deferred_at` set, `done_at` NULL) when its handler threw `MAX_ATTEMPTS` times or its lease ran out too
-- often (`apps/api/src/jobs/drain.ts`). Until now it sat there with no count in the health report, no alert and no console: replay was a
-- hand-typed UPDATE. These two functions are the console's way in. `job_outbox` stays closed to every application role.
--
--   _outbox_deferred_summary(p_limit)   the parked rows, oldest parked first: id, kind, attempts, created, parked, the last error cut to
--                                       300 characters on one line, and the total parked. NEVER the payload (it may hold an email address).
--   _outbox_replay(p_ids, p_action, p_replayable_kinds)
--                                       'replay' puts the rows back in the queue (`deferred_at = NULL, attempts = 0, claimed_at = NULL`, the id
--                                       kept so a handler that is idempotent on it stays idempotent); 'discard' closes them (`done_at = now()`,
--                                       `last_error = 'discarded by <staff id>'`). One audit row per job. Returns how many rows it moved: an id
--                                       that is not parked (already replayed, done, or unknown) is skipped, so two Admins clicking at once
--                                       cannot move a row twice.
--
-- Both start with `_require_staff(admin)`. Whether a kind HAS a handler is the application's knowledge, so the service passes the kinds
-- that do as `p_replayable_kinds`: a replay that names a job of any other kind raises `outbox_kind_unhandled` and moves nothing (the
-- whole call is one transaction). NULL means no check, for an Admin working in SQL.

CREATE OR REPLACE FUNCTION public._outbox_deferred_summary(p_limit integer DEFAULT 200)
 RETURNS TABLE(id bigint, kind text, attempts integer, created_at timestamptz, deferred_at timestamptz, last_error text, total bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT o.id, o.kind, o.attempts, o.created_at, o.deferred_at,
         left(regexp_replace(coalesce(o.last_error, ''), '\s+', ' ', 'g'), 300),
         count(*) OVER ()
    FROM public.job_outbox o
   WHERE o.deferred_at IS NOT NULL AND o.done_at IS NULL
   ORDER BY o.deferred_at, o.id
   LIMIT greatest(least(coalesce(p_limit, 200), 500), 1);
END
$function$;

CREATE OR REPLACE FUNCTION public._outbox_replay(p_ids bigint[], p_action text, p_replayable_kinds text[] DEFAULT NULL)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._require_staff(ARRAY['admin']);
  r record;
  n integer := 0;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('replay', 'discard') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001', DETAIL = 'action';
  END IF;
  IF p_ids IS NULL OR cardinality(p_ids) = 0 OR cardinality(p_ids) > 100 THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001', DETAIL = 'ids';
  END IF;

  FOR r IN
    SELECT o.id, o.kind, o.attempts, left(regexp_replace(coalesce(o.last_error, ''), '\s+', ' ', 'g'), 300) AS last_error
      FROM public.job_outbox o
     WHERE o.id = ANY (p_ids) AND o.deferred_at IS NOT NULL AND o.done_at IS NULL
     ORDER BY o.id
       FOR UPDATE
  LOOP
    IF p_action = 'replay' THEN
      IF p_replayable_kinds IS NOT NULL AND r.kind <> ALL (p_replayable_kinds) THEN
        RAISE EXCEPTION 'outbox_kind_unhandled' USING ERRCODE = 'P0001', DETAIL = r.kind;
      END IF;
      UPDATE public.job_outbox SET deferred_at = NULL, attempts = 0, claimed_at = NULL WHERE id = r.id;
    ELSE
      UPDATE public.job_outbox SET done_at = now(), last_error = 'discarded by ' || v_uid::text WHERE id = r.id;
    END IF;

    -- `audit_logs.entity_id` is a uuid and an outbox id is a bigint: the id rides in the low digits of a fixed-prefix uuid, and is also
    -- written in full in the values. The payload is never copied.
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    VALUES (CASE p_action WHEN 'replay' THEN 'outbox_job_replayed' ELSE 'outbox_job_discarded' END,
            'job_outbox',
            ('00000000-0000-4000-8000-' || lpad(right(to_hex(r.id), 12), 12, '0'))::uuid,
            v_uid,
            jsonb_build_object('job_id', r.id, 'kind', r.kind, 'attempts', r.attempts, 'last_error', r.last_error),
            jsonb_build_object('job_id', r.id, 'kind', r.kind, 'action', p_action),
            r.kind);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$function$;

REVOKE ALL ON FUNCTION public._outbox_deferred_summary(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._outbox_replay(bigint[], text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._outbox_deferred_summary(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._outbox_replay(bigint[], text, text[]) TO authenticated, service_role;
