import { describe, expect, it, jest } from '@jest/globals';
import {
  DEFAULT_REMOTE_CONFIG,
  REFRESH_MIN_INTERVAL_MS,
  fetchRemoteConfig,
  isFlagOn,
  loadCachedConfig,
  parseRemoteConfig,
  saveCachedConfig,
  shouldRefresh,
  type ConfigClient,
  type ConfigStorage,
} from './remote-config';

const WIRE = {
  flags: { v2_listing_wizard: true, v2_billing: false },
  min_supported_version: '1.4.0',
  billing_enforce: false,
};

const clientReturning = (result: { data: unknown; error: { message: string } | null }): ConfigClient => ({
  request: jest.fn(async () => result) as unknown as ConfigClient['request'],
});

function memoryStorage(initial: Record<string, string> = {}): ConfigStorage & { store: Record<string, string> } {
  const store = { ...initial };
  return {
    store,
    getItem: async (k) => store[k] ?? null,
    setItem: async (k, v) => {
      store[k] = v;
    },
  };
}

describe('parseRemoteConfig', () => {
  it('maps the wire shape to the app shape', () => {
    expect(parseRemoteConfig(WIRE)).toEqual({
      flags: { v2_listing_wizard: true, v2_billing: false },
      minSupportedVersion: '1.4.0',
      billingEnforce: false,
    });
  });

  it('drops flag values that are not booleans', () => {
    const parsed = parseRemoteConfig({ ...WIRE, flags: { a: true, b: 'yes', c: 1, d: null } });
    expect(parsed?.flags).toEqual({ a: true });
  });

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['no flags', { min_supported_version: '1.0.0', billing_enforce: false }],
    ['array flags', { ...WIRE, flags: [] }],
    ['no version', { ...WIRE, min_supported_version: undefined }],
    ['empty version', { ...WIRE, min_supported_version: '' }],
    ['non-boolean billing_enforce', { ...WIRE, billing_enforce: 'false' }],
  ])('rejects %s', (_name, raw) => {
    expect(parseRemoteConfig(raw)).toBeNull();
  });
});

describe('isFlagOn', () => {
  it('is true only for a flag that is true', () => {
    const config = { ...DEFAULT_REMOTE_CONFIG, flags: { on: true, off: false } };
    expect(isFlagOn(config, 'on')).toBe(true);
    expect(isFlagOn(config, 'off')).toBe(false);
    expect(isFlagOn(config, 'unknown')).toBe(false);
  });

  it('every flag is off before any config has loaded', () => {
    expect(isFlagOn(DEFAULT_REMOTE_CONFIG, 'v2_listing_wizard')).toBe(false);
  });
});

describe('shouldRefresh', () => {
  it('refreshes on the first call and not again inside the interval', () => {
    expect(shouldRefresh(0, 1_000_000)).toBe(true);
    const t = 1_000_000;
    expect(shouldRefresh(t, t + REFRESH_MIN_INTERVAL_MS - 1)).toBe(false);
    expect(shouldRefresh(t, t + REFRESH_MIN_INTERVAL_MS)).toBe(true);
  });
});

describe('fetchRemoteConfig', () => {
  it('asks the marketplace config route and parses the answer', async () => {
    const client = clientReturning({ data: WIRE, error: null });
    await expect(fetchRemoteConfig(client)).resolves.toMatchObject({ minSupportedVersion: '1.4.0' });
    expect(client.request).toHaveBeenCalledWith('GET', '/config?app=marketplace');
  });

  it('returns null on an API error, a malformed body or a thrown network failure', async () => {
    await expect(fetchRemoteConfig(clientReturning({ data: null, error: { message: 'network_error' } }))).resolves.toBeNull();
    await expect(fetchRemoteConfig(clientReturning({ data: { nope: 1 }, error: null }))).resolves.toBeNull();
    const throwing: ConfigClient = { request: async () => { throw new Error('boom'); } };
    await expect(fetchRemoteConfig(throwing)).resolves.toBeNull();
  });
});

describe('cache', () => {
  it('round-trips a config through storage', async () => {
    const storage = memoryStorage();
    const config = parseRemoteConfig(WIRE)!;
    await saveCachedConfig(storage, 'k', config);
    await expect(loadCachedConfig(storage, 'k')).resolves.toEqual(config);
  });

  it('returns null for an empty, corrupt or foreign cache entry', async () => {
    await expect(loadCachedConfig(memoryStorage(), 'k')).resolves.toBeNull();
    await expect(loadCachedConfig(memoryStorage({ k: '{not json' }), 'k')).resolves.toBeNull();
    await expect(loadCachedConfig(memoryStorage({ k: '{"flags":{"a":true}}' }), 'k')).resolves.toBeNull();
  });

  it('swallows a storage write failure', async () => {
    const broken: ConfigStorage = { getItem: async () => null, setItem: async () => { throw new Error('disk full'); } };
    await expect(saveCachedConfig(broken, 'k', DEFAULT_REMOTE_CONFIG)).resolves.toBeUndefined();
  });
});
