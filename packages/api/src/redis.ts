/**
 * The self-hosted Redis client and the one sliding-window primitive built on it —
 * migration plan §3.6.
 *
 *
 * ---------------------------------------------------------------------------
 * Why a Lua script and not INCR
 * ---------------------------------------------------------------------------
 * `INCR` + `EXPIRE` on a time-bucketed key is a *fixed* window: 10-per-10s admits
 * 20 requests across a bucket boundary. Every limit in this codebase was tuned
 * against Upstash's `slidingWindow`, so a swap to a fixed window would quietly
 * double every one of them. This keeps a sorted set of request timestamps,
 * discards everything older than the window and counts the rest — the same
 * algorithm, so the same numbers keep meaning the same thing.
 *
 * It runs as one atomic `EVAL` rather than a MULTI so two concurrent requests
 * cannot both observe `count == limit - 1` and both be admitted.
 *
 * ---------------------------------------------------------------------------
 * Fail open, and why that is the right direction *here*
 * ---------------------------------------------------------------------------
 * An unreachable Redis admits the request. Rate limiting on these paths is abuse
 * control, not authorization: the cost of failing open is some spam, and the cost
 * of failing closed is that a Redis restart signs everyone out of the marketplace
 * and blocks every upload.
 *
 * The contrast worth keeping in view is `packages/auth/src/revocation.ts`, which
 * uses the same store and throws. That one *is* authorization — it is what makes
 * `profiles.status` suspended/deleted immediate — so it must fail closed. Same
 * infrastructure, opposite policy, on purpose.
 *
 * ---------------------------------------------------------------------------
 * No `REDIS_URL` → no limiting, silently
 * ---------------------------------------------------------------------------
 * That is the behaviour `enforceRatelimit` has always had without Upstash
 * configured, and §3.6 says to keep it: it is what lets `pnpm dev` run with no
 * Redis container. The one loud complaint lives in `apps/api/src/env.ts`, at boot,
 * in production only.
 *
 * Historical note: before Phase 7 moved the portal off Cloudflare Workers, this
 * also meant Workers got no rate limiting at all — `ioredis` is a TCP client,
 * Workers cannot open a raw socket, and `REDIS_URL` was never set there. The
 * dynamic `import()` below is a leftover from that: it kept merely *loading* this
 * module on Workers from failing on Node built-ins. Now that both `apps/portal`
 * and `apps/api` are plain Node processes, it is no longer load-bearing, just
 * harmless.
 */

type RedisLike = {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
  quit(): Promise<unknown>;
};

const SLIDING_WINDOW = `
local key    = KEYS[1]
local now    = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit  = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
if redis.call('ZCARD', key) >= limit then
  return 0
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return 1
`;

let client: RedisLike | null | undefined;
let connecting: Promise<RedisLike | null> | undefined;

export async function getRedis(): Promise<RedisLike | null> {
  if (client !== undefined) return client;
  if (connecting) return connecting;

  const url = process.env.REDIS_URL;
  if (!url) {
    client = null;
    return null;
  }

  connecting = (async () => {
    try {
      const { default: Redis } = await import('ioredis');
      const instance = new Redis(url, {
        // A limiter that queues is a limiter that adds latency to the request it
        // was meant to protect. Fail fast, then fall open.
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 1_000,
      });
      instance.on('error', (error: Error) => {
        console.warn(`[redis] error (rate limits failing open): ${error.message}`);
      });
      client = instance as unknown as RedisLike;
      return client;
    } catch (error) {
      console.warn(
        `[redis] could not initialise (rate limits failing open): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      client = null;
      return null;
    } finally {
      connecting = undefined;
    }
  })();

  return connecting;
}

/**
 * One sliding-window check.
 *
 * Returns `true` when the request is admitted — including when Redis is absent or
 * unreachable, which is the fail-open policy above. Callers turn `false` into
 * whatever error their surface expects.
 */
export async function slidingWindowAllow(
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return true;

  const now = Date.now();
  // A unique member per request: two requests in the same millisecond must both
  // count, and a ZSET keyed only by score would collapse them into one.
  const member = `${now}-${Math.random().toString(36).slice(2, 10)}`;

  try {
    return (await redis.eval(SLIDING_WINDOW, 1, key, now, windowMs, limit, member)) !== 0;
  } catch (error) {
    console.warn(
      `[redis] sliding-window check failed for ${key} (failing open): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return true;
  }
}

/**
 * Run one atomic Lua script. Returns `null` when Redis is absent or the call
 * fails, so a caller that wants fail-open can treat `null` as "no information".
 * Used by `login-lockout.ts`; the sliding window above is the other client.
 */
export async function redisEval(
  script: string,
  keys: string[],
  args: Array<string | number> = [],
): Promise<unknown | null> {
  const redis = await getRedis();
  if (!redis) return null;
  try {
    return await redis.eval(script, keys.length, ...keys, ...args);
  } catch (error) {
    console.warn(
      `[redis] eval failed for ${keys.join(',')} (failing open): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return null;
  }
}

/** Graceful shutdown for the Fastify service and the scheduler. */
export async function closeRedis(): Promise<void> {
  if (client) {
    await client.quit().catch(() => {});
  }
  client = undefined;
  connecting = undefined;
}

/** Test seam: drop the memoised client so a test can point at another store. */
export function __resetRedisForTests(): void {
  client = undefined;
  connecting = undefined;
}
