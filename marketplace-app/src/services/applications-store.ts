import AsyncStorage from '@react-native-async-storage/async-storage';

import { storageKeys } from '@/config/app-config';
import type { Application } from '@/types/application';

/**
 * Local persistence for submitted applications (guest lazy-auth, project.md §2.6.8).
 * Swap these for Supabase `Lead`/`ShowingRequest` queries once the backend is wired;
 * on sign-in, the cached rows link to the account by phone/email (project.md §2.6.5).
 */

export async function loadApplications(): Promise<Application[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKeys.applications);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Application[]) : [];
  } catch {
    return [];
  }
}

export async function saveApplications(applications: Application[]): Promise<void> {
  try {
    await AsyncStorage.setItem(storageKeys.applications, JSON.stringify(applications));
  } catch {
    // Non-fatal: applications remain in memory for this session.
  }
}
