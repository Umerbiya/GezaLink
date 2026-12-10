import AsyncStorage from '@react-native-async-storage/async-storage';

import { storageKeys } from '@/config/app-config';
import type { Property } from '@/types/property';

/** Last-known listings, so an offline launch shows real data instead of samples (D2). Holds the first page of the feed only. */

export async function loadCachedListings(): Promise<Property[] | null> {
  try {
    const raw = await AsyncStorage.getItem(storageKeys.listingsCache);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as Property[]) : null;
  } catch {
    return null;
  }
}

export async function saveCachedListings(listings: Property[]): Promise<void> {
  try {
    await AsyncStorage.setItem(storageKeys.listingsCache, JSON.stringify(listings));
  } catch {
    // Non-fatal.
  }
}
