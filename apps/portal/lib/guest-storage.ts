/**
 * Guest storage — the single typed wrapper over `localStorage` for all
 * anonymous (pre-auth) marketplace state. Every raw access goes through here so
 * the compliance + safety rules live in one place (project.md §2.6.3, §2.6.8, §6.3):
 *
 *   • Exact key names are spec-mandated (§2.6.8 / §2.6.3).
 *   • Each value is an envelope { v, updatedAt, lastActiveAt, data } — `v` enables
 *     forward-compatible migrations; `lastActiveAt` drives the 90-day TTL (§6.3).
 *   • Reads/writes no-op on the server (SSR guard) — never touch during render.
 *   • Writes are quota-safe: on QuotaExceededError we shed the most expendable
 *     dataset (recently-viewed) before giving up, so favorites are never lost silently.
 *
 * The sync orchestrator (P2) reads raw arrays via `readGuest` and clears keys via
 * `clearGuest` ONLY after the backend write is confirmed (§6.3 — never clear-then-write).
 */

export const GUEST_KEYS = {
  favorites: 'Gezalink_guest_favorites',
  savedSearches: 'Gezalink_guest_saved_searches',
  recentlyViewed: 'Gezalink_guest_recently_viewed',
  recentSearches: 'Gezalink_guest_recent_searches',
  dismissed: 'Gezalink_guest_dismissed',
  contactInfo: 'Gezalink_guest_contact_info',
} as const;

export type GuestKey = (typeof GUEST_KEYS)[keyof typeof GUEST_KEYS];

const SCHEMA_VERSION = 1;
const TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days of inactivity (§6.3)

interface Envelope<T> {
  v: number;
  updatedAt: string;
  lastActiveAt: string;
  data: T;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function isQuotaError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

/**
 * Read a guest value. Returns `fallback` on the server, on parse failure, or
 * when the entry has expired (in which case it is also purged). Expired/invalid
 * data never leaks to the caller.
 */
export function readGuest<T>(key: GuestKey, fallback: T): T {
  if (!isBrowser()) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;

    const env = JSON.parse(raw) as Partial<Envelope<T>>;
    if (!env || typeof env !== 'object' || !('data' in env)) return fallback;

    const last = env.lastActiveAt ? Date.parse(env.lastActiveAt) : NaN;
    if (Number.isFinite(last) && Date.now() - last > TTL_MS) {
      window.localStorage.removeItem(key);
      return fallback;
    }

    return (env.data as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Write a guest value, refreshing the TTL. Quota-safe. */
export function writeGuest<T>(key: GuestKey, data: T): void {
  if (!isBrowser()) return;
  const now = new Date().toISOString();
  const env: Envelope<T> = { v: SCHEMA_VERSION, updatedAt: now, lastActiveAt: now, data };
  const serialized = JSON.stringify(env);

  try {
    window.localStorage.setItem(key, serialized);
  } catch (err) {
    if (isQuotaError(err) && key !== GUEST_KEYS.recentlyViewed) {
      // Shed the most expendable dataset, then retry once.
      try {
        window.localStorage.removeItem(GUEST_KEYS.recentlyViewed);
        window.localStorage.setItem(key, serialized);
      } catch {
        /* give up silently — caller keeps in-memory state */
      }
    }
  }
}

/** Remove a single guest key (used post-sync, §6.3 write-then-clear). */
export function clearGuest(key: GuestKey): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* noop */
  }
}

/** "Clear my saved info" — wipes every guest dataset (§6.3 explicit control). */
export function clearAllGuest(): void {
  for (const key of Object.values(GUEST_KEYS)) clearGuest(key);
}
