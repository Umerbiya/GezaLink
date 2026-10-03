import type { QueryClient } from '@tanstack/react-query';
import * as Sentry from '@sentry/nextjs';
import { syncGuestFavorites, getUserFavorites } from '@Gezalink/api/public/favorites';
import { syncGuestSavedSearches, listSavedSearches } from '@Gezalink/api/public/saved-searches';
import { syncGuestRecentlyViewed } from '@Gezalink/api/public/recently-viewed';
import { useFavoritesStore } from '@/stores/favorites';
import { useSavedSearchesStore } from '@/stores/saved-searches';
import { useRecentlyViewedStore } from '@/stores/recently-viewed';
import { GUEST_KEYS, clearGuest } from '@/lib/guest-storage';

/**
 * The Sync Event (§3.4 / §2.6.8.A). Runs once when a guest signs in:
 *
 *   1. Snapshot the three guest datasets from the stores.
 *   2. Bulk-upsert each in parallel (idempotent, union — never destructive).
 *   3. Write-then-clear: clear a key's localStorage ONLY after its server write
 *      confirms (§6.3). A failed key is kept for retry on the next load.
 *   4. Hydrate favorites from the server (store flips to overlay mode) and
 *      invalidate the affected React Query caches.
 *
 * Historical adoption used to be step 4 here (`runHistoricalAdoptionSync`). The
 * workflow rewrite moved it server-side: `packages/api/src/auth-server.ts` runs
 * `linkCustomerToProfile` from Better Auth's own sign-in / sign-up / phone
 * verification hooks (implementation plan Stage 2, Phase 2.2). It matches on a
 * VERIFIED phone or email rather than the last nine digits of an unverified one,
 * and it cannot be skipped by a client that never reaches this function.
 *
 * Guards: an in-flight flag + a per-session marker so a token-refresh `SIGNED_IN`
 * doesn't re-run the union. The marker is only set on full success, so a partial
 * failure is retried on the next load.
 */

const SESSION_MARKER = 'Gezalink_synced';
let syncInFlight = false;

type ActionResult = { data: unknown; error: unknown };

function isOk(r: PromiseSettledResult<ActionResult>): boolean {
  return r.status === 'fulfilled' && r.value?.error == null;
}

function alreadySynced(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SESSION_MARKER) === '1';
  } catch {
    return false;
  }
}

async function hydrateFavoritesFromServer(): Promise<void> {
  try {
    const res = await getUserFavorites();
    if (res?.data) useFavoritesStore.getState().setServerFavorites(res.data);
  } catch {
    /* non-fatal — store keeps its current ids */
  }
}

async function hydrateSavedSearchesFromServer(): Promise<void> {
  try {
    const res = await listSavedSearches();
    if (res?.data) useSavedSearchesStore.getState().setServerSearches(res.data);
  } catch {
    /* non-fatal — store keeps its current items */
  }
}

export async function runGuestSync(queryClient: QueryClient): Promise<void> {
  if (syncInFlight) return;

  if (alreadySynced()) {
    // Already merged this session; just make sure the stores reflect server truth.
    await Promise.all([hydrateFavoritesFromServer(), hydrateSavedSearchesFromServer()]);
    return;
  }

  syncInFlight = true;
  try {
    // Ensure stores are hydrated from localStorage before snapshotting.
    for (const store of [useFavoritesStore, useRecentlyViewedStore, useSavedSearchesStore]) {
      if (!store.getState().hydrated) store.getState().hydrate();
    }

    const favIds = useFavoritesStore.getState().getGuestIds();
    const drafts = useSavedSearchesStore
      .getState()
      .getGuestDrafts()
      .map((d) => ({ name: d.name, filters: d.filters }));
    const rvIds = useRecentlyViewedStore.getState().getGuestIds();

    const results = await Promise.allSettled([
      syncGuestFavorites(favIds),
      syncGuestSavedSearches(drafts),
      syncGuestRecentlyViewed(rvIds),
    ]);
    const [favRes, ssRes, rvRes] = results as PromiseSettledResult<ActionResult>[];

    // Write-then-clear, per key (§6.3).
    if (isOk(favRes)) clearGuest(GUEST_KEYS.favorites);
    if (isOk(ssRes)) clearGuest(GUEST_KEYS.savedSearches);
    if (isOk(rvRes)) clearGuest(GUEST_KEYS.recentlyViewed);

    // Alert on any failed key so guest-data-at-risk surfaces in monitoring (§8.4).
    const keyNames = ['favorites', 'saved-searches', 'recently-viewed'];
    results.forEach((r, i) => {
      if (!isOk(r)) {
        const reason =
          r.status === 'fulfilled'
            ? String((r.value as ActionResult)?.error)
            : String((r as PromiseRejectedResult).reason);
        Sentry.captureMessage(`Guest sync failed: ${keyNames[i]}`, {
          level: 'warning',
          extra: { reason },
        });
      }
    });

    await Promise.all([hydrateFavoritesFromServer(), hydrateSavedSearchesFromServer()]);

    queryClient.invalidateQueries({ queryKey: ['favorite-cards'] });
    queryClient.invalidateQueries({ queryKey: ['recently-viewed-cards'] });

    // Mark done only if everything synced, so a partial failure retries next load.
    if (results.every(isOk)) {
      try {
        sessionStorage.setItem(SESSION_MARKER, '1');
      } catch {
        /* ignore */
      }
    }
  } finally {
    syncInFlight = false;
  }
}

/** Reset the per-session guard on sign-out so the next sign-in re-syncs. */
export function resetSyncMarker(): void {
  try {
    sessionStorage.removeItem(SESSION_MARKER);
  } catch {
    /* ignore */
  }
}
