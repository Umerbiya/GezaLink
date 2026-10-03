/**
 * Workflow rewrite, Phase 2.8 — the TypeScript half of the deal boundary
 * (`domain/deals.ts`, stage-2.md §Phase 2.8). The SQL half (`close_broker_deal_v2`)
 * is `deals.db.test.ts`; both enforce the same D10 rule, so these cases mirror it:
 * the agreement is the offer's, whoever filled it; the serial must be the BOUND code;
 * the closer need not be the agreement's `filled_by_id`.
 *
 * Runs against a stub transaction, no database.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('@Gezalink/database', () => ({
  Prisma: { sql: (s: TemplateStringsArray, ...v: unknown[]) => ({ s: s.join('?'), v }) },
}));

import { fulfillRequirementForDeal, validateAndConsumeAgreementCode } from '../domain/deals';

interface World {
  agreement?: { id: string; filled_by_id: string | null } | null;
  entered?: { id: string; status: string; allocated_to_id: string | null } | null;
  bound?: { id: string } | null;
  closerRole?: string | null;
}

function stubTx(w: World) {
  const created: unknown[] = [];
  const updated: unknown[] = [];
  const tx = {
    agreement: { findFirst: vi.fn(async () => w.agreement ?? null) },
    $queryRaw: vi.fn(async () => (w.entered ? [w.entered] : [])),
    agreementCode: {
      findUnique: vi.fn(async () => w.bound ?? null),
      update: vi.fn(async (a: unknown) => void updated.push(a)),
    },
    profile: { findUnique: vi.fn(async () => (w.closerRole === null ? null : { role: w.closerRole ?? 'local_broker' })) },
    agreementEvent: { create: vi.fn(async (a: unknown) => void created.push(a)) },
  };
  return { tx: tx as never, created, updated };
}

const AGREEMENT = { id: 'ag1', filled_by_id: 'advisor1' };

describe('validateAndConsumeAgreementCode', () => {
  it('no photographed agreement for the offer -> agreement_not_ready', async () => {
    const { tx } = stubTx({ agreement: null });
    expect(await validateAndConsumeAgreementCode(tx, 'closer', 'offer1', 'S1')).toEqual({ ok: false, reason: 'agreement_not_ready' });
  });

  it('unknown, voided and consumed serials are named before any comparison', async () => {
    const cases: [World['entered'], string][] = [
      [null, 'unknown_code'],
      [{ id: 'c', status: 'voided', allocated_to_id: null }, 'code_voided'],
      [{ id: 'c', status: 'consumed_on_deal', allocated_to_id: null }, 'code_already_consumed'],
    ];
    for (const [entered, reason] of cases) {
      const { tx } = stubTx({ agreement: AGREEMENT, entered, bound: { id: 'other' } });
      expect(await validateAndConsumeAgreementCode(tx, 'closer', 'offer1', 'S1')).toEqual({ ok: false, reason });
    }
  });

  it('a different serial from the bound one -> code_mismatch', async () => {
    const { tx, updated } = stubTx({
      agreement: AGREEMENT,
      entered: { id: 'c2', status: 'allocated_to_actor', allocated_to_id: 'advisor1' },
      bound: { id: 'c1' },
    });
    expect(await validateAndConsumeAgreementCode(tx, 'closer', 'offer1', 'S2')).toEqual({ ok: false, reason: 'code_mismatch' });
    expect(updated).toEqual([]);
  });

  it("the bound serial is consumed whoever closes: the closer need not be the agreement's filler", async () => {
    const { tx, updated, created } = stubTx({
      agreement: AGREEMENT,
      entered: { id: 'c1', status: 'bound_to_agreement', allocated_to_id: 'advisor1' },
      bound: { id: 'c1' },
      closerRole: 'city_admin',
    });
    const r = await validateAndConsumeAgreementCode(tx, 'city-admin-closer', 'offer1', ' S1 ');
    expect(r).toEqual({ ok: true, agreementId: 'ag1', codeId: 'c1', boundAtClose: false });
    expect(updated).toHaveLength(1);
    expect((updated[0] as { data: Record<string, unknown> }).data).toMatchObject({ status: 'consumed_on_deal', agreement_id: 'ag1' });
    expect((updated[0] as { data: Record<string, unknown> }).data).not.toHaveProperty('bound_at');
    expect(created.map((c) => (c as { data: { type: string } }).data.type)).toEqual(['code_consumed']);
  });

  it('compat window: an unbound agreement is bound and consumed at close, only for its own custodian', async () => {
    const wrong = stubTx({
      agreement: AGREEMENT,
      entered: { id: 'c9', status: 'allocated_to_actor', allocated_to_id: 'closer' },
      bound: null,
    });
    expect(await validateAndConsumeAgreementCode(wrong.tx, 'closer', 'offer1', 'S9')).toEqual({ ok: false, reason: 'wrong_owner' });

    const ok = stubTx({
      agreement: AGREEMENT,
      entered: { id: 'c9', status: 'allocated_to_actor', allocated_to_id: 'advisor1' },
      bound: null,
    });
    const r = await validateAndConsumeAgreementCode(ok.tx, 'closer', 'offer1', 'S9');
    expect(r).toEqual({ ok: true, agreementId: 'ag1', codeId: 'c9', boundAtClose: true });
    expect((ok.updated[0] as { data: Record<string, unknown> }).data).toMatchObject({
      status: 'consumed_on_deal', bound_by_id: 'closer',
    });
    expect(ok.created.map((c) => (c as { data: { type: string } }).data.type)).toEqual(['code_bound', 'code_consumed']);
  });

  it('a serial already bound to ANOTHER agreement cannot be bound at close', async () => {
    const { tx } = stubTx({
      agreement: AGREEMENT,
      entered: { id: 'c9', status: 'bound_to_agreement', allocated_to_id: 'advisor1' },
      bound: null,
    });
    expect(await validateAndConsumeAgreementCode(tx, 'closer', 'offer1', 'S9')).toEqual({ ok: false, reason: 'code_already_consumed' });
  });
});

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
