'use client';

import { useEffect } from 'react';
import { syncGuestFavorites } from '@kiraylink/api/public/favorites';

interface GuestFavoritesSyncProps {
  isAuthenticated: boolean;
}

const LS_FAV_KEY = 'kiraylink_guest_favorites';

export function GuestFavoritesSync({ isAuthenticated }: GuestFavoritesSyncProps) {
  useEffect(() => {
    if (isAuthenticated) {
      try {
        const raw = localStorage.getItem(LS_FAV_KEY);
        if (raw) {
          const favorites = JSON.parse(raw) as string[];
          if (favorites && favorites.length > 0) {
            syncGuestFavorites(favorites).then(() => {
              // Clear cache after sync (§2.6.8)
              localStorage.removeItem(LS_FAV_KEY);
            }).catch(() => {
              // Silent fail
            });
          }
        }
      } catch {
        // Ignore JSON parse errors or localStorage access errors
      }
    }
  }, [isAuthenticated]);

  return null;
}
