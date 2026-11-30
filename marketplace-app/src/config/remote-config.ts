/**
 * Remote config — `GET /v1/config` (v2 S0.2): feature flags, the minimum supported app version and
 * whether posting is charged. Fetched at boot, on sign-in/out and whenever the app returns to the foreground
 * (`providers/remote-config-provider.tsx`); this file is the pure part, so it runs under plain jest.
 *
 * Fail-open on the network, fail-closed on flags: any error keeps the last good config (from memory or from
 * storage), and with none at all every flag reads as off. A flag is a rollout switch, never an authorization
 * check — the server enforces whatever a flag exposes.
 */

export interface RemoteConfig {
  /** Evaluated server-side for the signed-in user (or the guest). Unknown flag = off. */
  flags: Record<string, boolean>;
  /** Below this, the app must update. The update gate (`app/update-required.tsx`) still owns the screen. */
  minSupportedVersion: string;
  /** Posting is charged. Always false until the v2 billing stage. */
  billingEnforce: boolean;
}

export const DEFAULT_REMOTE_CONFIG: RemoteConfig = {
  flags: {},
  minSupportedVersion: '0.0.0',
  billingEnforce: false,
};

/** Matches the server's flag cache TTL: asking more often cannot return anything newer. */
export const REFRESH_MIN_INTERVAL_MS = 30_000;

/** The wire shape (`{ flags, min_supported_version, billing_enforce }`) → `RemoteConfig`, or null if it is not that. */
export function parseRemoteConfig(raw: unknown): RemoteConfig | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.flags !== 'object' || r.flags === null || Array.isArray(r.flags)) return null;
  if (typeof r.min_supported_version !== 'string' || r.min_supported_version === '') return null;
  if (typeof r.billing_enforce !== 'boolean') return null;

  const flags: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(r.flags)) {
    if (typeof value === 'boolean') flags[key] = value;
  }
  return { flags, minSupportedVersion: r.min_supported_version, billingEnforce: r.billing_enforce };
}

export function isFlagOn(config: RemoteConfig, key: string): boolean {
  return config.flags[key] === true;
}

/** Throttle: a foreground event within the interval of the last attempt does nothing. */
export function shouldRefresh(lastAttemptAt: number, now: number): boolean {
  return now - lastAttemptAt >= REFRESH_MIN_INTERVAL_MS;
}

/** The slice of `@Gezalink/api-client` this needs. */
export interface ConfigClient {
  request<T = unknown>(
    method: 'GET',
    path: string,
  ): Promise<{ data: T | null; error: { message: string } | null }>;
}

/** The slice of AsyncStorage this needs. */
export interface ConfigStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/** One fetch. `null` on any failure (network, non-2xx, malformed body): the caller keeps what it has. */
export async function fetchRemoteConfig(client: ConfigClient): Promise<RemoteConfig | null> {
  try {
    const { data, error } = await client.request<unknown>('GET', '/config?app=marketplace');
    if (error || data == null) return null;
    return parseRemoteConfig(data);
  } catch {
    return null;
  }
}

export async function loadCachedConfig(storage: ConfigStorage, key: string): Promise<RemoteConfig | null> {
  try {
    const raw = await storage.getItem(key);
    if (!raw) return null;
    const c = JSON.parse(raw) as Partial<RemoteConfig>;
    // Stored in the app's own shape; re-validate rather than trust a blob from an older build.
    return parseRemoteConfig({
      flags: c.flags,
      min_supported_version: c.minSupportedVersion,
      billing_enforce: c.billingEnforce,
    });
  } catch {
    return null;
  }
}

export async function saveCachedConfig(storage: ConfigStorage, key: string, config: RemoteConfig): Promise<void> {
  try {
    await storage.setItem(key, JSON.stringify(config));
  } catch {
    // A cache that cannot be written is only a cold start later.
  }
}
