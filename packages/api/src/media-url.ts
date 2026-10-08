// ============================================================================
// Media URL resolver — bare-key-safe, host-portable.
// ============================================================================
//
// `ListingMedia.storage_url` and `.watermarked_url` hold a bare object key
// (e.g. `listings/<uuid>/<file>.webp`) in the public R2 media bucket. This helper
// also accepts a full URL, so any legacy row that carries one still works:
//
//   • Absolute URL (`http(s)://…`) — returned unchanged.
//   • Bare key — resolved via `NEXT_PUBLIC_MEDIA_CDN_BASE`
//     (e.g. `https://cdn.gezalink.com`).
//
// This module is intentionally free of `server-only` and SDK imports so it can
// be used from both server and client components.
// ============================================================================

function trimTrailingSlash(s: string): string {
  return s.replace(/\/+$/, '');
}

function trimLeadingSlash(s: string): string {
  return s.replace(/^\/+/, '');
}

/**
 * Resolves a stored media reference (bare key OR legacy full URL) to a display
 * URL. Returns `null` for null/empty input so callers can `?? placeholder` at
 * the render site.
 */
export function resolveMediaUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;

  const key = trimLeadingSlash(value);
  const cdnBase = process.env.NEXT_PUBLIC_MEDIA_CDN_BASE;
  if (cdnBase) return `${trimTrailingSlash(cdnBase)}/${key}`;

  // No base configured — return the bare key so a missing env is loud (broken
  // <img>) rather than silent (works locally, breaks in prod).
  return key;
}

/**
 * Prefer `watermarked_url`, fall back to `storage_url`. Both are resolved via
 * `resolveMediaUrl`, so either format is accepted for either field.
 */
export function resolveListingMediaUrl(media: {
  storage_url?: string | null;
  watermarked_url?: string | null;
}): string | null {
  return resolveMediaUrl(media.watermarked_url) ?? resolveMediaUrl(media.storage_url);
}
