/**
 * Dec-8 M5 (BUG-007): the listing-report triage asks the matrix, not a role string.
 *
 *   - reading the reports is `conversation.read_reported` (a `read` key: admin and moderator, never finance or a user), so a SUSPENDED
 *     moderator keeps the read;
 *   - `updateListingReportStatus` is `report.resolve` (a `write` key), so the same suspended moderator is refused and finance is too.
 * The database is a stub; a refused call must not reach the write.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Role = 'user' | 'moderator' | 'finance' | 'admin';
type Status = 'active' | 'suspended' | 'deleted';
const state = vi.hoisted(() => ({ actor: null as null | { id: string; role: string; full_name: string; status: string } }));
const db = vi.hoisted(() => ({
  findMany: vi.fn(async () => [] as unknown[]),
  groupBy: vi.fn(async () => [{ status: 'pending', _count: { _all: 3 } }, { status: 'dismissed', _count: { _all: 1 } }]),
  transaction: vi.fn(async () => true),
}));

vi.mock('../profile', () => ({ getMyProfile: vi.fn(async () => ({ data: state.actor, error: null })) }));
vi.mock('@Gezalink/database', () => {
  const prisma = {
    listingReport: { findMany: db.findMany, groupBy: db.groupBy },
    profile: { findMany: vi.fn(async () => []) },
    $transaction: db.transaction,
  };
  return { prisma, default: prisma, Prisma: {}, ProfileStatus: { active: 'active' } };
});
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const ID = '00000000-0000-4000-8000-000000000001';
const as = (role: Role, status: Status = 'active') => {
  state.actor = { id: '00000000-0000-4000-8000-0000000000f1', role, full_name: 'Someone', status };
};

let reports: typeof import('../listing-reports');
beforeAll(async () => {
  reports = await import('../listing-reports');
});
beforeEach(() => {
  state.actor = null;
  db.findMany.mockClear();
  db.groupBy.mockClear();
  db.transaction.mockClear();
});

describe('getListingReports', () => {
  it.each([['admin'], ['moderator']] as const)('an active %s reads, with grouped counts', async (role) => {
    as(role);
    const res = await reports.getListingReports();
    expect(res.error).toBeNull();
    expect(res.counts).toEqual({ pending: 3, reviewed: 0, action_taken: 0, dismissed: 1, all: 4 });
    expect(res.nextCursor).toBeNull();
  });

  it('a SUSPENDED moderator keeps the read', async () => {
    as('moderator', 'suspended');
    const res = await reports.getListingReports({ status: 'pending' });
    expect(res.error).toBeNull();
    expect(db.findMany).toHaveBeenCalledTimes(1);
  });

  it('finance and a plain user are refused the read, before any query', async () => {
    for (const role of ['finance', 'user'] as const) {
      as(role);
      const res = await reports.getListingReports();
      expect(res.data, role).toBeNull();
      expect(res.error?.code, role).toBe('FORBIDDEN');
    }
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it('a deleted moderator and a signed-out caller are refused', async () => {
    as('moderator', 'deleted');
    expect((await reports.getListingReports()).error).toBeTruthy();
    state.actor = null;
    expect((await reports.getListingReports()).error).toBeTruthy();
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it('asks for one page more than it returns, so the next cursor is exact', async () => {
    as('moderator');
    const row = (n: number) => ({
      id: `00000000-0000-4000-8000-00000000010${n}`, listing_id: ID, reporter_id: null, reasons: ['other'], note: null, status: 'pending',
      review_note: null, reviewed_at: null, created_at: new Date('2026-12-01T00:00:00Z'),
      listing: { id: ID, title: 'T', sub_city: { name: 'S' } },
    });
    db.findMany.mockResolvedValueOnce([row(1), row(2), row(3)]);
    const res = await reports.getListingReports({ pageSize: 2 });
    expect(res.data).toHaveLength(2);
    expect(res.nextCursor).toBe(row(2).id);
    expect(db.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3 }));
  });

  it('rejects a malformed cursor or status', async () => {
    as('moderator');
    expect((await reports.getListingReports({ cursor: 'nope' })).error?.code).toBe('VALIDATION_ERROR');
    expect((await reports.getListingReports({ status: 'bogus' })).error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('updateListingReportStatus', () => {
  it('a SUSPENDED moderator is refused, and nothing is written', async () => {
    as('moderator', 'suspended');
    const res = await reports.updateListingReportStatus(ID, 'dismissed');
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('finance is refused, and nothing is written', async () => {
    as('finance');
    const res = await reports.updateListingReportStatus(ID, 'dismissed');
    expect(res.error?.code).toBe('FORBIDDEN');
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it.each([['admin'], ['moderator']] as const)('an active %s writes through one transaction', async (role) => {
    as(role);
    const res = await reports.updateListingReportStatus(ID, 'dismissed', 'fine');
    expect(res.error).toBeNull();
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it('an unknown report is NOT_FOUND', async () => {
    as('moderator');
    db.transaction.mockResolvedValueOnce(false);
    expect((await reports.updateListingReportStatus(ID, 'dismissed')).error?.code).toBe('NOT_FOUND');
  });
});
