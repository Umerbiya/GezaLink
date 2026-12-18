import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { alertFrequencyOf, isAlertDue } from '@Gezalink/core-sdk/saved-searches';

// R4.2 (AUD-013) against a real database: the SQL form of "due" (`dueWhere`) selects exactly the rows `alertFrequencyOf` + `isAlertDue` call due, and the
// paged, budgeted run alerts every search once. Needs DATABASE_URL (a scratch database); skips without it. The rows are committed under one random
// profile and removed afterwards; other rows in the table are left alone, so every assertion is about this profile's searches.
const h = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('../notify-core', () => ({ sendNotification: h.send }));
// The legacy matcher (`v2_smart_search` off); the smart one is proved in `modules/discovery/__tests__/search.db.test.ts`.
vi.mock('../public/search', () => ({ buildWhere: () => ({}), smartSearchOn: async () => false }));

import { prisma } from '@Gezalink/database';
import { dueWhere, processSavedSearchesCron } from '../cron/notify-saved-searches';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const HOUR = 3_600_000;
const PROFILE = randomUUID();
const mine = { profile_id: PROFILE };
const ids = () => h.send.mock.calls.map((c) => (c[3] as { entityId: string }).entityId);

describe.skipIf(!hasDatabase)('notify-saved-searches against Postgres (R4.2)', () => {
  let countSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(() => {
    countSpy = vi.spyOn(prisma.listing, 'count').mockResolvedValue(3 as never);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterAll(async () => {
    await prisma.savedSearch.deleteMany({ where: mine });
    countSpy.mockRestore();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await prisma.savedSearch.deleteMany({ where: mine });
    h.send.mockReset().mockResolvedValue(undefined);
  });

  it('selects exactly the searches the TypeScript rule calls due, for every filter shape and age', async () => {
    const now = new Date();
    const shapes: object[] = [
      {},
      { notify: true },
      { notify: false },
      { alert_frequency: 'instant' },
      { alert_frequency: 'daily' },
      { alert_frequency: 'weekly' },
      { alert_frequency: 'off' },
      { alert_frequency: 'bogus' },
      { alert_frequency: null },
      { notify: false, alert_frequency: 'daily' },
      { notify: true, alert_frequency: 'weekly' },
      { city: 'addis', alert_frequency: 'daily', notify: true },
    ];
    // never alerted (age counts from created_at), and last alerted 1 minute, 5 h, 23 h (the daily edge), 7 days less an hour (the weekly edge) and 30 days ago
    const sinceAges = [null, 1 / 60, 5, 23, 23 - 1 / 3600, 167, 167 - 1 / 3600, 24 * 30];
    const created = new Date(now.getTime() - 24 * 60 * HOUR);
    const rows = shapes.flatMap((filters, s) =>
      sinceAges.map((age, a) => ({
        id: randomUUID(),
        ...mine,
        name: `s${s}-a${a}`,
        filters,
        created_at: created,
        last_notified_at: age === null ? null : new Date(now.getTime() - age * HOUR),
      })),
    );
    await prisma.savedSearch.createMany({ data: rows });

    const selected = new Set((await prisma.savedSearch.findMany({ where: { AND: [mine, dueWhere(now)] } })).map((r) => r.id));
    const expected = new Set(
      rows.filter((r) => isAlertDue(alertFrequencyOf(r.filters), r.last_notified_at ?? r.created_at, now)).map((r) => r.id),
    );
    const wrong = rows.filter((r) => selected.has(r.id) !== expected.has(r.id)).map((r) => `${r.name} ${JSON.stringify(r.filters)} since ${r.last_notified_at?.toISOString() ?? 'created'}`);
    expect(wrong).toEqual([]);
    expect(expected.size).toBeGreaterThan(0);
    expect(expected.size).toBeLessThan(rows.length);
  });

  it('reads 1,200 searches in three pages of 500, 500 and 200, and alerts each of them once', async () => {
    const before = await prisma.savedSearch.count({ where: { NOT: mine } });
    await prisma.savedSearch.createMany({
      data: Array.from({ length: 1200 }, (_, i) => ({ ...mine, name: `bulk ${i}`, filters: {}, created_at: new Date(Date.now() - 48 * HOUR) })),
    });
    const result = await processSavedSearchesCron({ pageSize: 500 });

    expect(result.budget_exhausted).toBe(false);
    expect(result.alerted).toBeGreaterThanOrEqual(1200);
    // a database that holds nothing else (CI's) has no other due rows; the three queries themselves are counted in the mocked paging test
    if (before === 0) expect(result).toEqual({ scanned: 1200, due: 1200, alerted: 1200, budget_exhausted: false });
    expect(new Set(ids()).size).toBe(ids().length);
    await expect(prisma.savedSearch.count({ where: { ...mine, last_notified_at: null } })).resolves.toBe(0);
  });

  it('a budget stop is resumed by the next run: oldest alert first, nothing alerted twice, nothing left over', async () => {
    const t0 = Date.now();
    const old = (hours: number) => new Date(t0 - hours * HOUR);
    // 6 never alerted, 6 alerted 10 h ago, 6 alerted 3 h ago: instant searches, all due
    const data = [
      ...Array.from({ length: 6 }, (_, i) => ({ ...mine, name: `never ${i}`, filters: {}, created_at: old(500), last_notified_at: null })),
      ...Array.from({ length: 6 }, (_, i) => ({ ...mine, name: `ten ${i}`, filters: {}, created_at: old(500), last_notified_at: old(10) })),
      ...Array.from({ length: 6 }, (_, i) => ({ ...mine, name: `three ${i}`, filters: {}, created_at: old(500), last_notified_at: old(3) })),
    ];
    await prisma.savedSearch.createMany({ data });
    const byId = new Map((await prisma.savedSearch.findMany({ where: mine })).map((r) => [r.id, r.name]));

    let elapsed = 0;
    countSpy.mockImplementation((async () => {
      elapsed += 1;
      return 3;
    }) as never);
    // page of 4, one at a time, a budget of 9 searches: the third page is cut
    const first = await processSavedSearchesCron({ pageSize: 4, concurrency: 1, budgetMs: 9, clock: () => t0 + elapsed });
    const alertedFirst = ids().map((id) => byId.get(id) ?? 'other');
    expect(first.budget_exhausted).toBe(true);
    // other tests' rows may be due in a shared database; this profile's come in order: never alerted, then 10 h, then 3 h
    const order = alertedFirst.filter((n) => n !== 'other').map((n) => n.split(' ')[0]);
    expect(order).toEqual([...order].sort((a, b) => ['never', 'ten', 'three'].indexOf(a) - ['never', 'ten', 'three'].indexOf(b)));

    elapsed = 0;
    const second = await processSavedSearchesCron({ pageSize: 4, concurrency: 1, budgetMs: 1000, clock: () => t0 + elapsed });
    expect(second.budget_exhausted).toBe(false);
    const all = ids().filter((id) => byId.has(id));
    expect(all).toHaveLength(18);
    expect(new Set(all).size).toBe(18);
    countSpy.mockResolvedValue(3 as never);
  });

  it('leaves an alerted search out of the rest of the run (it is not read twice)', async () => {
    await prisma.savedSearch.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ ...mine, name: `x${i}`, filters: {}, created_at: new Date(Date.now() - 48 * HOUR) })) });
    await processSavedSearchesCron({ pageSize: 2, concurrency: 1 });
    expect(ids().filter((id) => id).length).toBeGreaterThanOrEqual(5);
    expect(new Set(ids()).size).toBe(ids().length);
  });
});

