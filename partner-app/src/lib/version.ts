/**
 * Forced-update gate (Phase 8, migration plan §8.4). Hand-rolled comparator —
 * a `"major.minor.patch"` triple compare is not worth a dependency.
 */
import Constants from 'expo-constants';

import { apiClient } from './api';

/** `-1` if `a < b`, `0` if equal, `1` if `a > b`. Malformed input sorts as `0.0.0`. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const parse = (v: string) =>
    v
      .split('.')
      .slice(0, 3)
      .map((n) => Number.parseInt(n, 10) || 0);
  const [aMajor, aMinor, aPatch] = parse(a);
  const [bMajor, bMinor, bPatch] = parse(b);
  if (aMajor !== bMajor) return aMajor < bMajor ? -1 : 1;
  if (aMinor !== bMinor) return aMinor < bMinor ? -1 : 1;
  if (aPatch !== bPatch) return aPatch < bPatch ? -1 : 1;
  return 0;
}

/** This install's version, from `app.json`. */
export function currentAppVersion(): string {
  return Constants.expoConfig?.version ?? '0.0.0';
}

/**
 * `GET /v1/config/min-version?app=partner` — guest-callable, no auth needed.
 * Fails OPEN: any error (offline, server down) resolves `false` so a broken
 * network never locks a broker out of an app they're already signed into.
 */
export async function isUpdateRequired(): Promise<boolean> {
  try {
    const { data, error } = await apiClient.request<{ min_version: string; latest_version: string }>(
      'GET',
      '/config/min-version?app=partner',
    );
    if (error || !data?.min_version) return false;
    return compareVersions(currentAppVersion(), data.min_version) < 0;
  } catch {
    return false;
  }
}
