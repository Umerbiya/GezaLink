-- Create pg_cron job for Lead SLA Management
-- Runs every 5 minutes

SELECT cron.schedule(
  'lead-sla-breach-check',
  '*/5 * * * *',
  $$
    UPDATE public.leads
    SET sla_breached = true,
        escalated_at = NOW()
    WHERE sla_due_at < NOW()
      AND sla_breached = false
      AND status NOT IN ('converted', 'archived');
  $$
);
