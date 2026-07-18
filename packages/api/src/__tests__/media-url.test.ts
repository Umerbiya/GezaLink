import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolveMediaUrl, resolveListingMediaUrl } from '../media-url';

const ORIGINAL_ENV = { ...process.env };

describe('resolveMediaUrl', () => {
  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_MEDIA_CDN_BASE;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('returns null for null / undefined / empty', () => {
    expect(resolveMediaUrl(null)).toBeNull();
    expect(resolveMediaUrl(undefined)).toBeNull();
    expect(resolveMediaUrl('')).toBeNull();
  });

  it('passes absolute http(s) URLs through unchanged (legacy full-URL rows)', () => {
    const url =
      'https://axsprpztosatvolqnyvm.supabase.co/storage/v1/object/public/media/listings/x/y.webp';
    expect(resolveMediaUrl(url)).toBe(url);
  });

  it('prefixes bare keys with the CDN base when set', () => {
    process.env.NEXT_PUBLIC_MEDIA_CDN_BASE = 'https://cdn.gezalink.com';
    expect(resolveMediaUrl('listings/abc/1.webp')).toBe(
      'https://cdn.gezalink.com/listings/abc/1.webp',
    );
  });

  it('normalizes trailing slash on CDN base and leading slash on key', () => {
    process.env.NEXT_PUBLIC_MEDIA_CDN_BASE = 'https://cdn.gezalink.com/';
    expect(resolveMediaUrl('/listings/abc/1.webp')).toBe(
      'https://cdn.gezalink.com/listings/abc/1.webp',
    );
  });

  it('falls back to Supabase public URL when no CDN base is configured', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://axsprpztosatvolqnyvm.supabase.co';
    expect(resolveMediaUrl('listings/abc/1.webp')).toBe(
      'https://axsprpztosatvolqnyvm.supabase.co/storage/v1/object/public/media/listings/abc/1.webp',
    );
  });

  it('CDN base takes precedence over Supabase fallback', () => {
    process.env.NEXT_PUBLIC_MEDIA_CDN_BASE = 'https://cdn.gezalink.com';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://axsprpztosatvolqnyvm.supabase.co';
    expect(resolveMediaUrl('listings/abc/1.webp')).toBe(
      'https://cdn.gezalink.com/listings/abc/1.webp',
    );
  });
});

describe('resolveListingMediaUrl', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_MEDIA_CDN_BASE = 'https://cdn.gezalink.com';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('prefers watermarked_url over storage_url', () => {
    expect(
      resolveListingMediaUrl({
        storage_url: 'listings/a/original.webp',
        watermarked_url: 'listings/a/wm.webp',
      }),
    ).toBe('https://cdn.gezalink.com/listings/a/wm.webp');
  });

  it('falls back to storage_url when watermarked_url is null', () => {
    expect(
      resolveListingMediaUrl({
        storage_url: 'listings/a/original.webp',
        watermarked_url: null,
      }),
    ).toBe('https://cdn.gezalink.com/listings/a/original.webp');
  });

  it('returns null when both fields are empty', () => {
    expect(
      resolveListingMediaUrl({ storage_url: null, watermarked_url: null }),
    ).toBeNull();
  });
});
