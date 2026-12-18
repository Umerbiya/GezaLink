/**
 * The private bucket's credentials fall back to the media token when their own env vars are
 * unset OR blank (dec-13 R5.6). The shipped env examples leave `R2_DOCS_ACCESS_KEY_ID=` and
 * `R2_DOCS_SECRET_ACCESS_KEY=` empty; with `??` an empty string counted as a value, so on
 * production the private bucket looked unconfigured. Needs no R2 account: it only reads config.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isDocsBucketConfigured } from '../storage/r2';

const KEYS = [
  'R2_ENDPOINT',
  'R2_DOCS_BUCKET',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_DOCS_ACCESS_KEY_ID',
  'R2_DOCS_SECRET_ACCESS_KEY',
] as const;

describe('private bucket credentials', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k];
    process.env.R2_ENDPOINT = 'https://example.invalid';
    process.env.R2_DOCS_BUCKET = 'docs';
    process.env.R2_ACCESS_KEY_ID = 'media-id';
    process.env.R2_SECRET_ACCESS_KEY = 'media-secret';
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('is configured when the docs credentials are blank (falls back to the media token)', () => {
    process.env.R2_DOCS_ACCESS_KEY_ID = '';
    process.env.R2_DOCS_SECRET_ACCESS_KEY = '';
    expect(isDocsBucketConfigured()).toBe(true);
  });

  it('is configured when the docs credentials are unset', () => {
    delete process.env.R2_DOCS_ACCESS_KEY_ID;
    delete process.env.R2_DOCS_SECRET_ACCESS_KEY;
    expect(isDocsBucketConfigured()).toBe(true);
  });

  it('is not configured without a docs bucket, whatever the credentials', () => {
    process.env.R2_DOCS_BUCKET = '';
    expect(isDocsBucketConfigured()).toBe(false);
  });
});
