// ============================================================================
// Media URL resolver — bare-key-safe, host-portable.
// ============================================================================
//
// `ListingMedia.storage_url` and `.watermarked_url` are supposed to hold a bare
// Supabase Storage object key (e.g. `listings/<uuid>/<file>.webp`) after the
// 2026-07-18 normalization migration. Historically the marketplace-app owner
// upload path wrote full Supabase public URLs, and legacy rows may still carry
// that format — so this helper accepts both:
//
//   • Absolute URL (`http(s)://…`) — returned unchanged.
//   • Bare key — resolved to a public URL via `NEXT_PUBLIC_MEDIA_CDN_BASE` if
//     set (e.g. `https://cdn.gezalink.com`), otherwise via the Supabase Storage
//     public path built from `NEXT_PUBLIC_SUPABASE_URL`.
//
// The env-based fallback means flipping media storage to Cloudflare R2 is a
// one-line env change — no data migration, no code redeploy needed.
//
// This module is intentionally free of `server-only` and Supabase SDK imports
// so it can be used from both server and client components.
// ============================================================================

const MEDIA_BUCKET = 'media';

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

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (supabaseUrl) {
    return `${trimTrailingSlash(supabaseUrl)}/storage/v1/object/public/${MEDIA_BUCKET}/${key}`;
  }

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
