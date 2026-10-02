// ============================================================================
// Media URL resolver — bare-key-safe, host-portable.
// ============================================================================
//
// Copied from `packages/api/src/media-url.ts` (dependency-free — no Node/Next
// imports) for Phase 8: `partner-app` cannot resolve workspace packages (it is
// not a pnpm workspace member), so this is a deliberate verbatim copy, not an
// import. `NEXT_PUBLIC_*` renamed to `EXPO_PUBLIC_*`.
//
// `ListingMedia.storage_url` / `.watermarked_url` (and the R2 object keys this
// app mints directly, e.g. avatars, agreement photos) are bare object keys
// after the 2026-07-18 normalization migration. Legacy rows may still carry a
// full Supabase Storage URL, so this helper accepts both:
//
//   • Absolute URL (`http(s)://…`) — returned unchanged.
//   • Bare key — resolved via `EXPO_PUBLIC_MEDIA_CDN_BASE`.
//
// Unlike the portal's copy, there is no Supabase-Storage-URL fallback here:
// Phase 4 finished the R2 migration, mobile writes only ever go to R2, and
// Supabase Storage reads are being retired — a missing CDN base should be a
// loud, obviously-broken image rather than a silent reach back to Supabase.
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

  // No base configured — return the bare key so a missing env is loud (broken
  // <Image>) rather than silent.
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
