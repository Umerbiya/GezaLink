/**
 * Route surface for the Phase 8 gaps (`documents.ts`, `config.ts`,
 * `auth-set-password.ts`), and the absence of the deleted legacy session bridge
 * and client-triggered notify routes — the same "exists, requires a session where it should, rejects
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

describe('route surface / documents presign is gone (S2.3)', () => {
  // Its only callers were the partner-app agreement and deal-close uploads.
  it('POST /v1/documents/presign is a 404', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/documents/presign', payload: { purpose: 'broker_application' } });
    expect(res.statusCode).toBe(404);
  });
});

describe('route surface / client-triggered notify routes are gone (P1.4)', () => {
  // (The server-side push that replaced them went with the v1 offers in S2.2.)
  it.each([`/v1/offers/${OFFER_ID}/notify`, `/v1/showings/${OFFER_ID}/notify-started`])('POST %s is a 404', async (url) => {
    const res = await app.inject({ method: 'POST', url });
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
  it('is guest-callable and returns a version string', async () => {
    const marketplace = await app.inject({ method: 'GET', url: '/v1/config/min-version?app=marketplace' });
    expect(marketplace.statusCode).toBe(200);
    expect(typeof marketplace.json().data.min_version).toBe('string');
  });

  it('defaults to 1.0.0 (blocks nobody) and follows MOBILE_MIN_VERSION_MARKETPLACE', async () => {
    const get = async () =>
      (await app.inject({ method: 'GET', url: '/v1/config/min-version?app=marketplace' })).json().data.min_version;
    const saved = process.env.MOBILE_MIN_VERSION_MARKETPLACE;
    try {
      delete process.env.MOBILE_MIN_VERSION_MARKETPLACE;
      expect(await get()).toBe('1.0.0');
      process.env.MOBILE_MIN_VERSION_MARKETPLACE = '1.1.0';
      expect(await get()).toBe('1.1.0');
    } finally {
      if (saved === undefined) delete process.env.MOBILE_MIN_VERSION_MARKETPLACE;
      else process.env.MOBILE_MIN_VERSION_MARKETPLACE = saved;
    }
  });

  it('rejects the retired partner app like any unknown app', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/config/min-version?app=partner' });
    expect(res.statusCode).toBe(422);
  });

  it('rejects an unknown app', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/config/min-version?app=nope' });
    expect(res.statusCode).toBe(422);
  });
});

describe('route surface / the legacy Supabase session bridge is gone (P1.5)', () => {
  it('POST /v1/auth/migrate-session is no longer a bespoke route', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/migrate-session', payload: {} });
    // Falls through to Better Auth's handler, which has no such endpoint.
    expect(res.statusCode).toBe(404);
  });
});

describe('route surface / Better Auth answers on both prefixes', () => {
  // Better Auth builds Google's `redirect_uri` from its own basePath (`/api/auth`), so the provider's redirect back lands there,
  // not on the `/v1/auth` prefix the app calls. A 404 here is "Continue with Google" never finishing in the app.
  it.each(['/v1/auth/callback/google', '/api/auth/callback/google'])('GET %s reaches Better Auth (no state: a redirect, not a 404)', async (path) => {
    const res = await app.inject({ method: 'GET', url: `${path}?code=x&state=y` });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain('/api/auth/error');
  });

  it('the provider redirect_uri it hands out is a path this server serves', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/sign-in/social', payload: { provider: 'google', callbackURL: '/' } });
    if (res.statusCode !== 200) return; // Google is not configured in this environment: nothing to check
    const redirectUri = new URL(new URL(res.json().url).searchParams.get('redirect_uri') ?? '');
    const callback = await app.inject({ method: 'GET', url: `${redirectUri.pathname}?code=x&state=y` });
    expect(callback.statusCode).not.toBe(404);
  });
});
