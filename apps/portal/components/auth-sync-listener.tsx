'use client';

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authClient } from '@Gezalink/auth/client';
import { runGuestSync, resetSyncMarker } from '@/lib/sync/orchestrator';
import { useAuthStore } from '@/stores/auth';
import { getPublicAuthState } from '@Gezalink/api/public/tenant-account';

/**
 * Reconciles client auth state against the server (the source of truth) and
 * bridges auth events to the guest→profile sync (§3.4).
 *
 * ---------------------------------------------------------------------------
 * Phase 2 (docs/api/migration-to-rest-api.md §2.7) — and one problem that went
 * away rather than being ported
 * ---------------------------------------------------------------------------
 * The Supabase version existed largely to work around a hazard in its own client:
 * `supabase.auth.getSession()` read tokens out of localStorage **without
 * validating them**, so a stale or expired session rendered the signed-in header
 * for someone the server treated as a guest. The fix was to call
 * `getPublicAuthState()` on every mount to find out whether the local tokens were
 * real, and to purge them if not.
 *
 * Better Auth's `useSession()` does not have that hazard: the session lives in an
 * HttpOnly cookie, and the hook resolves it against the server. There are no
 * client-held tokens to go stale and none to purge — the `signOut({ scope:
 * 'local' })` call that did the purging has nothing left to do.
 *
 * `getPublicAuthState()` is still called, but now for the one thing the session
 * alone cannot answer: `hasProfile`. A signed-in user part-way through
 * registration has a `ba_user` row and no `Profile`, and the header has to tell
 * those apart. So the round trip is kept where it adds information and dropped
 * where it was only compensating for the old client.
 *
 * Guests still make no request at all: `useSession()` returns null for them
 * without a fetch, so public pages stay network-free.
 */
export function AuthSyncListener() {
  const queryClient = useQueryClient();
  const { data: session, isPending } = authClient.useSession();
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    // Still resolving — leave the store untouched rather than briefly publishing
    // "guest", which would flicker the header and let gated actions fire early.
    if (isPending) return;

    const setUser = useAuthStore.getState().setUser;

    if (!userId) {
      setUser(null);
      resetSyncMarker();
      return;
    }

    let cancelled = false;
    void (async () => {
      // Only `hasProfile` needs the server; identity is already established.
      const state = await getPublicAuthState().catch(() => null);
      if (cancelled) return;
      if (!state?.userId) {
        // A valid session whose user the server will not vouch for (deleted or
        // anonymised profile). Treat as a guest rather than render a broken
        // account header.
        setUser(null);
        return;
      }
      setUser(state.userId, state.hasProfile);
      void runGuestSync(queryClient);
    })();

    return () => {
      cancelled = true;
    };
  }, [userId, isPending, queryClient]);

  return null;
}
