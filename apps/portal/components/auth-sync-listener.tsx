'use client';

import { useEffect } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import { useQueryClient } from '@tanstack/react-query';
import { runGuestSync, resetSyncMarker } from '@/lib/sync/orchestrator';
import { useAuthStore } from '@/stores/auth';

/**
 * Bridges Supabase auth events to the guest→profile sync (§3.4). On sign-in
 * (and on an existing session at mount) it triggers the idempotent merge; on
 * sign-out it clears the per-session guard so a subsequent login re-syncs.
 * Renders nothing; mounted once in the root Providers.
 */
export function AuthSyncListener() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anon) return;

    // Read-only session listener. Token refresh is owned by the server-side SSR
    // flow (cookies, via server actions), so client auto-refresh is disabled —
    // it otherwise throws noisy "Invalid Refresh Token" errors on stale/partial
    // tokens (e.g. left over from a prior session) even for guests.
    const supabase = createBrowserClient(url, anon, {
      auth: { autoRefreshToken: false, persistSession: true, detectSessionInUrl: false },
    });
    const setUser = useAuthStore.getState().setUser;

    // Cover the case where a session already exists on first paint.
    supabase.auth
      .getSession()
      .then(({ data }) => {
        setUser(data.session?.user?.id ?? null);
        if (data.session) void runGuestSync(queryClient);
      })
      .catch(() => setUser(null));

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user?.id ?? null);
      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session) {
        void runGuestSync(queryClient);
      } else if (event === 'SIGNED_OUT') {
        resetSyncMarker();
      }
    });

    return () => sub.subscription.unsubscribe();
  }, [queryClient]);

  return null;
}
