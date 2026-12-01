/**
 * Oct-19 plan P5.4: money-moving actions reject bad input at the boundary, with a field-level
 * VALIDATION_ERROR, before any SQL runs. The signed-in user is a Super Admin who passes every
 * authorization and scope check, so a failure here can only come from the input schema. The
 * database is a recorder: a write, a transaction or an RPC is a failed test.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  writes: [] as string[],
  actor: { id: 'admin-1', role: 'super_admin', assignmentStatus: 'active', assignment_status: 'active' },
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('../profile', () => ({ getMyProfile: async () => ({ data: h.actor }) }));
vi.mock('../write-guard', () => ({ blockedWriteError: async () => null }));
vi.mock('../session-security', () => ({ requireRecentReauth: async () => ({ error: null }) }));
vi.mock('../notify-core', () => ({ notifyInApp: async () => {} }));
vi.mock('../rpc-core', () => ({
  callRpcAs: async () => { h.writes.push('rpc'); return { data: {}, error: null }; },
}));
vi.mock('../domain/authorize', () => ({
  authorizeRole: async () => ({ data: h.actor, error: null }),
  authorizeFor: async () => ({ data: h.actor, error: null }),
  authorizeCould: async () => ({ data: h.actor, error: null }),
}));
vi.mock('../system-config-core', () => ({ getCurrentSystemConfig: async () => ({}) }));
vi.mock('../system-settings', () => ({ getSystemSettings: async () => ({}) }));
vi.mock('../observability', () => ({ reportError: () => {} }));
vi.mock('../storage', () => ({ resolveStorageHref: async () => null }));
vi.mock('../status-transition', () => ({
  mustTransition: async () => {},
  rejectOpenPayouts: async () => 0,
  transitionAgreement: async () => true,
  transitionDeal: async () => true,
  transitionPayout: async () => true,
}));

const WRITE_OPS = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);
vi.mock('@Gezalink/database', () => {
  const model = (name: string) =>
    new Proxy({}, {
      get: (_t, op: string) => async () => {
        if (WRITE_OPS.has(op)) h.writes.push(`${name}.${op}`);
        // Scope lookups succeed so a failure cannot be blamed on a missing profile.
        return { id: 'x', assigned_city_id: 'city-1' };
      },
    });
  const prisma: Record<string, unknown> = new Proxy({}, {
    get: (_t, key: string) => {
      if (key === '$transaction') return async () => { h.writes.push('$transaction'); };
      if (key.startsWith('$')) return async () => { h.writes.push(key); };
      return model(key);
    },
  });
  return { prisma, Prisma: {}, PrismaClient: class {} };
});

import { createBoostPackage, updateBoostPackage, approveBoostRequest, rejectBoostRequest } from '../boost';

const ID = '11111111-1111-4111-8111-111111111111';

async function rejected(call: Promise<{ data: unknown; error: { code: string; message: string; fields?: Record<string, string> } | null }>, field?: string) {
  const res = await call;
  expect(res.error?.code).toBe('VALIDATION_ERROR');
  if (field) expect(res.error?.fields).toHaveProperty(field);
  expect(h.writes).toEqual([]);
  return res.error!;
}

beforeEach(() => { h.writes.length = 0; });

describe('boost (P5.4)', () => {
  it('create and update reject a bad price or duration', async () => {
    await rejected(createBoostPackage({ label: 'x', duration_days: 7, price_etb: '-1' }), 'price_etb');
    await rejected(createBoostPackage({ label: 'x', duration_days: 0, price_etb: '10' }), 'duration_days');
    await rejected(updateBoostPackage(ID, { label: 'x', duration_days: 7, price_etb: '1.999' }), 'price_etb');
  });
  it('approve and reject need a uuid', async () => {
    await rejected(approveBoostRequest('b1'), 'id');
    await rejected(rejectBoostRequest('b1', 'no'), 'id');
  });
});
