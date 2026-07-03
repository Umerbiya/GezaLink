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
import { loadGuestFavorites, saveGuestFavorites } from '@/services/guest-storage';
import {
  addServerFavorite,
  fetchServerFavorites,
  removeServerFavorite,
} from '@/services/supabase/favorites-repo';

interface FavoritesContextValue {
  favorites: string[];
  isFavorite: (listingId: string) => boolean;
  toggleFavorite: (listingId: string) => void;
  /** Clears all favorites (used by "Clear my saved info"). */
  clearFavorites: () => void;
  /** True once the persisted favorites have loaded from storage. */
  hydrated: boolean;
}

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

/**
 * Favorites store (project.md §2.6.8.A). On-device (AsyncStorage) is the source of
 * truth; when signed in it best-effort mirrors to Supabase `user_favorites` and
 * merges the server set on sign-in. Server writes tolerate failure (e.g. mock
 * listing ids that don't yet exist in the `listings` table).
 */
export function FavoritesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [favorites, setFavorites] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const favoritesRef = useRef<string[]>([]);

  useEffect(() => {
    let active = true;
    loadGuestFavorites().then((stored) => {
      if (active) {
        setFavorites(stored);
        setHydrated(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    favoritesRef.current = favorites;
    if (hydrated) void saveGuestFavorites(favorites);
  }, [favorites, hydrated]);

  // On sign-in, merge the server set with the local set (best-effort).
  useEffect(() => {
    if (!user || !hydrated) return;
    let active = true;
    const userId = user.id;
    const sync = async () => {
      try {
        const server = await fetchServerFavorites();
        const local = favoritesRef.current;
        if (active) setFavorites(Array.from(new Set([...local, ...server])));
        const localOnly = local.filter((id) => !server.includes(id));
        await Promise.all(localOnly.map((id) => addServerFavorite(userId, id).catch(() => {})));
      } catch {
        // Offline / RLS / unseeded listings: keep the local set.
      }
    };
    void sync();
    return () => {
      active = false;
    };
  }, [user, hydrated]);

  const toggleFavorite = useCallback(
    (listingId: string) => {
      const has = favoritesRef.current.includes(listingId);
      setFavorites((prev) =>
        prev.includes(listingId) ? prev.filter((id) => id !== listingId) : [...prev, listingId],
      );
      if (user) {
        const op = has
          ? removeServerFavorite(user.id, listingId)
          : addServerFavorite(user.id, listingId);
        void op.catch(() => {});
      }
    },
    [user],
  );

  const isFavorite = useCallback((listingId: string) => favorites.includes(listingId), [favorites]);
  const clearFavorites = useCallback(() => setFavorites([]), []);

  return (
    <FavoritesContext.Provider
      value={{ favorites, isFavorite, toggleFavorite, clearFavorites, hydrated }}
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
