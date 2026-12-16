/**
 * dec-13 R5.3 finding F3: the portal's Content-Security-Policy must let the browser reach `apps/api`.
 *
 * The inbox opens an `EventSource` to `<NEXT_PUBLIC_API_BASE_URL>/v1/events` (`hooks/use-realtime-topics.ts`). `connect-src 'self'`
 * refused it, so the web chat had no real time. `headers()` is evaluated when the config is loaded, so each case sets the build
 * variables, loads a fresh copy of `next.config.ts` and reads the header it would send.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

async function connectSrc(env: Record<string, string | undefined>): Promise<string> {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) vi.stubEnv(k, '');
    else vi.stubEnv(k, v);
  }
  const mod = await import('../next.config');
  const rules = await (mod.default as { headers: () => Promise<Array<{ headers: Array<{ key: string; value: string }> }>> }).headers();
  const csp = rules[0]!.headers.find((h) => h.key === 'Content-Security-Policy')!.value;
  const directive = csp.split('; ').find((d) => d.startsWith('connect-src '));
  expect(directive, 'a connect-src directive').toBeDefined();
  return directive!;
}

afterEach(() => vi.unstubAllEnvs());

describe('CSP connect-src', () => {
  it('names the API origin (path and trailing slash dropped), so the EventSource is allowed', async () => {
    const d = await connectSrc({ NEXT_PUBLIC_API_BASE_URL: 'https://api.gezalink.et/' });
    expect(d.split(' ')).toContain('https://api.gezalink.et');
    expect(d.split(' ')).toContain("'self'");
  });

  it('keeps the map tiles and the storage presign origin next to it', async () => {
    const d = await connectSrc({
      NEXT_PUBLIC_API_BASE_URL: 'https://api.staging.gezalink.et',
      STORAGE_PRESIGN_ORIGIN: 'https://acct.r2.cloudflarestorage.com',
    });
    expect(d).toContain('https://api.staging.gezalink.et');
    expect(d).toContain('https://tiles.openfreemap.org');
    expect(d).toContain('https://acct.r2.cloudflarestorage.com');
  });

  it('adds nothing when the variable is unset or not a URL (the hook no-ops in the same case)', async () => {
    for (const v of [undefined, '', 'not a url']) {
      const d = await connectSrc({ NEXT_PUBLIC_API_BASE_URL: v });
      expect(d, String(v)).not.toMatch(/https?:\/\/(?!tiles\.openfreemap\.org|[^ ]*r2\.cloudflarestorage)/);
      expect(d.startsWith("connect-src 'self'")).toBe(true);
    }
  });

  it('never opens connect-src to a wildcard', async () => {
    const d = await connectSrc({ NEXT_PUBLIC_API_BASE_URL: 'https://api.gezalink.et' });
    expect(d).not.toMatch(/\*|https:(\s|$)/);
  });
});
