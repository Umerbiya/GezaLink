-- Phase 21: Notification & Communication Center
-- Adds retry machinery to notification_logs and enriches in_app_notifications

-- ── notification_logs additions ─────────────────────────────────────────────

ALTER TABLE public.notification_logs
  ADD COLUMN IF NOT EXISTS retry_count  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS alert_sent   BOOLEAN NOT NULL DEFAULT FALSE;

-- Rename template comment (no DDL needed; just schema clarity)

-- Index for retry cron: pull all failed rows with retry_count < 3 and alert_sent = false
CREATE INDEX IF NOT EXISTS idx_notification_logs_retry
  ON public.notification_logs (status, retry_count)
  WHERE status = 'failed';

-- ── in_app_notifications additions ──────────────────────────────────────────

ALTER TABLE public.in_app_notifications
  ADD COLUMN IF NOT EXISTS title     TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS body      TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS deep_link TEXT,
  ADD COLUMN IF NOT EXISTS read_at   TIMESTAMPTZ;

-- Drop old single-column index; replace with composite for bell query
DROP INDEX IF EXISTS public.idx_in_app_notifications_recipient_id;
DROP INDEX IF EXISTS public.idx_in_app_notifications_is_read;

CREATE INDEX IF NOT EXISTS idx_in_app_notifs_recipient_unread
  ON public.in_app_notifications (recipient_id, is_read)
  WHERE is_read = FALSE;

CREATE INDEX IF NOT EXISTS idx_in_app_notifs_created_at
  ON public.in_app_notifications (created_at DESC);
