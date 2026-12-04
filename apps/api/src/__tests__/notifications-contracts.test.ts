/**
 * The notification contracts (S5.5): the preference centre through the real server.
 *
 * Without a database: the three endpoints turn a guest away with 401 and malformed input is a 422 before the database. With one: a person
 * reads their matrix (locked billing and security, marketing off), switches a cell, is refused the locked ones (409 `notification_locked`) and
 * pairs that do not exist (422), picks a language, and a suspended account reads but cannot write (403 `account_suspended`).
 *
 * The identity hook is replaced by one that reads `x-test-user` (as `engagement-contracts.test.ts` does).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CONTRACT_NAMES, contracts } from '@Gezalink/core-sdk/contracts';
import { prisma } from '@Gezalink/database';

vi.mock('../context.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../context.ts')>();
  return {
    ...original,
    resolveIdentity: async (req: { headers: Record<string, string | string[] | undefined> }) => {
      const id = req.headers['x-test-user'];
      return typeof id === 'string' ? { id, email: null, phone: null } : null;
    },
  };
});

const hasDatabase = Boolean(process.env.DATABASE_URL);
const NOTIFICATIONS = CONTRACT_NAMES.filter((n) => n.startsWith('notifications.'));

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

type Res = { status: number; body: { data: any; error: string | null; message?: string } };
const call = async (as: string | null, method: 'GET' | 'PUT', url: string, payload?: object): Promise<Res> => {
  const res = await app.inject({ method, url: `/v1${url}`, headers: as ? { 'x-test-user': as } : {}, payload: method === 'GET' ? undefined : payload });
  return { status: res.statusCode, body: res.json() };
};

describe('notification contracts (no database)', () => {
  it('declares the three preference-centre endpoints', () => {
    expect(NOTIFICATIONS.map((n) => `${contracts[n].method} ${contracts[n].path}`).sort()).toEqual([
      'GET /me/notification-preferences',
      'PUT /me/notification-locale',
      'PUT /me/notification-preferences',
    ]);
  });

  it('turns a guest away with 401', async () => {
    for (const n of NOTIFICATIONS) {
      const c = contracts[n];
      const res = await app.inject({ method: c.method as 'GET' | 'PUT', url: `/v1${c.path}`, payload: c.method === 'GET' ? undefined : {} });
      expect(res.statusCode, n).toBe(401);
      expect(res.json()).toMatchObject({ data: null, error: 'unauthenticated' });
    }
  });

  it('malformed input is a 422 invalid_input, before the database', async () => {
    const zero = '00000000-0000-4000-8000-000000000001';
    for (const [url, payload] of [
      ['/me/notification-preferences', {}],
      ['/me/notification-preferences', { category: 'offers', channel: 'push' }],
      ['/me/notification-preferences', { category: 'offers', channel: 'sms', enabled: false }],
      ['/me/notification-preferences', { category: 'gossip', channel: 'push', enabled: false }],
      ['/me/notification-preferences', { category: 'offers', channel: 'push', enabled: 'no' }],
      ['/me/notification-preferences', { category: 'offers', channel: 'push', enabled: false, extra: 1 }],
      ['/me/notification-locale', { locale: 'fr' }],
      ['/me/notification-locale', {}],
    ] as const) {
      const res = await call(zero, 'PUT', url, payload);
      expect(res.status, `${url} ${JSON.stringify(payload)}`).toBe(422);
      expect(res.body.error).toBe('invalid_input');
    }
  });
});

describe.skipIf(!hasDatabase)('notification contracts: a person over HTTP (database)', () => {
  const made: string[] = [];
  const mk = async (status: 'active' | 'suspended' = 'active') => {
    const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: 'HTTP Notified', role: 'user', status } });
    made.push(p.id);
    return p.id;
  };

  afterAll(async () => {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM public.notification_preferences WHERE profile_id = ANY(${made}::uuid[])`;
      await tx.$executeRaw`DELETE FROM public.profiles WHERE id = ANY(${made}::uuid[])`;
    });
  });

  it('reads the matrix, switches a cell, refuses the locked ones (409), and keeps the choice', async () => {
    const me = await mk();
    const first = await call(me, 'GET', '/me/notification-preferences');
    expect(first.status).toBe(200);
    expect(first.body.data.locale).toBe('en');
    expect(first.body.data.cells).toHaveLength(17);
    expect(first.body.data.cells.filter((c: { locked: boolean }) => c.locked)).toHaveLength(6);
    expect(first.body.data.cells.find((c: { category: string }) => c.category === 'marketing')).toEqual({ category: 'marketing', channel: 'email', enabled: false, locked: false });

    const off = await call(me, 'PUT', '/me/notification-preferences', { category: 'offers', channel: 'push', enabled: false });
    expect(off).toMatchObject({ status: 200, body: { data: { category: 'offers', channel: 'push', enabled: false, locked: false } } });
    const again = await call(me, 'GET', '/me/notification-preferences');
    expect(again.body.data.cells.find((c: { category: string }) => c.category === 'offers').enabled).toBe(false);

    const locked = await call(me, 'PUT', '/me/notification-preferences', { category: 'billing', channel: 'email', enabled: false });
    expect(locked).toMatchObject({ status: 409, body: { error: 'notification_locked' } });
    const keepOn = await call(me, 'PUT', '/me/notification-preferences', { category: 'security', channel: 'push', enabled: true });
    expect(keepOn).toMatchObject({ status: 200, body: { data: { enabled: true, locked: true } } });

    const nonsense = await call(me, 'PUT', '/me/notification-preferences', { category: 'offers', channel: 'email', enabled: true });
    expect(nonsense).toMatchObject({ status: 422, body: { error: 'invalid_notification_preference' } });
  });

  it('stores the language of the notices', async () => {
    const me = await mk();
    expect(await call(me, 'PUT', '/me/notification-locale', { locale: 'am' })).toMatchObject({ status: 200, body: { data: { locale: 'am' } } });
    expect((await call(me, 'GET', '/me/notification-preferences')).body.data.locale).toBe('am');
  });

  it('lets a suspended account read and refuses it every write', async () => {
    const sus = await mk('suspended');
    expect((await call(sus, 'GET', '/me/notification-preferences')).status).toBe(200);
    expect(await call(sus, 'PUT', '/me/notification-preferences', { category: 'offers', channel: 'push', enabled: false })).toMatchObject({ status: 403, body: { error: 'account_suspended' } });
    expect(await call(sus, 'PUT', '/me/notification-locale', { locale: 'am' })).toMatchObject({ status: 403, body: { error: 'account_suspended' } });
  });
});
