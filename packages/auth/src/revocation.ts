/**
 * Immediate access revocation.
 *
 * Migration plan §2.6 decides this explicitly, and the reasoning is worth
 * keeping next to the code. Putting `role` in the (verified) session cookie
 * removes a database round trip from every `/admin/*` request, at the cost of up
 * to `SESSION_CACHE_MAX_AGE_SECONDS` of staleness. For a *demotion* — admin
 * → moderator — five minutes of staleness is a product decision and an
 * acceptable one. For `profiles.status = 'suspended'` or `'deleted'` it is not: it is a
 * security block, the thing you reach for when someone should be out *now*.
 *
 * So revocation gets its own path that does not wait for a cookie to expire: a
 * Redis deny-list, one `GET` per admin request (~0.2ms), checked in middleware.
 * The plan's recommendation, implemented literally.
 *
 * Three properties that matter more than the code:
 *
 * - **Upstash REST, not the SDK.** The middleware runs on the Edge runtime.
 *   `fetch` against the REST endpoint works there; a TCP Redis client does not.
 *
 *   This is why Phase 3's §3.6 Redis swap did **not** touch this file, and the
 *   distinction is worth being precise about. §3.6 says "drop `@upstash/*` from
 *   `packages/api`" — done: `packages/api/src/redis.ts` is `ioredis` against the
 *   self-hosted server now. This module never depended on those packages; it
 *   speaks HTTP to an Upstash-*hosted* endpoint, because that is the only thing
 *   that works from Edge middleware.
 *
 *   **The self-hosted Redis has no REST interface, so this has no replacement
 *   yet.** It keeps working until the Supabase/Upstash accounts go away, and then
 *   `checkRevoked()` starts returning `'unknown'` on every call — which is
 *   fail-closed (the middleware falls back to an authoritative database read, one
 *   extra query per `/admin/*` request) rather than a bypass. But `markRevoked()`
 *   **throws in production**, so revoking an admin would start failing outright.
 *
 *   Resolving it needs a decision this phase cannot make, because it depends on
 *   the portal's runtime: either run the middleware under Node (Next 16 supports
 *   it) and use `ioredis` directly, or keep it on Edge and add a small
 *   `/internal/revocation/:userId` route on the Fastify API for it to `fetch`.
 *   Phase 7 picks the runtime, so Phase 7 picks this. Recorded in
 *   `docs/api/phase-3-findings.md` §6 and in the plan's risk register so it cannot
 *   be discovered at cutover.
 *
 * - **Fail-closed-ish, and explicit about it.** If Redis is unreachable this
 *   returns `'unknown'`, never `false`. The caller must then fall back to the
 *   authoritative database lookup rather than let the request through — the
 *   whole point is that a Redis outage must not become a revocation bypass.
 *
 * - **Not the only gate.** `assertActiveAssignment()` at the action layer still
 *   re-reads `profiles.status` from Postgres on every write. This
 *   deny-list makes revocation *fast*; that check makes it *true*. Defence in
 *   depth, as the plan puts it.
 */

/** Long enough to outlive any session (7d) plus slack, so an entry cannot expire early. */
const DENY_TTL_SECONDS = 60 * 60 * 24 * 30;

const key = (userId: string): string => `revoked:${userId}`;

type RedisConfig = { url: string; token: string };

function redisConfig(): RedisConfig | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

/** `true` when Redis is wired up. Callers use this to pick their fallback. */
export const isRevocationListConfigured = (): boolean => redisConfig() !== null;

async function command(config: RedisConfig, args: string[], timeoutMs: number): Promise<unknown> {
  const res = await fetch(`${config.url}/${args.map(encodeURIComponent).join('/')}`, {
    headers: { Authorization: `Bearer ${config.token}`, 'Cache-Control': 'no-store' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Upstash ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { result?: unknown } | null;
  return body?.result ?? null;
}

/**
 * Three-valued on purpose.
 *
 *   'revoked'  — deny, immediately
 *   'allowed'  — not on the list
 *   'unknown'  — Redis is absent or unreachable; the caller MUST fall back to an
 *                authoritative read. Never treat this as 'allowed'.
 */
export async function checkRevoked(userId: string): Promise<'revoked' | 'allowed' | 'unknown'> {
  const config = redisConfig();
  if (!config) return 'unknown';
  try {
    const result = await command(config, ['get', key(userId)], 1500);
    return result ? 'revoked' : 'allowed';
  } catch (error) {
    console.error('[auth] revocation deny-list unreachable', error);
    return 'unknown';
  }
}

/**
 * Add a user to the deny-list. Call this from every code path that sets
 * `profiles.status = 'suspended'` or `'deleted'`, in the same action — not from a cron, not
 * eventually.
 *
 * Deliberately **throws** on failure. A caller that revokes access and is told
 * it succeeded, while the deny-list silently did not take the entry, has been
 * lied to about a security operation; the action should report the failure and
 * let the admin retry.
 */
export async function markRevoked(userId: string): Promise<void> {
  const config = redisConfig();
  if (!config) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        '[auth] UPSTASH_REDIS_REST_URL/TOKEN are required in production: they back the ' +
          'revocation deny-list that makes access revocation immediate rather than ' +
          'eventual (up to a 5-minute session-cache window).',
      );
    }
    console.warn(`[auth:dev-noop] would deny-list ${userId}`);
    return;
  }
  await command(config, ['set', key(userId), '1', 'ex', String(DENY_TTL_SECONDS)], 3000);
}

/** Remove a user from the deny-list — un-revoke / re-assign. Throws on failure. */
export async function clearRevoked(userId: string): Promise<void> {
  const config = redisConfig();
  if (!config) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('[auth] UPSTASH_REDIS_REST_URL/TOKEN are required in production.');
    }
    console.warn(`[auth:dev-noop] would clear deny-list entry for ${userId}`);
    return;
  }
  await command(config, ['del', key(userId)], 3000);
}
