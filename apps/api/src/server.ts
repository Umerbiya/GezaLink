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

import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { auth } from '@Gezalink/api/auth-server';

import { resolveIdentity, toWebHeaders } from './context.ts';
import { loadEnv, type Env } from './env.ts';
import { realtimeBus } from './realtime/bus.ts';
import { registerInternalRoutes } from './routes/internal/index.ts';
import { registerAuthMigrateRoute } from './routes/v1/auth-migrate.ts';
import { registerSetInitialPasswordRoute } from './routes/v1/auth-set-password.ts';
import { registerConfigRoutes } from './routes/v1/config.ts';
import { registerDirectReads } from './routes/v1/direct-reads.ts';
import { registerDocumentRoutes } from './routes/v1/documents.ts';
import { registerEventsRoute } from './routes/v1/events.ts';
import { registerMediaRoutes } from './routes/v1/media.ts';
import { registerOfferRoutes } from './routes/v1/offers.ts';
import { registerRpcRoutes } from './routes/v1/rpc-routes.ts';
import { registerShowingRoutes } from './routes/v1/showings.ts';

/** Better Auth's configured basePath. Rewritten onto from `/v1/auth`. */
const AUTH_BASE_PATH = '/api/auth';

export function build(env: Env = loadEnv()): FastifyInstance {
  const app = Fastify({
    logger: {
      level: env.logLevel,
      // Never log a credential or a session. Fastify logs request headers at
      // debug level, and `authorization`/`cookie` are exactly what a bearer token
      // and a session cookie travel in — a debug-level deploy would write live
      // sessions to disk.
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-cron-secret"]'],
    },
    trustProxy: true, // behind Nginx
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
    // Behind Nginx, `req.ip` is the real client because trustProxy is on.
    keyGenerator: (req) => req.ip,
  });

  app.get('/health', async () => ({ ok: true }));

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
  // More specific than the `/v1/auth/*` wildcard below — Fastify's router
  // always prefers a static route over a wildcard, so this is never proxied to
  // Better Auth. See auth-migrate.ts's header for why it lives outside both
  // Better Auth's handler and the `/v1` prefixed group.
  registerAuthMigrateRoute(app);

  app.all('/v1/auth/*', async (req, reply) => {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    // Deviation 3: rewrite onto the instance's own basePath.
    url.pathname = url.pathname.replace(/^\/v1\/auth/, AUTH_BASE_PATH);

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
      for (const cookie of setCookies) reply.header('set-cookie', cookie);
    }

    return reply.send(response.body ? await response.text() : null);
  });

  app.register(
    async (v1) => {
      await registerRpcRoutes(v1);
      await registerDirectReads(v1);
      await registerMediaRoutes(v1);
      await registerDocumentRoutes(v1);
      await registerSetInitialPasswordRoute(v1);
      await registerShowingRoutes(v1);
      await registerOfferRoutes(v1);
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
