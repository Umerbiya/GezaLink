'use client';

import { create } from 'zustand';
import { readGuest, writeGuest, clearGuest, GUEST_KEYS } from '@/lib/guest-storage';
import type { GuestContactInfo } from '@/lib/marketplace-types';

/**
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
