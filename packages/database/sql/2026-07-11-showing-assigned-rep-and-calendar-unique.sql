-- ============================================================================
-- Stage 6 showing correction — schema changes
-- Matches packages/database/prisma/schema.prisma (ShowingRequest.assigned_rep_id
-- + CalendarSlot @@unique([owner_id, start_at])). Additive & backward-compatible:
-- the new column is nullable and old code ignores it.
--
-- Apply to production (Supabase project axsprpztosatvolqnyvm). Dev is synced via
-- `pnpm db:push`.
-- ============================================================================

-- 1. assigned_rep_id (profiles.id) — the rep who conducts the showing, set for every
--    role in the cascade (Premium Broker / SubCity Admin / City Admin fallback).
ALTER TABLE public.showing_requests ADD COLUMN IF NOT EXISTS assigned_rep_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'fk_showing_rep' AND table_name = 'showing_requests'
  ) THEN
    ALTER TABLE public.showing_requests
      ADD CONSTRAINT fk_showing_rep FOREIGN KEY (assigned_rep_id)
      REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "showing_requests_assigned_rep_id_status_idx"
  ON public.showing_requests (assigned_rep_id, status);

-- 2. Backfill existing rows from the role-specific FKs.
UPDATE public.showing_requests
   SET assigned_rep_id = COALESCE(assigned_subcity_admin_id, assigned_broker_id)
 WHERE assigned_rep_id IS NULL;

-- 3. One calendar row per (owner, start) — the Stage-6 booking race guard.
--    (Verify no duplicates exist first if applying to a populated DB.)
CREATE UNIQUE INDEX IF NOT EXISTS "uq_calendar_slot_owner_start"
  ON public.calendar_slots (owner_id, start_at);
