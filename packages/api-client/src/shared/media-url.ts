/**
 * Stored media reference → display URL, shared by both Expo apps (P1.6). The
 * portal's twin is `packages/api/src/media-url.ts` (same rules, `NEXT_PUBLIC_*`).
 *
 * `ListingMedia.storage_url` / `.watermarked_url` and the R2 keys the apps mint
 * (avatars, agreement photos) are bare object keys; legacy rows may hold a full
 * URL. An absolute URL is returned unchanged; a bare key is joined to the CDN base.
 *
 * The base is a parameter because Expo only inlines `process.env.EXPO_PUBLIC_*`
 * when the expression is written literally in app code, so each app keeps a
 * one-line wrapper that passes it. With no base the bare key comes back, so a
 * missing env var is a visibly broken image rather than a silent fallback.
 */
export function resolveMediaUrlWith(cdnBase: string | null | undefined, value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  const key = value.replace(/^\/+/, '');
  return cdnBase ? `${cdnBase.replace(/\/+$/, '')}/${key}` : key;
}

/** Prefer `watermarked_url`, fall back to `storage_url`; either may be a key or a URL. */
export function resolveListingMediaUrlWith(
  cdnBase: string | null | undefined,
  media: { storage_url?: string | null; watermarked_url?: string | null },
): string | null {
  return resolveMediaUrlWith(cdnBase, media.watermarked_url) ?? resolveMediaUrlWith(cdnBase, media.storage_url);
}
