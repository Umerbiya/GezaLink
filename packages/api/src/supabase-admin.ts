'use server';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let _supabaseAdmin: SupabaseClient | null = null;

/**
 * Returns the shared Supabase admin (service-role) client.
 *
 * Lazy-initialised: the client is NOT created at module-import time, so
 * Next.js build-time static-analysis / page-data collection never triggers
 * the "supabaseKey is required" error even when env vars are absent from
 * the build context.
 *
 * Throws clearly at runtime if either required env var is missing, so
 * misconfigurations are never silently swallowed.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (!_supabaseAdmin) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      throw new Error(
        '[Supabase] FATAL: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set. ' +
        'Confirm both variables are configured in your Vercel Production environment.'
      );
    }
    _supabaseAdmin = createClient(url, key, {
      auth: {
        // Service-role client should not persist sessions
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return _supabaseAdmin;
}
