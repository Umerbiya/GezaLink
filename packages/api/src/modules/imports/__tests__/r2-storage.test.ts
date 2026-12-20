/** The R2 implementation's routing and signing, offline (presigning needs no network). Real-bucket behaviour is the staging run of `infra/scripts/r2-import-spike.mjs`. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { r2ImportStorage } from '../r2-storage';

const KEYS = ['R2_ENDPOINT', 'R2_MEDIA_BUCKET', 'R2_DOCS_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_DOCS_ACCESS_KEY_ID', 'R2_DOCS_SECRET_ACCESS_KEY'] as const;
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  process.env.R2_ENDPOINT = 'https://acct.r2.example.com';
  process.env.R2_MEDIA_BUCKET = 'pub-media';
  process.env.R2_ACCESS_KEY_ID = 'AKIATEST';
  process.env.R2_SECRET_ACCESS_KEY = 'secret';
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('r2ImportStorage', () => {
  it('a staged key is never signed against the public bucket: with no private bucket it throws instead', async () => {
    const s = r2ImportStorage();
    await expect(s.presignPut('imports/b/m.jpg', 'image/jpeg', 60)).rejects.toThrow(/private bucket is not configured/);
    await expect(s.createMultipart('imports/b/m.mp4', 'video/mp4')).rejects.toThrow(/private bucket/);
    await expect(s.head('imports/b/m.jpg')).rejects.toThrow(/private bucket/);
  });

  it('staging keys sign for the private bucket, final keys for the public one, and a part URL names its upload and number', async () => {
    process.env.R2_DOCS_BUCKET = 'priv-docs';
    const s = r2ImportStorage();
    const staged = new URL(await s.presignPut('imports/b/m.jpg', 'image/jpeg', 60));
    expect(staged.pathname).toBe('/priv-docs/imports/b/m.jpg');
    expect(staged.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(staged.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    const final = new URL(await s.presignPut('listings/l/m.jpg', 'image/jpeg', 60));
    expect(final.pathname).toBe('/pub-media/listings/l/m.jpg');
    const part = new URL(await s.presignPart('imports/b/m.mp4', 'UP123', 3, 900));
    expect(part.pathname).toBe('/priv-docs/imports/b/m.mp4');
    expect(part.searchParams.get('partNumber')).toBe('3');
    expect(part.searchParams.get('uploadId')).toBe('UP123');
  });

  it('the private bucket may share the media token, and a blank private token counts as unset', async () => {
    process.env.R2_DOCS_BUCKET = 'priv-docs';
    process.env.R2_DOCS_ACCESS_KEY_ID = '';
    process.env.R2_DOCS_SECRET_ACCESS_KEY = '';
    const u = new URL(await r2ImportStorage().presignPut('imports/b/m.jpg', 'image/jpeg', 60));
    expect(u.searchParams.get('X-Amz-Credential')).toContain('AKIATEST');
  });
});
