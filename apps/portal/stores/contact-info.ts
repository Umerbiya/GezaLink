'use client';

import { create } from 'zustand';
import { readGuest, writeGuest, clearGuest, GUEST_KEYS } from '@/lib/guest-storage';
import type { GuestContactInfo } from '@/lib/marketplace-types';

/**
 * Guest contact auto-fill cache (§2.6.3). Populated when a guest submits a lead;
 * re-fills the contact form on later listings. NOT synced — once authed, forms
 * pull from the Profile and ignore this entirely (§2.6.8). Covered by the 90-day
 * TTL and the "Clear my saved info" control (§6.3).
 */
interface ContactInfoStore {
  info: GuestContactInfo | null;
  hydrated: boolean;
  hydrate: () => void;
  save: (info: GuestContactInfo) => void;
  clearLocal: () => void;
}

export const useContactInfoStore = create<ContactInfoStore>((set, get) => ({
  info: null,
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) return;
    const info = readGuest<GuestContactInfo | null>(GUEST_KEYS.contactInfo, null);
    set({ info: info ?? null, hydrated: true });
  },

  save: (info) => {
    set({ info });
    writeGuest(GUEST_KEYS.contactInfo, info);
  },

  clearLocal: () => {
    clearGuest(GUEST_KEYS.contactInfo);
    set({ info: null });
  },
}));
