-- =============================================================================
-- PATCH 3: ATOMIC PROFILE CREATION TRIGGER (SEV-1)
-- Run this in the Supabase SQL Editor → must execute as postgres/service_role.
--
-- PROBLEM: Profile creation via application-level hooks leaves a race window
-- where an auth.users row exists but public.profiles does not.
-- A broken request leaves a ghost user who can authenticate but crashes the app.
--
-- FIX: Move profile scaffolding into a SECURITY DEFINER trigger on auth.users.
-- This guarantees atomicity — if the profile INSERT fails, the auth signup rolls back.
-- =============================================================================

-- 1. PROFILE SCAFFOLDING TRIGGER
-- Creates a minimal profiles row for EVERY new auth user.
-- Role defaults to 'client'. Elevation must happen via a secured admin call.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_phone     TEXT;
  v_role      TEXT;
BEGIN
  -- Pull values from raw_user_meta_data (signup form fields — READ ONLY at creation time,
  -- this is safe because we are only using them for initial display data, NOT for auth decisions).
  v_full_name := COALESCE(new.raw_user_meta_data->>'full_name', '');
  v_phone     := COALESCE(new.phone, new.raw_user_meta_data->>'phone_number', '');
  -- Role for display purposes only — RBAC role is set separately via admin in app_metadata
  v_role      := 'client';

  INSERT INTO public.profiles (
    id,
    full_name,
    phone_number,
    role,
    created_at,
    updated_at
  )
  VALUES (
    new.id,
    v_full_name,
    v_phone,
    v_role::public."UserRole",
    NOW(),
    NOW()
  )
  ON CONFLICT (id) DO NOTHING; -- Idempotent: safe to re-run if trigger fires twice

  RETURN new;
EXCEPTION
  WHEN OTHERS THEN
    -- Log the error without crashing the auth signup flow.
    -- Remove RAISE EXCEPTION if you want signup to succeed even if profile fails
    -- (not recommended — prefer hard failure so ghost users never exist).
    RAISE EXCEPTION 'Profile creation failed for user %: %', new.id, SQLERRM;
END;
$$;

-- Attach the trigger to auth.users (Supabase-managed table)
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();


-- =============================================================================
-- PATCH 4: AUTOMATED LISTING LIFECYCLE ENFORCEMENT (SEV-1)
-- Uses pg_cron (enabled by default in Supabase).
-- Schedule: runs every hour at :00.
-- All times compared against UTC (Supabase stores timestamptz in UTC).
-- =============================================================================

-- Enable pg_cron extension (if not already active in your Supabase project)
CREATE EXTENSION IF NOT EXISTS pg_cron;
GRANT USAGE ON SCHEMA cron TO postgres;

-- ---------------------------------------------------------------------------
-- JOB 1: expireListings()
-- Moves active listings past their expires_at window into 'expired' status.
-- ---------------------------------------------------------------------------
SELECT cron.schedule(
  'expire-listings',           -- Unique job name
  '0 * * * *',                 -- Every hour at :00
  $$
    UPDATE public.listings
    SET
      status     = 'expired',
      updated_at = NOW()
    WHERE
      status     = 'active'
      AND expires_at IS NOT NULL
      AND expires_at < NOW();
  $$
);

-- ---------------------------------------------------------------------------
-- JOB 2: archiveListings()
-- Soft-archives expired listings older than 90 days that have not been renewed.
-- ---------------------------------------------------------------------------
SELECT cron.schedule(
  'archive-expired-listings',
  '30 * * * *',                -- Every hour at :30 (staggered to avoid lock contention with Job 1)
  $$
    UPDATE public.listings
    SET
      status      = 'closed',
      archived_at = NOW(),
      updated_at  = NOW()
    WHERE
      status      = 'expired'
      AND expires_at < NOW() - INTERVAL '90 days';
  $$
);

-- ---------------------------------------------------------------------------
-- JOB 3: triggerRenewals()
-- Flags listings approaching their renewal_due_at window (within 7 days)
-- by inserting a notification_logs entry for the owner.
-- ---------------------------------------------------------------------------
SELECT cron.schedule(
  'trigger-renewal-notifications',
  '0 8 * * *',                 -- Every day at 08:00 UTC (11:00 EAT)
  $$
    INSERT INTO public.notification_logs (
      recipient_id,
      channel,
      template_key,
      payload,
      created_at
    )
    SELECT
      l.owner_id,
      'in_app',
      'listing_renewal_reminder',
      jsonb_build_object(
        'listing_id', l.id,
        'renewal_due_at', l.renewal_due_at,
        'days_remaining', EXTRACT(DAY FROM l.renewal_due_at - NOW())::int
      ),
      NOW()
    FROM public.listings l
    WHERE
      l.status            = 'active'
      AND l.renewal_due_at IS NOT NULL
      AND l.renewal_due_at BETWEEN NOW() AND NOW() + INTERVAL '7 days'
      -- Prevent duplicate notifications: don't re-insert if already sent today
      AND NOT EXISTS (
        SELECT 1
        FROM public.notification_logs nl
        WHERE
          nl.recipient_id  = l.owner_id
          AND nl.template_key = 'listing_renewal_reminder'
          AND nl.payload->>'listing_id' = l.id::text
          AND nl.created_at >= NOW() - INTERVAL '24 hours'
      );
  $$
);

-- ---------------------------------------------------------------------------
-- JOB 4: cleanupStaleShowings()
-- Cancels showing requests that have been pending > 48 hours without confirmation.
-- ---------------------------------------------------------------------------
SELECT cron.schedule(
  'cleanup-stale-showings',
  '15 * * * *',                -- Every hour at :15
  $$
    UPDATE public.showing_requests
    SET
      status     = 'cancelled',
      updated_at = NOW()
    WHERE
      status     = 'pending'
      AND created_at < NOW() - INTERVAL '48 hours';
  $$
);

-- Verify scheduled jobs
SELECT jobid, jobname, schedule, active FROM cron.job ORDER BY jobname;
