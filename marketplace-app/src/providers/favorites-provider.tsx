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

import { useAuth } from '@/providers/auth-provider';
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
}

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

/**
 * Favorites store (project.md §2.6.8.A). Backed by Supabase `user_favorites`; the
 * server is the source of truth. The app requires authentication, so favorites
 * always belong to a signed-in user — there is no on-device guest cache.
 */
export function FavoritesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [favorites, setFavorites] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const favoritesRef = useRef<string[]>([]);

  const FAVORITES_CACHE_KEY = '@kiraylink_favorites';

  useEffect(() => {
    favoritesRef.current = favorites;
    if (hydrated && user) {
      AsyncStorage.setItem(FAVORITES_CACHE_KEY, JSON.stringify(favorites)).catch(() => {});
    }
  }, [favorites, hydrated, user]);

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

      try {
        const server = await fetchServerFavorites();
        if (active) {
          setFavorites(server);
          setHydrated(true);
        }
      } catch {
        // Offline / RLS: leave whatever we have and mark hydrated so the UI renders.
        if (active) setHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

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
    <FavoritesContext.Provider value={{ favorites, isFavorite, toggleFavorite, hydrated }}>
      {children}
    </FavoritesContext.Provider>
  );
}

export function useFavorites(): FavoritesContextValue {
  const ctx = useContext(FavoritesContext);
  if (!ctx) throw new Error('useFavorites must be used within a FavoritesProvider');
  return ctx;
}
