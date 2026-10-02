-- ---------------------------------------------------------------------------
-- Phase 5 — Realtime → SSE (migration plan §8).
--
-- Supabase Realtime read `postgres_changes` off the WAL, filtered by RLS. The
-- self-hosted replacement (`GET /v1/events` in apps/api) has no WAL access and
-- RLS on these three tables is either absent or was never actually enforcing
-- (findings: `leads` and `identity_verifications`/`listing_transactions` have
-- RLS enabled with zero effective policies for the roles that were
-- subscribing — see LeadsTable.tsx's and VerificationsTable.tsx's own
-- comments). So authorization moves from RLS to `apps/api/src/realtime/
-- authorize.ts`, and change *notification* moves to `pg_notify`.
--
-- One fixed channel, not one channel per topic
-- ---------------------------------------------------------------------------
-- A NOTIFY channel name is a plain identifier — `LISTEN "leads:<uuid>"` is not
-- something a trigger can parameterise per row, and one LISTEN per online user
-- does not scale. Every trigger below instead notifies the same channel,
-- `gezalink_realtime`, with a small JSON payload naming the *topic*
-- (`{"topic": "leads:<admin id>"}`). `apps/api/src/realtime/bus.ts` holds the
-- one dedicated LISTEN connection and fans out to SSE subscribers by topic.
--
-- No SECURITY DEFINER, no grants
-- ---------------------------------------------------------------------------
-- These functions only call `pg_notify()` — they read no table and write no
-- row — so they run with the *invoking* role's privileges (the default,
-- `SECURITY INVOKER`) and need no elevated ownership. `pg_notify()` requires no
-- grant; any role may call it. Trigger firing itself needs no EXECUTE grant on
-- the function either — the executor invokes a trigger function directly, not
-- through a permission-checked call.
-- ---------------------------------------------------------------------------

-- ── in_app_notifications: per-recipient ─────────────────────────────────────
-- NotificationBell.tsx. One row per notification; the bell only needs to know
-- "something arrived for you", so INSERT is the only event that matters.
CREATE OR REPLACE FUNCTION public.fn_notify_in_app_notification()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'notifications:' || NEW.recipient_id)::text);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_in_app_notification ON public.in_app_notifications;
CREATE TRIGGER trg_notify_in_app_notification
AFTER INSERT ON public.in_app_notifications
FOR EACH ROW EXECUTE FUNCTION public.fn_notify_in_app_notification();

-- ── leads: per assigned sub-city admin ───────────────────────────────────────
-- LeadsTable.tsx filtered `assigned_subcity_admin_id=eq.<adminProfileId>` on
-- both INSERT and UPDATE; this reproduces exactly that scope. A lead with no
-- assignment yet (call-center-sourced, pre-Stage-6) notifies nobody — the same
-- as before, since no subscriber's filter would have matched it either.
CREATE OR REPLACE FUNCTION public.fn_notify_lead_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.assigned_subcity_admin_id IS NOT NULL THEN
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'leads:' || NEW.assigned_subcity_admin_id)::text);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_lead_change ON public.leads;
CREATE TRIGGER trg_notify_lead_change
AFTER INSERT OR UPDATE ON public.leads
FOR EACH ROW EXECUTE FUNCTION public.fn_notify_lead_change();

-- ── listing_transactions: all, finance-scoped at the API layer ──────────────
-- VerificationsTable.tsx subscribed to `event: '*'` with no filter — every
-- change refetches the whole queue. There is exactly one topic; `authorize.ts`
-- is what stops a non-finance caller from ever subscribing to it.
CREATE OR REPLACE FUNCTION public.fn_notify_listing_transaction_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'verifications:all')::text);
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_listing_transaction_change ON public.listing_transactions;
CREATE TRIGGER trg_notify_listing_transaction_change
AFTER INSERT OR UPDATE OR DELETE ON public.listing_transactions
FOR EACH ROW EXECUTE FUNCTION public.fn_notify_listing_transaction_change();
