/**
 * The Fastify service — migration plan §3.1.
 *
 * Four deviations from §3.1's snippet, each for a reason worth stating.
 *
 * 1. **`fastify-type-provider-zod` is not used.** The plan registers its
 *    `validatorCompiler`/`serializerCompiler`. That compiler validates *responses*
 *    against a schema, and §3.7's first exit criterion is "byte-identical payloads
 *    to PostgREST". These functions build their own JSON in SQL; running it
 *    through a zod serializer is not byte-identical, and a schema one nullable
 *    field out of date would silently strip fields from a working response.
 *    Requests are validated with zod directly in the handlers, where the schemas
 *    come from the live catalog (`rpc/registry.ts`) — so input is fully checked
 *    and output is passed through untouched.
 *
 * 2. **Better Auth is mounted from the existing singleton**, not constructed
 *    here. §3.1 builds it in `apps/api/src/auth/`; phase-2-findings §2 already
 *    moved it to `packages/api/src/auth-server.ts` so the portal can reach
 *    identity in-process. A second instance would mean two JWKS caches, two
 *    rate-limit counters and two copies of the `session.create` hook writing to
 *    one sessions table.
 *
 * 3. **`/v1/auth/*` is mounted at Better Auth's own `basePath`.** The instance is
 *    configured with `basePath: '/api/auth'` (so it lands where the portal's
 *    Supabase routes were). Rewriting the URL on the way in is what lets the same
 *    instance serve both prefixes — the alternative, a second instance with a
 *    different basePath, is deviation 2 again.
 *
 * 4. **`@fastify/rate-limit` is registered without a Redis store.** It is the
 *    per-connection backstop; application rate limiting is `enforceRatelimit()`
 *    (now on self-hosted Redis, §3.6), and Better Auth has its own limiter on the
 *    auth endpoints. Three limiters sharing one Redis key space is how a login
 *    limit silently becomes a global one.
 */

import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { hasOversizedArray } from '@Gezalink/core-sdk/input-size';
import { auth } from '@Gezalink/api/auth-server';
import { getRedis } from '@Gezalink/api/redis';
import { prisma } from '@Gezalink/database';

import { authRequestAllowed } from './auth-limits.ts';

import { resolveIdentity, toWebHeaders } from './context.ts';
import { loadEnv, type Env } from './env.ts';
import { registerEndpointUsage } from './observability/endpoint-usage.ts';
import { realtimeBus } from './realtime/bus.ts';
import { registerReadyRoute, type Probes } from './readiness.ts';
import { registerInternalRoutes } from './routes/internal/index.ts';
import { registerSetInitialPasswordRoute } from './routes/v1/auth-set-password.ts';
import { registerConfigRoutes } from './routes/v1/config.ts';
import { registerContractRoutes } from './routes/v1/contracts.ts';
import { registerDirectReads } from './routes/v1/direct-reads.ts';
import { registerEventsRoute } from './routes/v1/events.ts';
import { registerMediaRoutes } from './routes/v1/media.ts';
import { registerRpcRoutes } from './routes/v1/rpc-routes.ts';

/** Better Auth's configured basePath. Rewritten onto from `/v1/auth`. */
const AUTH_BASE_PATH = '/api/auth';
/** Both prefixes the handler answers on: the app's `/v1/auth` and Better Auth's own `/api/auth`. */
const AUTH_PREFIX = /^\/(?:v1|api)\/auth/;

/** A session cache cookie being written (not cleared: a cleared one has an empty value). */
const REWRITTEN_CACHE_COOKIE = /^(__Secure-)?gezalink\.session_data(\.\d+)?=[^;]/;

export function build(env: Env = loadEnv(), deps: { logStream?: NodeJS.WritableStream; readinessProbes?: Probes } = {}): FastifyInstance {
  const app = Fastify({
    logger: {
      level: env.logLevel,
      // Tests pass a stream to read the structured events back; production writes to stdout.
      ...(deps.logStream ? { stream: deps.logStream } : {}),
      // Never log a credential or a session. Fastify logs request headers at
      // debug level, and `authorization`/`cookie` are exactly what a bearer token
      // and a session cookie travel in — a debug-level deploy would write live
      // sessions to disk.
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-cron-secret"]'],
    },
    // S7.1: ONE trusted hop (Traefik or the standalone Nginx). `true` trusted every hop, so `req.ip` was the left-most
    // X-Forwarded-For entry, which the client writes: every per-IP limit could be dodged with a made-up header.
    trustProxy: (_address: string, hop: number) => hop < 1, // `1` at runtime; the typings take no number
    bodyLimit: 2 * 1024 * 1024,
  });

  app.register(helmet, {
    // This service serves JSON to native apps, not HTML to browsers. A CSP would
    // apply to nothing; HSTS is Nginx's job (it terminates TLS).
    contentSecurityPolicy: false,
  });

  app.register(cors, {
    origin: [env.portalOrigin, 'gezalink://'].filter((o): o is string => Boolean(o)),
    credentials: true,
  });

  app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    // Behind the one proxy hop, `req.ip` is the address that proxy saw (trustProxy trusts one hop).
    keyGenerator: (req) => req.ip,
  });

  // dec-22 DEP-01: every body, before any schema (see `core-sdk/input-size`). Query strings are already capped by the URL length.
  app.addHook('preValidation', async (req, reply) => {
    if (hasOversizedArray(req.body)) return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
  });

  // Liveness: answers from the process alone, so a slow dependency never makes the container look dead.
  app.get('/health', async () => ({ ok: true }));
  // Readiness (R4.3): Postgres and Redis, 503 when either fails. See `readiness.ts`.
  registerReadyRoute(app, deps.readinessProbes ?? defaultProbes());

  // v2 S0.6: which v1 routes, from which app versions, still get called (the compatibility-window data).
  registerEndpointUsage(app, { sampleRate: env.endpointSampleRate });

  /**
   * Identity, resolved once per `/v1/*` request.
   *
   * `onRequest` and not `preHandler`: it must run before the route's own logic and
   * before any body parsing, so a 401 costs nothing. It never rejects — that is
   * the route's decision, from its registry entry's `auth` field — because the
   * same hook serves the five public routes.
   *
   * `/v1/auth/*` is skipped: Better Auth resolves its own session, and calling
   * `getSession()` on a sign-in request is a wasted database round trip on the
   * hottest unauthenticated path there is.
   */
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/v1/') || req.url.startsWith('/v1/auth/')) {
      req.identity = null;
      return;
    }
    req.identity = await resolveIdentity(req);
  });

  /**
   * Better Auth owns `/v1/auth/*`.
   *
   * `all` rather than `['GET','POST']`: the instance also answers `OPTIONS`
   * preflight and, for some plugin endpoints, `DELETE`. Restricting the methods
   * here would turn a working endpoint into a 404 that looks like a
   * misconfiguration of Better Auth rather than of this route.
   */
  const betterAuthRoute = async (req: FastifyRequest, reply: FastifyReply) => {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    // S7.1 / dec-8 M1: per-phone / per-email / per-IP windows on Redis before every POST (`@Gezalink/api/auth-limits`, one table shared with the portal)
    if (req.method === 'POST' && !(await authRequestAllowed(url.pathname.replace(AUTH_PREFIX, ''), req.body, req.ip))) {
      return reply.code(429).send({ data: null, error: 'rate_limited', message: 'rate_limited' });
    }
    // Deviation 3: rewrite onto the instance's own basePath.
    url.pathname = url.pathname.replace(AUTH_PREFIX, AUTH_BASE_PATH);

    const request = new Request(url, {
      method: req.method,
      headers: toWebHeaders(req),
      body:
        req.method === 'GET' || req.method === 'HEAD'
          ? undefined
          : typeof req.body === 'string'
            ? req.body
            : JSON.stringify(req.body ?? {}),
    });

    const response = await auth.handler(request);

    reply.code(response.status);
    // `set-cookie` is the one header that legitimately repeats, and `Headers.set`
    // would keep only the last. Better Auth emits several (session + cookie
    // cache), so dropping any of them signs the user out on the next request.
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') reply.header(key, value);
      else reply.header(key, value);
    });
    const setCookies = (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.();
    if (setCookies && setCookies.length > 0) {
      reply.removeHeader('set-cookie');
      // The Expo client asks for the session again whenever a session cookie changes, and sessions are read live, so each
      // `get-session` would rewrite the cache cookie and loop. The app never reads that cache (the portal's proxy does).
      const fromApp = url.pathname.endsWith('/get-session') && req.headers['expo-origin'] !== undefined;
      for (const cookie of setCookies) if (!(fromApp && REWRITTEN_CACHE_COOKIE.test(cookie))) reply.header('set-cookie', cookie);
    }

    return reply.send(response.body ? await response.text() : null);
  };
  app.all('/v1/auth/*', betterAuthRoute);
  // Better Auth builds the provider `redirect_uri` (Google's callback) and the links in its emails from its own basePath, not from
  // the `/v1/auth` prefix the app calls, so the provider's redirect back lands on `/api/auth/*` of this origin. Without this route it
  // was a 404 and "Continue with Google" never finished in the app.
  app.all('/api/auth/*', betterAuthRoute);

  app.register(
    async (v1) => {
      await registerRpcRoutes(v1);
      await registerContractRoutes(v1);
      await registerDirectReads(v1);
      await registerMediaRoutes(v1);
      await registerSetInitialPasswordRoute(v1);
      await registerEventsRoute(v1);
      await registerConfigRoutes(v1);
    },
    { prefix: '/v1' },
  );

  app.register(registerInternalRoutes, { prefix: '/internal' });

  // The realtime bus owns one long-lived direct-connection `pg.Client`
  // (§8: LISTEN cannot survive the transaction-mode pooler). Draining it on
  // close keeps `app.close()` — and therefore the SIGTERM handler in
  // `index.ts` — a complete shutdown rather than one that leaves a socket open.
  app.addHook('onClose', async () => {
    await realtimeBus.stop();
  });

  return app;
}

/** The real probes: `SELECT 1` through the pool, and `PING` on the shared Redis client. */
function defaultProbes(): Probes {
  return {
    database: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
    redis: async () => {
      if (!process.env.REDIS_URL) return 'skipped';
      const redis = (await getRedis()) as { ping?: () => Promise<unknown> } | null;
      if (!redis?.ping) throw new Error('redis client unavailable');
      await redis.ping();
    },
  };
}
