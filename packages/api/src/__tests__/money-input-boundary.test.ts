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
vi.mock('../notifications', () => ({ notifyInApp: async () => {} }));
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
vi.mock('../domain/deals', () => ({ fulfillRequirementForDeal: async () => ({}) }));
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

import { requestAdjustment, approveVarianceException, submitCommissionPayment, confirmCommissionPaid } from '../finance';
import { settlePayout, rejectPayout, approvePayout } from '../payouts';
import { createCommissionRule, proposeCommissionOverride } from '../commission-rules';
import { createBoostPackage, updateBoostPackage, approveBoostRequest, rejectBoostRequest } from '../boost';
import { raiseDispute, resolveDispute } from '../disputes';

const ID = '11111111-1111-4111-8111-111111111111';

async function rejected(call: Promise<{ data: unknown; error: { code: string; message: string; fields?: Record<string, string> } | null }>, field?: string) {
  const res = await call;
  expect(res.error?.code).toBe('VALIDATION_ERROR');
  if (field) expect(res.error?.fields).toHaveProperty(field);
  expect(h.writes).toEqual([]);
  return res.error!;
}

beforeEach(() => { h.writes.length = 0; });

describe('finance (P5.4)', () => {
  it.each([
    ['non-numeric', 'abc'],
    ['zero', '0'],
    ['over-precision', '10.001'],
    ['exponent', '1e3'],
  ])('requestAdjustment rejects a %s amount', async (_n, amount) => {
    await rejected(requestAdjustment(ID, { amount, reason: 'fix' }), 'amount');
  });
  it('requestAdjustment rejects a blank reason and a malformed deal id', async () => {
    await rejected(requestAdjustment(ID, { amount: '5', reason: ' ' }), 'reason');
    await rejected(requestAdjustment('t1', { amount: '5', reason: 'fix' }), 'transactionId');
  });
  it('approveVarianceException needs a justification', async () => {
    await rejected(approveVarianceException(ID, '  '), 'reason');
  });
  it('submitCommissionPayment rejects a bad channel, blank reference, future and invalid date', async () => {
    const ok = { payment_channel: 'bank_transfer' as const, payment_reference: 'R1', payment_date: '2026-01-01' };
    await rejected(submitCommissionPayment(ID, { ...ok, payment_channel: 'crypto' as never }), 'payment_channel');
    await rejected(submitCommissionPayment(ID, { ...ok, payment_reference: ' ' }), 'payment_reference');
    await rejected(submitCommissionPayment(ID, { ...ok, payment_date: '2999-01-01' }), 'payment_date');
    await rejected(submitCommissionPayment(ID, { ...ok, payment_date: 'soon' }), 'payment_date');
  });
  it('confirmCommissionPaid rejects a malformed id', async () => {
    await rejected(confirmCommissionPaid('nope'), 'payoutId');
  });
});

describe('payouts (P5.4)', () => {
  it('settlePayout needs a bank reference and a uuid', async () => {
    await rejected(settlePayout(ID, ' '), 'bankReferenceId');
    await rejected(settlePayout('p1', 'REF'), 'payoutId');
  });
  it('rejectPayout needs a reason', async () => {
    await rejected(rejectPayout(ID, ''), 'reason');
  });
  it('approvePayout needs at least one valid id', async () => {
    await rejected(approvePayout([]), 'payoutIds');
    await rejected(approvePayout(['p1']), 'payoutIds.0');
  });
});

describe('commission rules (P5.4)', () => {
  const rule = {
    contractType: 'rental' as const, listingSource: 'standard_broker_sourced' as const,
    totalCommissionPct: '0.05', companyPct: '0.4', cityPct: '0.2', subcityPct: '0.1', brokerPct: '0.3',
  };
  it('createCommissionRule rejects a split off by 0.01, a zero total, and non-numeric shares', async () => {
    await rejected(createCommissionRule({ ...rule, brokerPct: '0.31' }), 'companyPct');
    await rejected(createCommissionRule({ ...rule, totalCommissionPct: '0' }), 'totalCommissionPct');
    await rejected(createCommissionRule({ ...rule, cityPct: 'lots' }), 'cityPct');
  });
  it('proposeCommissionOverride rejects the same', async () => {
    await rejected(proposeCommissionOverride({ ...rule, totalCommissionPct: '1.5' }), 'totalCommissionPct');
  });
});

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

describe('disputes (P5.4)', () => {
  it('raiseDispute rejects an unknown subject, a malformed id and a short reason', async () => {
    await rejected(raiseDispute({ subjectType: 'showing' as never, subjectId: ID, reason: 'long enough' }), 'subjectType');
    await rejected(raiseDispute({ subjectType: 'deal', subjectId: 'd1', reason: 'long enough' }), 'subjectId');
    await rejected(raiseDispute({ subjectType: 'deal', subjectId: ID, reason: 'no' }), 'reason');
  });
  it('resolveDispute rejects a negative or over-precision split and an unknown resolution', async () => {
    await rejected(resolveDispute(ID, 'split', 'note', { tenant: -5, platform: 5 }), 'splits.tenant');
    await rejected(resolveDispute(ID, 'split', 'note', { tenant: 1.005, platform: 1 }), 'splits.tenant');
    await rejected(resolveDispute(ID, 'burn', 'note'), 'resolution');
    await rejected(resolveDispute(ID, 'no_action', '  '), 'note');
  });
});
