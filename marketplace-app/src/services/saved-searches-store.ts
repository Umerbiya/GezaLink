import AsyncStorage from '@react-native-async-storage/async-storage';

import { storageKeys } from '@/config/app-config';
import type { SavedSearch } from '@/types/search';

/** Guest-mode local persistence for saved searches (mirrors favorites/applications). */

export async function loadLocalSavedSearches(): Promise<SavedSearch[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKeys.savedSearches);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedSearch[]) : [];
  } catch {
    return [];
  }
}

export async function saveLocalSavedSearches(items: SavedSearch[]): Promise<void> {
  try {
    await AsyncStorage.setItem(storageKeys.savedSearches, JSON.stringify(items));
  } catch {
    // Non-fatal.
  }
}

export async function clearLocalSavedSearches(): Promise<void> {
  try {
    await AsyncStorage.removeItem(storageKeys.savedSearches);
  } catch {
    // Non-fatal.
  }
}
