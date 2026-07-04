import 'server-only';
import type { PublicCacheTag } from './cache-tags';

// ============================================================================
// CROSS-APP PUBLIC CACHE INVALIDATION (§5.7)
// ============================================================================
//
// The portal and public-web are separate Next.js deployments, so `revalidateTag`
// called inside a portal server action / cron only touches the *portal's* cache.
// To invalidate the public-web CDN/ISR cache we POST to a small on-demand
// revalidation endpoint that public-web exposes (`/api/revalidate`), which runs
// `revalidateTag` in its own runtime.
//
// Best-effort by design: it never throws into the calling action (a failed
// revalidation must not fail an approval or a cron), and it no-ops when
// `PUBLIC_WEB_URL` is unset (local dev) — mirroring how `enforceRatelimit` and
// the SMS gateway degrade gracefully when unconfigured.
// ============================================================================

export async function revalidatePublicCache(tags: PublicCacheTag[]): Promise<void> {
  const base = process.env.PUBLIC_WEB_URL;
  if (!base || tags.length === 0) return; // dev no-op / nothing to do

  const secret = process.env.REVALIDATE_SECRET ?? process.env.CRON_SECRET ?? '';

  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/revalidate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': secret,
      },
      body: JSON.stringify({ tags }),
      // Never let a slow/unreachable public-web hang the admin action or cron.
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });

    if (!res.ok) {
      console.error('[revalidatePublicCache] non-OK response', res.status, tags);
    }
  } catch (e) {
    console.error('[revalidatePublicCache] request failed', tags, e);
  }
}
