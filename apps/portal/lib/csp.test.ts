/**
 * The Content-Security-Policy `next.config.ts` bakes into the standalone build (video audit, dec-20). A listing video is a
 * `<video src>` on the media CDN; with no `media-src` the browser falls back to `default-src 'self'` and refuses it, while the
 * photos next to it (`img-src`) still load. This is the config the production build serves, imported and asked for its headers.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveMediaUrl } from '@Gezalink/api/media-url';

type Directives = Map<string, string[]>;

/** The config's headers for `/(.*)`, evaluated with exactly these build-time variables (an empty one counts as unset). */
async function headersFor(env: Record<string, string>): Promise<{ csp: Directives; all: Record<string, string> }> {
  vi.resetModules();
  for (const key of ['NEXT_PUBLIC_MEDIA_CDN_BASE', 'STORAGE_PRESIGN_ORIGIN', 'R2_ENDPOINT', 'NEXT_PUBLIC_API_BASE_URL']) vi.stubEnv(key, '');
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const config = (await import('../next.config')).default;
  const rules = await config.headers!();
  const all = Object.fromEntries(rules[0]!.headers.map((h) => [h.key, h.value]));
  const csp: Directives = new Map();
  for (const part of all['Content-Security-Policy']!.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) csp.set(name, values);
  }
  return { csp, all };
}

afterEach(() => vi.unstubAllEnvs());

const CDN = 'https://cdn.gezalink.test';

describe('Content-Security-Policy: media-src', () => {
  it('allows the media CDN host, so a listing video can play', async () => {
    const { csp } = await headersFor({ NEXT_PUBLIC_MEDIA_CDN_BASE: `${CDN}/` });
    expect(csp.get('media-src')).toEqual(["'self'", 'blob:', CDN]);
  });

  it('is exactly one media-src directive, and does not fall back to default-src for video', async () => {
    const { all } = await headersFor({ NEXT_PUBLIC_MEDIA_CDN_BASE: CDN });
    expect(all['Content-Security-Policy']!.match(/(^|;)\s*media-src /g)).toHaveLength(1);
  });

  it('allows the host a stored video key resolves to, and the poster beside it', async () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_BASE', CDN);
    const video = resolveMediaUrl('videos/6b1f2a2e-1f0d-4e7c-9a55-0c1c1b3a9d10/1766200000-ab12cd34.mp4')!;
    const poster = resolveMediaUrl('listings/6b1f2a2e-1f0d-4e7c-9a55-0c1c1b3a9d10/1766200000-ab12cd34.jpg')!;
    const { csp } = await headersFor({ NEXT_PUBLIC_MEDIA_CDN_BASE: CDN });
    expect(csp.get('media-src')).toContain(new URL(video).origin);
    expect(csp.get('img-src')).toContain(new URL(poster).origin); // the poster is an image: img-src already had the host
  });

  it('is limited to this origin and blob: when no CDN is configured (nothing remote is opened)', async () => {
    const { csp } = await headersFor({});
    expect(csp.get('media-src')).toEqual(["'self'", 'blob:']);
  });

  it('does not open video to the private-document origin, the API origin, or any wildcard', async () => {
    const { csp } = await headersFor({
      NEXT_PUBLIC_MEDIA_CDN_BASE: CDN,
      R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.test',
      STORAGE_PRESIGN_ORIGIN: 'https://acct.r2.cloudflarestorage.test',
      NEXT_PUBLIC_API_BASE_URL: 'https://api.gezalink.test',
    });
    const media = csp.get('media-src')!;
    expect(media).toEqual(["'self'", 'blob:', CDN]);
    expect(media.some((v) => v === '*' || v.startsWith('data:') || v.includes("'unsafe-"))).toBe(false);
  });
});

describe('Content-Security-Policy: the rest stays as strict as it was', () => {
  const full = {
    NEXT_PUBLIC_MEDIA_CDN_BASE: CDN,
    R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.test',
    NEXT_PUBLIC_API_BASE_URL: 'https://api.gezalink.test',
  };

  it('keeps default-src, object-src, base-uri, form-action and frame-ancestors closed', async () => {
    const { csp } = await headersFor(full);
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
  });

  it('adds no remote origin to script-src or connect-src beyond the API', async () => {
    const { csp } = await headersFor(full);
    expect(csp.get('script-src')).toEqual(["'self'", "'unsafe-inline'"]); // no unsafe-eval outside development
    expect(csp.get('connect-src')).not.toContain(CDN);
  });

  it('still lets photos and posters load from the CDN', async () => {
    const { csp } = await headersFor(full);
    expect(csp.get('img-src')).toContain(CDN);
  });

  it('keeps the other security headers', async () => {
    const { all } = await headersFor(full);
    expect(all['X-Frame-Options']).toBe('DENY');
    expect(all['X-Content-Type-Options']).toBe('nosniff');
    expect(all['Strict-Transport-Security']).toContain('max-age=31536000');
  });
});
