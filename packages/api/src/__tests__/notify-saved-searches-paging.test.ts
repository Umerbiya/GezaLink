import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isAlertDue } from '@Gezalink/core-sdk/saved-searches';

// R4.2 (AUD-013): the paging, the bounded concurrency and the run budget of the hourly saved-search alerts. The database is a fake that serves the
// rows in `last_notified_at` order a page at a time; whether the SQL filter selects exactly the due rows is `notify-saved-searches.db.test.ts`.
const h = vi.hoisted(() => ({
  table: [] as Array<Record<string, unknown>>,
  findMany: vi.fn(),
  count: vi.fn(),
  update: vi.fn(),
  send: vi.fn(),
}));

vi.mock('@Gezalink/database', () => ({
  prisma: { savedSearch: { findMany: h.findMany, update: h.update }, listing: { count: h.count } },
  Prisma: { DbNull: 'DbNull' },
}));
vi.mock('../notify-core', () => ({ sendNotification: h.send }));
// The legacy matcher (`v2_smart_search` off); the smart one is proved in `modules/discovery/__tests__/search.db.test.ts`.
vi.mock('../public/search', () => ({ buildWhere: () => ({}), smartSearchOn: async () => false }));

import { dueWhere, processSavedSearchesCron, SAVED_SEARCH_BUDGET_MS, SAVED_SEARCH_CONCURRENCY, SAVED_SEARCH_GAP_MS, SAVED_SEARCH_PAGE_SIZE } from '../cron/notify-saved-searches';

const row = (n: number) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  profile_id: `profile-${n}`,
  name: `search ${n}`,
  filters: {},
  last_notified_at: null,
  created_at: new Date(Date.now() - 48 * 3_600_000),
});

/** The fake serves `table` in order, `take` at a time, after the row whose id the keyset names. */
function serveTable() {
  h.findMany.mockImplementation(async (args: { where: unknown; take: number }) => {
    const text = JSON.stringify(args.where);
    let from = 0;
    for (let i = h.table.length - 1; i >= 0; i--) {
      if (text.includes(String(h.table[i].id))) {
        from = i + 1;
        break;
      }
    }
    return h.table.slice(from, from + args.take);
  });
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  h.table = [];
  h.findMany.mockReset();
  h.count.mockReset().mockResolvedValue(2);
  h.update.mockReset().mockResolvedValue({});
  h.send.mockReset().mockResolvedValue(undefined);
  serveTable();
});

describe('processSavedSearchesCron paging (R4.2)', () => {
  it('reads 1,200 searches in three pages of 500, 500 and 200, each from the last row of the page before', async () => {
    h.table = Array.from({ length: 1200 }, (_, i) => row(i + 1));
    const result = await processSavedSearchesCron({ pageSize: 500 });

    expect(h.findMany).toHaveBeenCalledTimes(3);
    expect(h.findMany.mock.calls.map((c) => (c[0] as { take: number }).take)).toEqual([500, 500, 500]);
    expect(JSON.stringify(h.findMany.mock.calls[1][0].where)).toContain(String(h.table[499].id));
    expect(JSON.stringify(h.findMany.mock.calls[2][0].where)).toContain(String(h.table[999].id));
    expect(h.findMany.mock.calls[0][0].orderBy).toEqual([{ last_notified_at: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }]);
    expect(result).toEqual({ scanned: 1200, due: 1200, alerted: 1200, budget_exhausted: false });
  });

  it('stops after a page shorter than the page size, and after an empty table, without a second query', async () => {
    h.table = Array.from({ length: 499 }, (_, i) => row(i + 1));
    expect(await processSavedSearchesCron({ pageSize: 500 })).toMatchObject({ scanned: 499, budget_exhausted: false });
    expect(h.findMany).toHaveBeenCalledTimes(1);

    h.findMany.mockClear();
    h.table = [];
    expect(await processSavedSearchesCron({ pageSize: 500 })).toEqual({ scanned: 0, due: 0, alerted: 0, budget_exhausted: false });
    expect(h.findMany).toHaveBeenCalledTimes(1);
  });

  it('asks the next page by the values of the last row, not by following it (an alert moves last_notified_at)', async () => {
    const stamped = new Date('2026-12-01T10:00:00.000Z');
    h.table = [
      { ...row(1), last_notified_at: stamped },
      { ...row(2), last_notified_at: stamped },
    ];
    h.findMany.mockReset().mockResolvedValueOnce(h.table).mockResolvedValueOnce([]);
    await processSavedSearchesCron({ pageSize: 2 });
    const second = h.findMany.mock.calls[1][0].where.AND[1];
    expect(second).toEqual({ OR: [{ last_notified_at: { gt: stamped } }, { last_notified_at: stamped, id: { gt: h.table[1].id } }] });
    // there is no `cursor`: Prisma would re-read the row, whose last_notified_at the alert just moved to the end of the list
    expect(h.findMany.mock.calls[1][0]).not.toHaveProperty('cursor');
  });

  it('counts only searches isAlertDue agrees with, and reports the ones it read as scanned', async () => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    h.table = [{ ...row(1), filters: { alert_frequency: 'daily' }, last_notified_at: hourAgo }, row(2)];
    const result = await processSavedSearchesCron();
    expect(result).toEqual({ scanned: 2, due: 1, alerted: 1, budget_exhausted: false });
    expect(h.count).toHaveBeenCalledTimes(1);
  });
});

describe('processSavedSearchesCron concurrency (R4.2)', () => {
  it('has at most `concurrency` searches in flight, and uses all of them', async () => {
    h.table = Array.from({ length: 40 }, (_, i) => row(i + 1));
    let inFlight = 0;
    let peak = 0;
    h.count.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight -= 1;
      return 1;
    });
    await processSavedSearchesCron({ concurrency: 8 });
    expect(peak).toBe(8);
    expect(h.send).toHaveBeenCalledTimes(40);
  });

  it('defaults to a page of 500, 8 at once, and a budget of 4 minutes', () => {
    expect([SAVED_SEARCH_PAGE_SIZE, SAVED_SEARCH_CONCURRENCY, SAVED_SEARCH_BUDGET_MS]).toEqual([500, 8, 240_000]);
  });
});

describe('processSavedSearchesCron budget (R4.2)', () => {
  it('stops starting searches once the budget is spent, says so, and the next run takes the rest', async () => {
    h.table = Array.from({ length: 1200 }, (_, i) => row(i + 1));
    // the alert is what advances last_notified_at: the fake table drops a search once it was alerted, as the due filter does
    h.update.mockImplementation(async (args: { where: { id: string } }) => {
      h.table = h.table.filter((r) => r.id !== args.where.id);
      return {};
    });
    const t0 = Date.now();
    let elapsed = 0;
    h.count.mockImplementation(async () => {
      elapsed += 1; // one ms per search
      return 1;
    });

    const first = await processSavedSearchesCron({ pageSize: 500, concurrency: 1, budgetMs: 700, clock: () => t0 + elapsed });
    expect(first.budget_exhausted).toBe(true);
    expect(first.alerted).toBe(700);
    expect(first.scanned).toBe(1000); // two pages were read, and the second was left half done

    elapsed = 0;
    const second = await processSavedSearchesCron({ pageSize: 500, concurrency: 1, budgetMs: 700, clock: () => t0 + elapsed });
    expect(second.budget_exhausted).toBe(false);
    expect(second.alerted).toBe(500);
    expect(h.table).toHaveLength(0);
    // every search was alerted once across the two runs
    const ids = h.send.mock.calls.map((c) => (c[3] as { entityId: string }).entityId);
    expect(new Set(ids).size).toBe(1200);
  });

  it('is not a failure: the run resolves with the flag', async () => {
    h.table = [row(1), row(2)];
    await expect(processSavedSearchesCron({ budgetMs: 0 })).resolves.toEqual({ scanned: 0, due: 0, alerted: 0, budget_exhausted: true });
    expect(h.findMany).not.toHaveBeenCalled();
  });

  it('keeps going past a search that throws, and does not count it as alerted', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.table = [row(1), row(2), row(3)];
    h.send.mockRejectedValueOnce(new Error('push down'));
    expect(await processSavedSearchesCron({ concurrency: 1 })).toEqual({ scanned: 3, due: 3, alerted: 2, budget_exhausted: false });
  });
});

describe('the SQL gaps (R4.2)', () => {
  it('equal the gaps isAlertDue enforces, to the millisecond', () => {
    const now = new Date('2026-12-14T12:00:00.000Z');
    for (const frequency of ['instant', 'daily', 'weekly'] as const) {
      const gap = SAVED_SEARCH_GAP_MS[frequency];
      expect(isAlertDue(frequency, new Date(now.getTime() - gap), now), `${frequency} at its gap`).toBe(true);
      if (gap > 0) expect(isAlertDue(frequency, new Date(now.getTime() - gap + 1), now), `${frequency} 1 ms early`).toBe(false);
    }
  });

  it('puts the time gate of each frequency into dueWhere', () => {
    const now = new Date('2026-12-14T12:00:00.000Z');
    const text = JSON.stringify(dueWhere(now));
    for (const gap of Object.values(SAVED_SEARCH_GAP_MS)) expect(text).toContain(new Date(now.getTime() - gap).toISOString());
  });
});
