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

describe('route surface / client-triggered notify routes are gone (P1.4)', () => {
  // The push now follows the authorizing RPC server-side (rpc/after-commit.ts).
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

describe('route surface / the legacy Supabase session bridge is gone (P1.5)', () => {
  it('POST /v1/auth/migrate-session is no longer a bespoke route', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/migrate-session', payload: {} });
    // Falls through to Better Auth's handler, which has no such endpoint.
    expect(res.statusCode).toBe(404);
  });
});
