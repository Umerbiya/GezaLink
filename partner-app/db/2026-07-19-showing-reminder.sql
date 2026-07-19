-- ---------------------------------------------------------------------------
-- Showing reminder (pr-broker Part 12): "Showing reminder — 1 hour before slot
-- (push)". Adds an idempotency marker the reminder cron stamps once it has
-- notified the assigned rep, so a re-run never double-fires.
-- ---------------------------------------------------------------------------
alter table public.showing_requests
  add column if not exists reminder_sent_at timestamptz;
