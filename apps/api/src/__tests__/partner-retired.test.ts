/**
 * Partner-app sunset (v2 plan S1.2): the partner-only RPCs answer `410 gone_upgrade_required`.
 *
 * No database: a retired route is answered before auth, validation and `callRpcAs`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { statusForCode } from '../errors.ts';
import { HTTP_MAP } from '../rpc/http-map.ts';
import { GONE_CODE, PARTNER_RETIRED_RPCS } from '../rpc/retired.ts';

const repoRoot = resolve(import.meta.dirname, '../../../..');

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

const UUID = '00000000-0000-0000-0000-000000000009';

/** A request that reaches the route: path params filled in, nothing else. */
function requestFor(name: string) {
  const spec = HTTP_MAP[name];
  const url = `/v1${spec.path.replace(/:[A-Za-z]+/g, UUID)}`;
  return { method: spec.method, url, payload: spec.method === 'GET' || spec.method === 'DELETE' ? undefined : {} } as const;
}

describe('partner sunset / retired RPC list', () => {
  it('names only RPCs the registry maps', () => {
    for (const name of PARTNER_RETIRED_RPCS) expect(HTTP_MAP[name], name).toBeDefined();
  });

  it('retires nothing marketplace-app calls', () => {
    // `get_broker_status` matches the inventory's `get_broker_*` but marketplace-app's auth
    // bootstrap still calls it; retiring it would break sign-in in the app v2 keeps.
    expect(PARTNER_RETIRED_RPCS.has('get_broker_status')).toBe(false);
    for (const name of PARTNER_RETIRED_RPCS) expect(HTTP_MAP[name].app, name).toBe('partner');

    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((e) => {
        const full = join(dir, e);
        return statSync(full).isDirectory() ? walk(full) : /\.tsx?$/.test(e) ? [full] : [];
      });
    const marketplaceSource = walk(join(repoRoot, 'marketplace-app/src'))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    for (const name of PARTNER_RETIRED_RPCS) {
      // A call site (`apiClient.call('name'`), not a doc comment that mentions the name.
      expect(new RegExp(`\\(\\s*['"]${name}['"]`).test(marketplaceSource), name).toBe(false);
    }
  });

  it('keeps the notification-prefs RPCs (inventory §5 "keep")', () => {
    expect(PARTNER_RETIRED_RPCS.has('get_notification_prefs')).toBe(false);
    expect(PARTNER_RETIRED_RPCS.has('update_notification_prefs')).toBe(false);
  });
});

describe('partner sunset / 410 gone_upgrade_required', () => {
  it('maps the code to 410', () => {
    expect(statusForCode(GONE_CODE)).toBe(410);
  });

  it.each([...PARTNER_RETIRED_RPCS])('%s answers 410 with the bare code in both fields', async (name) => {
    const res = await app.inject(requestFor(name));
    expect(res.statusCode).toBe(410);
    expect(res.json()).toEqual({ data: null, error: 'gone_upgrade_required', message: 'gone_upgrade_required' });
  });

  it('answers 410 whether or not the caller is signed in (not 401)', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/broker/deals' });
    expect(res.statusCode).toBe(410);
  });
});

describe('partner sunset / everything else is untouched', () => {
  it('a marketplace route still 401s with no session', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/owner/listings' });
    expect(res.statusCode).toBe(401);
  });

  it('the kept notification-prefs route is still served, not gone', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/profile/notification-prefs' });
    expect(res.statusCode).toBe(401);
  });
});
