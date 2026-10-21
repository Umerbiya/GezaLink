import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  dispute: null as Record<string, unknown> | null,
  actor: { id: 'admin-1', role: 'city_admin', assignmentStatus: 'active' } as Record<string, unknown>,
  cityAdminCity: 'city-1',
  ledger: vi.fn(async (..._a: unknown[]) => ({})),
  disputeUpdate: vi.fn(async (..._a: unknown[]) => ({})),
  payoutUpdate: vi.fn(async (..._a: unknown[]) => ({})),
  transitionPayout: vi.fn(async (..._a: unknown[]) => true),
}));

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('../profile', () => ({ getMyProfile: async () => ({ data: h.actor }) }));
vi.mock('../write-guard', () => ({ blockedWriteError: async () => null }));
vi.mock('../rpc-core', () => ({ callRpcAs: vi.fn() }));
vi.mock('../status-transition', () => ({ transitionPayout: h.transitionPayout }));
vi.mock('../domain/authorize', () => ({
  authorizeFor: async () => ({ data: h.actor, error: null }),
  authorizeCould: async () => ({ data: h.actor, error: null }),
}));
vi.mock('@Gezalink/database', () => {
  const tx = {
    dispute: { findUnique: async () => h.dispute, update: h.disputeUpdate },
    cityAdminProfile: { findUnique: async () => ({ id: 'admin-1', assigned_city_id: h.cityAdminCity }) },
    subCityAdminProfile: { findUnique: async () => null },
    payoutRequest: {
      findUniqueOrThrow: async () => ({ id: 'p1', payee_id: 'broker-1', transaction_id: 't1', status: 'pending' }),
      update: h.payoutUpdate,
    },
    transactionLedgerEntry: { create: h.ledger },
    auditLog: { create: async () => ({}) },
  };
  return { prisma: { $transaction: async (cb: (t: typeof tx) => unknown) => cb(tx) }, Prisma: {} };
});

import { resolveDispute } from '../disputes';

const DISPUTE_ID = '11111111-1111-4111-8111-111111111111';

const payoutDispute = (over: Record<string, unknown> = {}) => ({
  id: DISPUTE_ID, subject_type: 'payout', subject_id: 'p1', city_id: 'city-1', status: 'pending',
  frozen_amount: '250.00', showing_request: null, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.actor = { id: 'admin-1', role: 'city_admin', assignmentStatus: 'active' };
  h.cityAdminCity = 'city-1';
  h.dispute = payoutDispute();
});

describe('resolveDispute by subject (P4.7)', () => {
  it('payout_released lifts the hold with a dispute_release to the payee and leaves the payout alone', async () => {
    const res = await resolveDispute(DISPUTE_ID, 'payout_released', 'Checked, the amount is right');
    expect(res.error).toBeNull();
    expect(h.ledger).toHaveBeenCalledWith({
      data: expect.objectContaining({ recipient_id: 'broker-1', entry_type: 'dispute_release', transaction_id: 't1' }),
    });
    expect(h.transitionPayout).not.toHaveBeenCalled();
  });

  it('payout_rejected lifts the hold and rejects the payout', async () => {
    const res = await resolveDispute(DISPUTE_ID, 'payout_rejected', 'Broker is flagged');
    expect(res.error).toBeNull();
    expect(h.ledger).toHaveBeenCalledTimes(1);
    expect(h.transitionPayout).toHaveBeenCalledWith(expect.anything(), 'p1', 'rejected');
    expect(h.payoutUpdate).toHaveBeenCalled();
  });

  it('a deal dispute closes with no_action and moves no money', async () => {
    h.dispute = { id: DISPUTE_ID, subject_type: 'deal', subject_id: 't1', city_id: 'city-1', status: 'pending', frozen_amount: null, showing_request: null };
    const res = await resolveDispute(DISPUTE_ID, 'no_action', 'Looked into it');
    expect(res.error).toBeNull();
    expect(h.ledger).not.toHaveBeenCalled();
  });

  it('refuses a resolution that does not fit the subject, before anything is written', async () => {
    const res = await resolveDispute(DISPUTE_ID, 'refunded_to_tenant', 'wrong kind');
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(h.disputeUpdate).not.toHaveBeenCalled();
    expect(h.ledger).not.toHaveBeenCalled();
    h.dispute = { id: DISPUTE_ID, subject_type: 'deal', subject_id: 't1', city_id: 'city-1', status: 'pending', frozen_amount: null, showing_request: null };
    expect((await resolveDispute(DISPUTE_ID, 'split', 'x')).error?.code).toBe('VALIDATION_ERROR');
  });

  it('a City Admin cannot resolve another city’s dispute', async () => {
    h.cityAdminCity = 'city-2';
    const res = await resolveDispute(DISPUTE_ID, 'payout_released', 'nope');
    expect(res.error?.code).toBe('FORBIDDEN');
    expect(h.disputeUpdate).not.toHaveBeenCalled();
  });

  it('a SubCity Admin cannot resolve a deal or payout dispute', async () => {
    h.actor = { id: 'sub-1', role: 'subcity_admin', assignmentStatus: 'active' };
    const res = await resolveDispute(DISPUTE_ID, 'payout_released', 'nope');
    expect(res.error?.code).toBe('FORBIDDEN');
  });

  it('an already resolved dispute is a conflict', async () => {
    h.dispute = payoutDispute({ status: 'payout_released' });
    const res = await resolveDispute(DISPUTE_ID, 'payout_released', 'again');
    expect(res.error?.code).toBe('CONFLICT');
  });
});
