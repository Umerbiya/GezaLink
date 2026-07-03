import AsyncStorage from '@react-native-async-storage/async-storage';

import { appConfig, storageKeys } from '@/config/app-config';

/**
 * On-device guest persistence — the mobile equivalent of the web's `localStorage`
 * lazy-auth caches (project.md §2.6.8, §5.5). Values expire after
 * `appConfig.guestDataTtlMs` of inactivity (project.md §6.3).
 */

export interface GuestContactInfo {
  name: string;
  phone: string;
  email?: string;
  /** Epoch ms of last write; used for TTL expiry. */
  savedAt: number;
}

export async function loadGuestFavorites(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKeys.guestFavorites);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export async function saveGuestFavorites(ids: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(storageKeys.guestFavorites, JSON.stringify(ids));
  } catch {
    // Non-fatal: favorites remain in memory for this session.
  }
}

export async function loadGuestContactInfo(): Promise<GuestContactInfo | null> {
  try {
    const raw = await AsyncStorage.getItem(storageKeys.guestContactInfo);
    if (!raw) return null;
    const info = JSON.parse(raw) as GuestContactInfo;
    if (!info?.savedAt || Date.now() - info.savedAt > appConfig.guestDataTtlMs) {
      await AsyncStorage.removeItem(storageKeys.guestContactInfo);
      return null;
    }
    return info;
  } catch {
    return null;
  }
}

export async function saveGuestContactInfo(
  info: Omit<GuestContactInfo, 'savedAt'>,
): Promise<void> {
  try {
    const payload: GuestContactInfo = { ...info, savedAt: Date.now() };
    await AsyncStorage.setItem(storageKeys.guestContactInfo, JSON.stringify(payload));
  } catch {
    // Non-fatal.
  }
}

/**
 * Explicit "Clear my saved info" action for guest settings (project.md §6.3 / PDP
 * right-to-deletion). Removes all on-device personal caches; keeps the anti-spam
 * device id and the language preference (non-personal).
 */
export async function clearGuestData(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([
      storageKeys.guestFavorites,
      storageKeys.guestContactInfo,
      storageKeys.applications,
      storageKeys.savedSearches,
      storageKeys.listingsCache,
    ]);
  } catch {
    // Non-fatal.
  }
}
