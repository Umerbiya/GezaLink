// ============================================================================
// Media URL resolver — bare-key-safe, host-portable.
// ============================================================================
//
// Phase 8 (marketplace-app off Supabase, onto the Fastify REST API). Verbatim
// port of `packages/api/src/media-url.ts` — that file is already dependency-free
// (no Node/Next imports), so the only change here is the env var names:
// `NEXT_PUBLIC_*` (Next.js) → `EXPO_PUBLIC_*` (Expo).
//
// The Supabase Storage fallback branch is DROPPED (not ported): Phase 4 of the
// REST-API migration already made R2 the only store for writes, and Supabase
// Storage reads stop being valid once this app's 30-day grace window (migration
// plan §8.4) ends. Keeping a fallback that points at a storage backend this app
// no longer writes to would silently mask a missing `EXPO_PUBLIC_MEDIA_CDN_BASE`
// rather than surfacing it — the same "loud beats silent" reasoning the original
// file used to justify returning the bare key when nothing is configured.
//
// `ListingMedia.storage_url` / `.watermarked_url` hold a bare R2 object key
// (e.g. `listings/<uuid>/<file>.webp`) or, for legacy rows, a full URL — both
// are accepted here.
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
  const cdnBase = process.env.EXPO_PUBLIC_MEDIA_CDN_BASE;
  if (cdnBase) return `${trimTrailingSlash(cdnBase)}/${key}`;

  // No CDN base configured — return the bare key so a missing env is loud
  // (broken <Image>) rather than silent (works locally, breaks in prod).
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
