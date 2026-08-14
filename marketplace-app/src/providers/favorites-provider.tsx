import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import { useErrorRetry } from '@/hooks/use-error-retry';
import { classifyError, type AppErrorKind } from '@/lib/errors';
import { captureError } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useNetwork, useOnReconnect } from '@/providers/network-provider';
import {
  addServerFavorite,
  fetchServerFavorites,
  removeServerFavorite,
} from '@/services/supabase/favorites-repo';

interface FavoritesContextValue {
  favorites: string[];
  isFavorite: (listingId: string) => boolean;
  toggleFavorite: (listingId: string) => void;
  /** True once the favorites have loaded from the server. */
  hydrated: boolean;
  /** Classified reason the last server sync failed — `favorites` is only the
   * local cache while this is set. `null` once synced successfully. */
  errorKind: AppErrorKind | null;
  /** Guarded retry for use with `ErrorView` — deduped/debounced, see `useErrorRetry`. */
  retry: () => void;
  retrying: boolean;
}

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

/**
 * Favorites store (project.md §2.6.8.A). Backed by Supabase `user_favorites`; the
 * server is the source of truth. The app requires authentication, so favorites
 * always belong to a signed-in user — there is no on-device guest cache.
 */
export function FavoritesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { isOnline } = useNetwork();
  const [favorites, setFavorites] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [errorKind, setErrorKind] = useState<AppErrorKind | null>(null);
  const favoritesRef = useRef<string[]>([]);
  /** Mirrors `errorKind` outside React state for `useOnReconnect`'s closure,
   * same rationale as `network-provider.tsx`'s own `statusRef`. */
  const staleRef = useRef(false);

  const FAVORITES_CACHE_KEY = '@kiraylink_favorites';

  useEffect(() => {
    favoritesRef.current = favorites;
    if (hydrated && user) {
      AsyncStorage.setItem(FAVORITES_CACHE_KEY, JSON.stringify(favorites)).catch(() => {});
    }
  }, [favorites, hydrated, user]);

  const syncFromServer = useCallback(
    async (forUser: boolean) => {
      if (!forUser) return;
      try {
        const server = await fetchServerFavorites();
        setFavorites(server);
        setHydrated(true);
        setErrorKind(null);
        staleRef.current = false;
      } catch (err) {
        // Offline / RLS: leave whatever we have and mark hydrated so the UI renders.
        const kind = classifyError(err, isOnline);
        setHydrated(true);
        setErrorKind(kind);
        staleRef.current = true;
        captureError(err, { provider: 'favorites', kind });
      }
    },
    [isOnline],
  );

  // Load the signed-in user's favorites; clear them on sign-out.
  useEffect(() => {
    let active = true;
    void (async () => {
      if (!user) {
        if (active) {
          setFavorites([]);
          setHydrated(true);
        }
        return;
      }
      try {
        // Optimistically load from local cache for instant UI
        const cached = await AsyncStorage.getItem(FAVORITES_CACHE_KEY);
        if (cached && active && !hydrated) {
          setFavorites(JSON.parse(cached));
          setHydrated(true);
        }
      } catch {}

      if (active) await syncFromServer(true);
    })();
    return () => {
      active = false;
    };
    // Deliberately keyed on `user` only — `syncFromServer`'s identity also
    // changes with `isOnline`, but this initial-load effect shouldn't re-run on
    // every connectivity flap (that's what the dedicated reconnect retry below
    // is for); re-running here would fire a redundant, undebounced fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const retryFn = useCallback(() => syncFromServer(!!user), [syncFromServer, user]);
  const { retry, retrying } = useErrorRetry(retryFn);

  // The initial load fell back to the local cache while offline — reconcile with
  // the server automatically once connectivity is restored, same as the other
  // data providers.
  useOnReconnect(() => {
    if (staleRef.current) retry();
  });

  const toggleFavorite = useCallback(
    (listingId: string) => {
      if (!user) return;
      const has = favoritesRef.current.includes(listingId);
      setFavorites((prev) =>
        prev.includes(listingId) ? prev.filter((id) => id !== listingId) : [...prev, listingId],
      );
      const op = has
        ? removeServerFavorite(user.id, listingId)
        : addServerFavorite(user.id, listingId);
      void op.catch((err) => {
        console.warn('Failed to sync favorite to server:', err);
        captureError(err, { provider: 'favorites', action: 'toggle' });
        // Roll back the optimistic update — but only if nothing else has touched this
        // listing's membership since (e.g. a rapid second tap that already succeeded),
        // so we don't clobber a newer, valid state.
        setFavorites((prev) => {
          const currentlyHas = prev.includes(listingId);
          if (currentlyHas !== !has) return prev;
          return has ? [...prev, listingId] : prev.filter((id) => id !== listingId);
        });
      });
    },
    [user],
  );

  const isFavorite = useCallback((listingId: string) => favorites.includes(listingId), [favorites]);

  return (
    <FavoritesContext.Provider
      value={{ favorites, isFavorite, toggleFavorite, hydrated, errorKind, retry, retrying }}
    >
      {children}
    </FavoritesContext.Provider>
  );
}

export function useFavorites(): FavoritesContextValue {
  const ctx = useContext(FavoritesContext);
  if (!ctx) throw new Error('useFavorites must be used within a FavoritesProvider');
  return ctx;
}
