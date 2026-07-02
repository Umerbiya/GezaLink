'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Heart } from 'lucide-react';
import { toggleFavorite } from '@kiraylink/api/public/favorites';

interface FavoriteButtonProps {
  listingId: string;
  isAuthenticated: boolean;
  initialIsFavorite?: boolean;
}

const LS_FAV_KEY = 'kiraylink_guest_favorites';

function getGuestFavorites(): string[] {
  try {
    const raw = localStorage.getItem(LS_FAV_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function setGuestFavorites(favorites: string[]) {
  try {
    localStorage.setItem(LS_FAV_KEY, JSON.stringify(favorites));
  } catch {
    // ignore
  }
}

export function FavoriteButton({ listingId, isAuthenticated, initialIsFavorite = false }: FavoriteButtonProps) {
  const [isFav, setIsFav] = useState(initialIsFavorite);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    // If guest, initialize from local storage
    if (!isAuthenticated) {
      const favs = getGuestFavorites();
      setIsFav(favs.includes(listingId));
    } else {
      setIsFav(initialIsFavorite);
    }
  }, [isAuthenticated, listingId, initialIsFavorite]);

  const handleToggle = async () => {
    if (isLoading) return;

    if (!isAuthenticated) {
      // Toggle in local storage
      const favs = getGuestFavorites();
      if (favs.includes(listingId)) {
        const newFavs = favs.filter(id => id !== listingId);
        setGuestFavorites(newFavs);
        setIsFav(false);
      } else {
        favs.push(listingId);
        setGuestFavorites(favs);
        setIsFav(true);
      }
      return;
    }

    // Authenticated toggle
    setIsLoading(true);
    // Optimistic update
    const previousState = isFav;
    setIsFav(!isFav);
    
    try {
      const res = await toggleFavorite(listingId);
      if (res.error) {
        // Revert on error
        setIsFav(previousState);
      }
    } catch (e) {
      setIsFav(previousState);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <button 
      type="button" 
      onClick={handleToggle}
      disabled={isLoading}
      aria-label={isFav ? "Remove from favorites" : "Save to favorites"}
      className={`flex h-10 items-center gap-2 rounded-xl border px-4 text-sm font-medium shadow-sm transition-colors ${
        isFav 
          ? 'border-rose-300 bg-rose-50 text-rose-600 hover:bg-rose-100' 
          : 'border-slate-200 bg-white text-slate-600 hover:border-rose-300 hover:text-rose-600'
      }`}
    >
      <motion.span
        key={isFav ? 'filled' : 'empty'}
        initial={{ scale: 0.6 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 400, damping: 15 }}
        className="inline-flex"
      >
        <Heart size={15} className={isFav ? 'fill-current' : ''} />
      </motion.span>
      {isFav ? 'Saved' : 'Save'}
    </button>
  );
}
