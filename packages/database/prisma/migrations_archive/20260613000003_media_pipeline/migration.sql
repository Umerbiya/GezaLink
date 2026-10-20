-- Phase 9: Media Upload & Watermark Pipeline

-- 1. Create Webhook Trigger for Watermarking
-- This uses pg_net (Supabase http extension) to trigger the edge function on INSERT of listing_media
-- Note: Replace project-ref below if needed, or rely on internal supabase function URL resolution.

CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE OR REPLACE FUNCTION trigger_watermark_edge_function()
RETURNS TRIGGER AS $$
DECLARE
  edge_function_url text := current_setting('custom.supabase_url', true) || '/functions/v1/watermark-image';
  payload jsonb;
BEGIN
  -- We assume standard Supabase env vars exist, or fallback to a placeholder that must be configured.
  IF edge_function_url IS NULL OR edge_function_url = '/functions/v1/watermark-image' THEN
    -- Fallback for local dev if custom.supabase_url isn't set
    edge_function_url := 'http://kong:8000/functions/v1/watermark-image';
  END IF;

  payload := jsonb_build_object(
    'type', TG_OP,
    'table', TG_TABLE_NAME,
    'schema', TG_TABLE_SCHEMA,
    'record', row_to_json(NEW)
  );

  PERFORM net.http_post(
    url := edge_function_url,
    body := payload,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('custom.supabase_anon_key', true)
    )
  );
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_watermark_media ON public.listing_media;

CREATE TRIGGER trg_watermark_media
  AFTER INSERT ON public.listing_media
  FOR EACH ROW
  WHEN (NEW.watermark_status = 'pending')
  EXECUTE FUNCTION trigger_watermark_edge_function();

-- Make it trigger on UPDATE as well, so the retry cron can just update the status to 'pending' to retry
CREATE TRIGGER trg_watermark_media_update
  AFTER UPDATE ON public.listing_media
  FOR EACH ROW
  WHEN (NEW.watermark_status = 'pending' AND OLD.watermark_status != 'pending')
  EXECUTE FUNCTION trigger_watermark_edge_function();

-- 2. Retry Cron Job
-- Re-queue failed watermarks every 15 minutes (max 3 retries theoretically, but we'll just keep it simple)
SELECT cron.schedule('watermark_retry_15m', '*/15 * * * *', $$
  UPDATE public.listing_media 
  SET watermark_status = 'pending'
  WHERE watermark_status = 'failed'
    -- Only retry if created in the last 24 hours to avoid infinite loops on permanently bad images
    AND created_at > NOW() - INTERVAL '24 hours';
$$);
