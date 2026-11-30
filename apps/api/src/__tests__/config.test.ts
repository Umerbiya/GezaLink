/**
 * `GET /v1/config` (v2 S0.2): the shape a mobile build reads at boot and on foreground, and that flags are
 * evaluated for the caller. The database is replaced by a fake transaction that answers the two SQL
 * functions the route touches; the flag service, the audience rules and the route are the real ones.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const FLAGS = [
  { key: 'v2_admin_console', enabled: true, audience: { roles: ['super_admin'] } },
  { key: 'v2_billing', enabled: false, audience: {} },
  { key: 'v2_listing_wizard', enabled: true, audience: {} },
  { key: 'v2_moderation', enabled: true, audience: { profile_ids: ['22222222-2222-4222-8222-222222222222'] } },
];

const state = vi.hoisted(() => ({ reads: 0, role: null as string | null, user: null as string | null }));

vi.mock('@Gezalink/api/rpc-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@Gezalink/api/rpc-core')>();
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('list_feature_flags')) {
        state.reads++;
        return [{ data: FLAGS }];
      }
      if (sql.includes('current_profile_role')) return [{ role: state.role }];
      throw new Error(`unexpected SQL: ${sql}`);
    },
  };
  return { ...actual, withUser: async (_identity: unknown, fn: (tx: unknown) => unknown) => fn(tx) };
});

// The identity hook is real; only the session lookup is replaced, driven by the `x-test-user` header.
vi.mock('../context.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context.ts')>();
  return {
    ...actual,
    resolveIdentity: async (req: { headers: Record<string, string | string[] | undefined> }) => {
      const id = req.headers['x-test-user'];
      return typeof id === 'string' ? { id, email: null, phone: null } : null;
    },
  };
});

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

beforeEach(async () => {
  const { resetFlagCache } = await import('@Gezalink/api/modules/admin');
  resetFlagCache();
  state.reads = 0;
  state.role = null;
  delete process.env.MOBILE_MIN_VERSION_MARKETPLACE;
});

describe('GET /v1/config', () => {
  it('a guest gets the documented shape, snapshot-pinned', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/config' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toMatchInlineSnapshot(`
      {
        "data": {
          "billing_enforce": false,
          "flags": {
            "v2_admin_console": false,
            "v2_billing": false,
            "v2_listing_wizard": true,
            "v2_moderation": false,
          },
          "min_supported_version": "1.0.0",
        },
        "error": null,
      }
    `);
  });

  it('carries min_supported_version from the same env var as /config/min-version', async () => {
    process.env.MOBILE_MIN_VERSION_MARKETPLACE = '2.3.1';
    const config = await app.inject({ method: 'GET', url: '/v1/config' });
    const legacy = await app.inject({ method: 'GET', url: '/v1/config/min-version?app=marketplace' });

    expect(config.json().data.min_supported_version).toBe('2.3.1');
    expect(legacy.json().data.min_version).toBe('2.3.1');
  });

  it('evaluates flags for the caller: by role, and by profile id', async () => {
    state.role = 'super_admin';
    const admin = await app.inject({ method: 'GET', url: '/v1/config', headers: { 'x-test-user': '11111111-1111-4111-8111-111111111111' } });
    expect(admin.json().data.flags).toMatchObject({ v2_admin_console: true, v2_moderation: false });

    state.role = 'tenant';
    const beta = await app.inject({ method: 'GET', url: '/v1/config', headers: { 'x-test-user': '22222222-2222-4222-8222-222222222222' } });
    expect(beta.json().data.flags).toMatchObject({ v2_admin_console: false, v2_moderation: true });
  });

  it('never leaks an audience: only booleans cross the wire', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/config' });
    const text = res.body;
    expect(text).not.toContain('profile_ids');
    expect(text).not.toContain('22222222-2222-4222-8222-222222222222');
    for (const value of Object.values(res.json().data.flags)) expect(typeof value).toBe('boolean');
  });

  it('reads the flag table once across calls (30 s cache)', async () => {
    await app.inject({ method: 'GET', url: '/v1/config' });
    await app.inject({ method: 'GET', url: '/v1/config' });
    await app.inject({ method: 'GET', url: '/v1/config', headers: { 'x-test-user': '11111111-1111-4111-8111-111111111111' } });
    expect(state.reads).toBe(1);
  });

  it('rejects an unknown app and stray query keys with the stable invalid_input code', async () => {
    const badApp = await app.inject({ method: 'GET', url: '/v1/config?app=nope' });
    expect(badApp.statusCode).toBe(422);
    expect(badApp.json().error).toBe('invalid_input');

    const stray = await app.inject({ method: 'GET', url: '/v1/config?x=1' });
    expect(stray.statusCode).toBe(422);
  });

  it('is GET only', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/config', payload: {} });
    expect(res.statusCode).toBe(404);
  });
});
