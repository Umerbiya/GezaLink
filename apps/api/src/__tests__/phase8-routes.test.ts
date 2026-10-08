/**
 * Route surface for the Phase 8 gaps (`documents.ts`, `config.ts`,
 * `auth-migrate.ts`, `auth-set-password.ts`) plus `offers.ts`'s `notify-offer`
 * replacement — the same "exists, requires a session where it should, rejects
 * the wrong method" shape `route-surface.test.ts` and `showings-notify.test.ts`
 * assert for the earlier phases' routes.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;

beforeAll(async () => {
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  const { build } = await import('../server.ts');
  app = build();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

const OFFER_ID = '00000000-0000-0000-0000-000000000002';
const FAKE_USER_ID = '00000000-0000-0000-0000-000000000003';

describe('route surface / documents presign', () => {
  it('401s with no session', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/documents/presign',
      payload: { purpose: 'broker_application' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthenticated');
  });

  it('the route exists — GET is a 404, not the POST handler', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/documents/presign' });
    expect(res.statusCode).toBe(404);
  });
});

describe('route surface / offers notify', () => {
  it('401s with no session', async () => {
    const res = await app.inject({ method: 'POST', url: `/v1/offers/${OFFER_ID}/notify` });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthenticated');
  });

  it('the route exists — GET is a 404, not the POST handler', async () => {
    const res = await app.inject({ method: 'GET', url: `/v1/offers/${OFFER_ID}/notify` });
    expect(res.statusCode).toBe(404);
  });
});

describe('route surface / account set-initial-password', () => {
  it('401s with no session', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/account/set-initial-password',
      payload: { password: 'a-long-enough-password' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthenticated');
  });

  it('the route exists — GET is a 404, not the POST handler', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/account/set-initial-password' });
    expect(res.statusCode).toBe(404);
  });
});

describe('route surface / config min-version', () => {
  it('is guest-callable and returns a version string for each app', async () => {
    const marketplace = await app.inject({ method: 'GET', url: '/v1/config/min-version?app=marketplace' });
    expect(marketplace.statusCode).toBe(200);
    expect(typeof marketplace.json().data.min_version).toBe('string');

    const partner = await app.inject({ method: 'GET', url: '/v1/config/min-version?app=partner' });
    expect(partner.statusCode).toBe(200);
    expect(typeof partner.json().data.min_version).toBe('string');
  });

  it('defaults to 1.0.0 (blocks nobody) and follows the per-app env var, not the other app', async () => {
    const get = async (which: string) =>
      (await app.inject({ method: 'GET', url: `/v1/config/min-version?app=${which}` })).json().data.min_version;
    const saved = { m: process.env.MOBILE_MIN_VERSION_MARKETPLACE, p: process.env.MOBILE_MIN_VERSION_PARTNER };
    try {
      delete process.env.MOBILE_MIN_VERSION_MARKETPLACE;
      delete process.env.MOBILE_MIN_VERSION_PARTNER;
      expect(await get('marketplace')).toBe('1.0.0');
      expect(await get('partner')).toBe('1.0.0');
      process.env.MOBILE_MIN_VERSION_PARTNER = '1.1.0';
      expect(await get('partner')).toBe('1.1.0');
      expect(await get('marketplace')).toBe('1.0.0');
    } finally {
      for (const [k, v] of [['MOBILE_MIN_VERSION_MARKETPLACE', saved.m], ['MOBILE_MIN_VERSION_PARTNER', saved.p]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('rejects an unknown app', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/config/min-version?app=nope' });
    expect(res.statusCode).toBe(422);
  });
});

describe('route surface / auth migrate-session', () => {
  it('rejects a malformed token as unauthenticated, not a 500', async () => {
    process.env.SUPABASE_JWT_SECRET ??= 'test-supabase-jwt-secret';
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/migrate-session',
      payload: { supabase_access_token: 'not-a-real-jwt' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthenticated');
  });

  it('rejects a well-formed but wrongly-signed token', async () => {
    process.env.SUPABASE_JWT_SECRET ??= 'test-supabase-jwt-secret';
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ sub: FAKE_USER_ID, exp: Math.floor(Date.now() / 1000) + 3600 }),
    ).toString('base64url');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/migrate-session',
      payload: { supabase_access_token: `${header}.${payload}.wrong-signature` },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthenticated');
  });

  it('rejects an expired token even with a correct signature', async () => {
    const secret = (process.env.SUPABASE_JWT_SECRET ??= 'test-supabase-jwt-secret');
    const { createHmac } = await import('node:crypto');
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ sub: FAKE_USER_ID, exp: Math.floor(Date.now() / 1000) - 3600 }),
    ).toString('base64url');
    const signature = createHmac('sha256', secret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/migrate-session',
      payload: { supabase_access_token: `${header}.${payload}.${signature}` },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthenticated');
  });

  // No "GET is a 404" assertion here, unlike the other route-surface tests:
  // `/v1/auth/*`'s wildcard proxy (server.ts) also matches GET on this exact
  // path and forwards it to Better Auth's own handler, so a GET here does not
  // fall through to Fastify's not-found — it is answered by Better Auth
  // instead, whose response shape this route has no control over. The three
  // tests above already prove this POST route is live and wired correctly.
});
