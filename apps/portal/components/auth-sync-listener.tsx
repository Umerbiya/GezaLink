'use client';

import { useEffect } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import { useQueryClient } from '@tanstack/react-query';
import { runGuestSync, resetSyncMarker } from '@/lib/sync/orchestrator';
import { useAuthStore } from '@/stores/auth';
import { getPublicAuthState } from '@Gezalink/api/public/tenant-account';

/**
 * Reconciles client auth state against the server (the source of truth) and
 * bridges Supabase auth events to the guest→profile sync (§3.4).
 *
 * The client `getSession()` reads persisted tokens WITHOUT validating them, so a
 * stale/expired/profile-less session would otherwise render the signed-in header
 * ("Account") for someone the server treats as a guest. To avoid that, whenever a
 * local session exists we validate it via `getPublicAuthState()`; if the server
 * says there's no user we purge the local tokens. Guests (no local session) skip
 * the round-trip entirely, keeping public pages network-free.
 */
export function AuthSyncListener() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anon) {
      // No auth configured — mark state resolved (guest) so gated actions that
      // wait on `ready` still fire instead of hanging.
      useAuthStore.getState().setUser(null);
      return;
    }

    // Read-only session listener. Token refresh is owned by the server-side SSR
    // flow (cookies, via server actions), so client auto-refresh is disabled.
    const supabase = createBrowserClient(url, anon, {
      auth: { autoRefreshToken: false, persistSession: true, detectSessionInUrl: false },
    });
    const setUser = useAuthStore.getState().setUser;
    let cancelled = false;

    // Validate a locally-persisted session against the server before trusting it.
    async function reconcile() {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        if (!cancelled) setUser(null);
        return;
      }
      const state = await getPublicAuthState().catch(() => null);
      if (cancelled) return;
      if (!state || !state.userId) {
        // Local tokens are stale/invalid server-side — purge so the phantom
        // signed-in header can't persist.
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        setUser(null);
        return;
      }
      setUser(state.userId, state.hasProfile);
      void runGuestSync(queryClient);
    }

    void reconcile();

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) {
        setUser(null);
        resetSyncMarker();
        return;
      }
      if (event === 'SIGNED_IN') {
        // Re-validate to pick up hasProfile from the server. (INITIAL_SESSION on
        // mount is already covered by reconcile(), so it's ignored here.)
        getPublicAuthState()
          .then((state) => {
            if (cancelled) return;
            if (state.userId) {
              setUser(state.userId, state.hasProfile);
              void runGuestSync(queryClient);
            } else {
              setUser(null);
            }
          })
          .catch(() => setUser(session.user?.id ?? null, false));
      }
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [queryClient]);

  return null;
}
