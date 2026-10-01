/**
 * `POST /v1/auth/migrate-session` — Phase 8's one-time escape hatch.
 *
 * Registered as a plain top-level route (not inside the `/v1` prefixed group,
 * and not proxied to Better Auth) so it sits *more specifically* than the
 * `app.all('/v1/auth/*', …)` wildcard in `server.ts` — Fastify's router always
 * prefers the more specific static route, but this is declared right next to
 * that wildcard so the ordering is visible, not incidental.
 *
 * Why this exists: an install that has not yet opened the Phase 8 build still
 * holds a live Supabase session in `AsyncStorage`. Without this, that install's
 * next launch is a silent sign-out — every call fails `unauthenticated` and the
 * user sees a login screen with no explanation. `marketplace-app` and
 * `partner-app` both call this once, on first launch after upgrade, before
 * discarding the old session.
 *
 * `TODO(2026-10-30): remove this route — 30-day grace window per the migration
 * plan §8.4. Every install will have exchanged its old session well before then;
 * keeping it live past the window keeps a legacy-JWT verification path open for
 * no remaining caller.`
 *
 * ---------------------------------------------------------------------------
 * How it works
 * ---------------------------------------------------------------------------
 * 1. Verify the Supabase access token as an HS256 JWT against the retained
 *    `SUPABASE_JWT_SECRET` — hand-rolled rather than a library: it is one
 *    HMAC comparison and one `exp` check, and pulling in a JWT library for that
 *    is more surface than the thing it replaces.
 * 2. Its `sub` is the Supabase auth user id, which Phase 2's import preserved
 *    1:1 as `ba_user.id` (`packages/auth/src/identity.ts`) — so it is looked up
 *    directly, no mapping table.
 * 3. A session is minted through Better Auth's own internal adapter
 *    (`auth.$context.internalAdapter.createSession`) — the same call every
 *    plugin that signs a user in without a password uses internally (e.g. OAuth
 *    callbacks, `signUpOnVerification`). The returned `session.token` is the
 *    same bearer token shape the `bearer()` plugin hands back from a normal
 *    sign-in, so the client stores it exactly the same way.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { auth } from '@Gezalink/api/auth-server';
import { prisma } from '@Gezalink/database';
import { z } from 'zod';

import { fromThrown, raiseError } from '../../errors.ts';

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64');
}

/** Verify a Supabase-issued HS256 JWT and return its `sub`, or `null`. */
function verifyLegacySupabaseJwt(token: string, secret: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;

  const expected = createHmac('sha256', secret).update(`${headerB64}.${payloadB64}`).digest();
  let actual: Buffer;
  try {
    actual = base64UrlDecode(signatureB64);
  } catch {
    return null;
  }
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null) return null;
  const { sub, exp } = payload as { sub?: unknown; exp?: unknown };
  if (typeof sub !== 'string' || !sub) return null;
  if (typeof exp === 'number' && exp * 1000 < Date.now()) return null;
  return sub;
}

const requestBody = z.object({ supabase_access_token: z.string().min(10) }).strict();

export function registerAuthMigrateRoute(app: FastifyInstance): void {
  app.post('/v1/auth/migrate-session', async (req: FastifyRequest, reply: FastifyReply) => {
    const secret = process.env.SUPABASE_JWT_SECRET;
    if (!secret) {
      req.log.error('[auth-migrate] SUPABASE_JWT_SECRET is unset; refusing every migration');
      const mapped = raiseError('internal_error');
      return reply.code(mapped.status).send(mapped.body);
    }

    const parsed = requestBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      const mapped = raiseError('invalid_input');
      return reply.code(mapped.status).send(mapped.body);
    }

    try {
      const userId = verifyLegacySupabaseJwt(parsed.data.supabase_access_token, secret);
      if (!userId) {
        const mapped = raiseError('unauthenticated');
        return reply.code(mapped.status).send(mapped.body);
      }

      const user = await prisma.ba_user.findUnique({ where: { id: userId }, select: { id: true } });
      if (!user) {
        const mapped = raiseError('unauthenticated');
        return reply.code(mapped.status).send(mapped.body);
      }

      const ctx = await auth.$context;
      const session = await ctx.internalAdapter.createSession(user.id, false);
      return reply.code(200).send({ data: { token: session.token }, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });
}
