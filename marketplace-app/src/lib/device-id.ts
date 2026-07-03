import AsyncStorage from '@react-native-async-storage/async-storage';

import { storageKeys } from '@/config/app-config';

let cached: string | null = null;

/** RFC-4122-ish v4 id (not crypto-grade; only a stable device identifier). */
function uuidv4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Stable per-install device id, used for lead velocity limiting (project.md §6.2).
 * Persisted in AsyncStorage; more reliable than IP under carrier-grade NAT.
 */
export async function getDeviceId(): Promise<string> {
  if (cached) return cached;
  try {
    const existing = await AsyncStorage.getItem(storageKeys.deviceId);
    if (existing) {
      cached = existing;
      return existing;
    }
    const id = uuidv4();
    await AsyncStorage.setItem(storageKeys.deviceId, id);
    cached = id;
    return id;
  } catch {
    cached = cached ?? uuidv4();
    return cached;
  }
}
