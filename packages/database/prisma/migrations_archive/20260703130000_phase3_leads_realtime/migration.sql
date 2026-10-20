-- Phase 3.1 — realtime lead delivery to the SubCity Admin dashboard (§2.6.4).
--
-- The client already subscribes to Supabase Realtime `postgres_changes` on public.leads,
-- filtered by assigned_subcity_admin_id (apps/portal/components/leads/LeadsTable.tsx). For those
-- events to actually arrive, two DB-side conditions must hold — this migration fixes both.
-- Idempotent; safe to run directly or via `prisma migrate deploy` after the §0.2 baseline.

-- 1 — SubCity Admin must be able to SELECT their own leads under RLS (Realtime honors RLS).
--     The prior policy keyed on `recipient_id`, which does NOT exist on public.leads — the real
--     column is `assigned_subcity_admin_id`. Recreate it correctly (also drops the broken one).
DROP POLICY IF EXISTS policy_leads_subcity_admin ON public.leads;
CREATE POLICY policy_leads_subcity_admin ON public.leads
  FOR SELECT
  USING (assigned_subcity_admin_id = (SELECT auth.uid()));

-- 2 — public.leads must be a member of the Supabase Realtime publication, or postgres_changes
--     emits nothing. Idempotent add.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'leads'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.leads;
  END IF;
END $$;
