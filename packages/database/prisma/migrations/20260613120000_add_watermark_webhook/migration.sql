-- Create the webhook trigger function
CREATE OR REPLACE FUNCTION notify_watermark_queue()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.watermark_status = 'pending' THEN
    PERFORM net.http_post(
      url := current_setting('app.supabase_functions_url') || '/watermark-image',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || current_setting('app.service_role_key')
      ),
      body := row_to_json(NEW)::text
    );
  END IF;
  RETURN NEW;
END;
$$;

-- Create the trigger
DROP TRIGGER IF EXISTS trigger_watermark_on_insert ON public.listing_media;
CREATE TRIGGER trigger_watermark_on_insert
  AFTER INSERT ON public.listing_media
  FOR EACH ROW EXECUTE FUNCTION notify_watermark_queue();

-- Add retry count column if not exists
ALTER TABLE public.listing_media ADD COLUMN IF NOT EXISTS watermark_retry_count INT DEFAULT 0;

-- Optional: Re-queue failed watermarks query (run via pg_cron or edge functions in production)
-- UPDATE listing_media
-- SET watermark_status = 'pending',
--     watermark_retry_count = watermark_retry_count + 1
-- WHERE watermark_status = 'failed'
--   AND watermark_retry_count < 3
--   AND created_at > NOW() - INTERVAL '24 hours';
