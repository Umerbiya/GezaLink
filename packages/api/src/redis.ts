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
 * The exception is a window that guards a request which costs money (an SMS or an
 * email: the auth rules in `auth-limits.ts` marked `failClosed`). There the same
 * outage would let anyone text any number without bound, so `slidingWindowAllow`
 * takes `{ failClosed: true }` and answers `false` when Redis cannot be asked.
 *
 * ---------------------------------------------------------------------------
 * No `REDIS_URL` → no limiting, silently
 * ---------------------------------------------------------------------------
 * That is the behaviour `enforceRatelimit` has always had without Upstash
 * configured, and §3.6 says to keep it: it is what lets `pnpm dev` run with no
 * Redis container. In production `apps/api` refuses to boot without it
 * (`apps/api/src/env.ts`) and the portal exits (`boot-env.ts`); a `failClosed`
 * window also refuses there if it ever is unset, and stays open in dev.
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
  status?: string;
  once?(event: 'ready', listener: () => void): unknown;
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
      // `enableOfflineQueue: false` makes a command sent before the socket is up throw, so the first request after a boot would
      // look like an outage (and a `failClosed` window would refuse it). Give the connection its own timeout to come up.
      if (client.status !== 'ready' && client.once) {
        const once = client.once.bind(client);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1_500);
          once('ready', () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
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
 * unreachable, which is the fail-open policy above. With `failClosed` it returns
 * `false` when Redis errors, or when it is absent in production; absent in dev
 * stays open so `pnpm dev` works with no container. Callers turn `false` into
 * whatever error their surface expects.
 */
export async function slidingWindowAllow(
  key: string,
  limit: number,
  windowMs: number,
  opts: { failClosed?: boolean } = {},
): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return opts.failClosed ? process.env.NODE_ENV !== 'production' : true;

  const now = Date.now();
  // A unique member per request: two requests in the same millisecond must both
  // count, and a ZSET keyed only by score would collapse them into one.
  const member = `${now}-${Math.random().toString(36).slice(2, 10)}`;

  try {
    return (await redis.eval(SLIDING_WINDOW, 1, key, now, windowMs, limit, member)) !== 0;
  } catch (error) {
    console.warn(
      `[redis] sliding-window check failed for ${key} (failing ${opts.failClosed ? 'closed' : 'open'}): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return !opts.failClosed;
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
