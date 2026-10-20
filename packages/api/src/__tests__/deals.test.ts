/**
 * `fulfillRequirementForDeal` (`domain/deals.ts`): the finance half of the deal
 * boundary. The close itself is SQL (`close_broker_deal_v2`), tested in
 * `deals.db.test.ts`.
 *
 * Runs against a stub transaction, no database.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('@Gezalink/database', () => ({
  Prisma: { sql: (s: TemplateStringsArray, ...v: unknown[]) => ({ s: s.join('?'), v }) },
}));

import { fulfillRequirementForDeal } from '../domain/deals';

describe('fulfillRequirementForDeal', () => {
  const db = (row: unknown) => {
    const executeRaw = vi.fn(async () => 1);
    return { db: { $queryRaw: vi.fn(async () => (row ? [row] : [])), $executeRaw: executeRaw } as never, executeRaw };
  };

  it.each([
    [{ offer_id: null, requirement_id: null, status: null }, 'no_offer'],
    [{ offer_id: 'o', requirement_id: null, status: null }, 'no_requirement'],
    [{ offer_id: 'o', requirement_id: 'r', status: 'fulfilled' }, 'already_terminal'],
    [{ offer_id: 'o', requirement_id: 'r', status: 'cancelled' }, 'already_terminal'],
    [{ offer_id: 'o', requirement_id: 'r', status: 'expired' }, 'already_terminal'],
  ])('skips %j as %s and never transitions', async (row, skipped) => {
    const { db: d, executeRaw } = db(row);
    expect(await fulfillRequirementForDeal(d, 'txn', 'actor')).toEqual({ requirementId: null, skipped });
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('a live requirement is fulfilled through _transition_requirement with the deal', async () => {
    const { db: d, executeRaw } = db({ offer_id: 'o', requirement_id: 'r1', status: 'active' });
    expect(await fulfillRequirementForDeal(d, 'txn', 'actor')).toEqual({ requirementId: 'r1', skipped: null });
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const call = (executeRaw.mock.calls[0] as unknown[])[0] as { s: string; v: unknown[] };
    expect(call.s).toContain('_transition_requirement');
    expect(call.v).toEqual(['r1', 'actor', 'txn']);
  });
});
