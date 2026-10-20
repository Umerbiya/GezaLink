/**
 * Media URL resolution. The rules are shared by both Expo apps
 * (`resolveMediaUrlWith` in `@Gezalink/api-client`, P1.6). This wrapper exists
 * because Expo inlines `process.env.EXPO_PUBLIC_MEDIA_CDN_BASE` only where it is
 * written literally in app code.
 */
import { resolveListingMediaUrlWith, resolveMediaUrlWith } from '@Gezalink/api-client';

/** A stored media reference (bare key or full URL) → display URL; null for nothing. */
export function resolveMediaUrl(value: string | null | undefined): string | null {
  return resolveMediaUrlWith(process.env.EXPO_PUBLIC_MEDIA_CDN_BASE, value);
}

/** Prefer `watermarked_url`, fall back to `storage_url`. */
export function resolveListingMediaUrl(media: { storage_url?: string | null; watermarked_url?: string | null }): string | null {
  return resolveListingMediaUrlWith(process.env.EXPO_PUBLIC_MEDIA_CDN_BASE, media);
}
