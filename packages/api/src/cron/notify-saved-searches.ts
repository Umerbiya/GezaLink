import { prisma, Prisma } from '@Gezalink/database';
import { alertFrequencyOf, isAlertDue, type SavedSearchAlertFields } from '@Gezalink/core-sdk/saved-searches';
import { savedFiltersToQuery } from '@Gezalink/core-sdk/search';
import { buildWhere, SearchFilters, smartSearchOn } from '../public/search';
import { smartCount } from '../modules/discovery/search';
import { sendNotification } from '../notify-core';

/**
 * Saved-search new-match alerts (W59 / F2). For each `SavedSearch`, count the
 * listings that match its stored filters AND were activated since the last alert
 * (or since the search was saved). If any, send `saved_search.alert` (S5.5: the
 * bell row and the push, unless the person switched them off) and advance `last_notified_at`.
 *
 * S6.3: a search carries how often it may alert (`alert_frequency` in its filters: instant, daily, weekly or off;
 * `@Gezalink/core-sdk/saved-searches`). The job still runs hourly, so a daily or weekly search is skipped here until its gap has
 * passed and nothing is counted: `last_notified_at` moves only when an alert is sent, so a search with no new match is checked again
 * the next hour and alerts as soon as a match exists and the gap is over.
 *
 * The match set is computed with a direct `listing.count` over `buildWhere(...)`
 * (the same predicate the public search uses) rather than paging `searchListings`
 * — so a genuinely new match can't be pushed off the first page by boosted
 * listings, and the count isn't capped at a page size.
 *
 * R4.2 (AUD-013): the run is bounded.
 * - **Only due searches are read.** `dueWhere` is the SQL form of `alertFrequencyOf` + `isAlertDue` (switched-off searches and
 *   daily / weekly ones still inside their gap never leave the database). `isAlertDue` is still asked per row, and is the authority:
 *   the SQL is only a pre-filter, so a drift between the two costs a wasted row, never a wrong alert.
 * - **Paged, `PAGE_SIZE` at a time, oldest alert first** (`last_notified_at` NULLS FIRST, then `id`), so a search that has waited
 *   longest is reached first when the budget runs out. The next page is a keyset taken from the VALUES of the last row of this page,
 *   not from a re-read of that row: an alert moves `last_notified_at`, and a cursor that followed the row would jump to the end of
 *   the list. A row alerted in this run is also out of every later page, because every branch of `dueWhere` needs
 *   `since <= runStart` and an alert stamps a later time.
 * - **`CONCURRENCY` counts at once** (a row's count, send and update stay in order).
 * - **A run budget** (`BUDGET_MS`, held below the cron route's transaction timeout by `cron-timeouts.test.ts`): past it no new row is
 *   started, the run reports `budget_exhausted: true` and the next hour carries on. A budget stop is a normal result, not a failure.
 *   Why it matters: the job's lock is transaction-scoped and this job works through the global client, so a run that outlives the
 *   route's transaction loses the lock while it keeps running, and a second trigger could overlap it.
 *
 * Alert semantics and the dedupe key (`saved_search:<id>:<since ms>`) are unchanged, so a crash mid-run cannot alert twice.
 */

export const SAVED_SEARCH_PAGE_SIZE = 500;
export const SAVED_SEARCH_CONCURRENCY = 8;
/** Under the route's 5-minute transaction timeout (`CRON_JOBS['notify-saved-searches'].timeoutMs`), leaving a minute for the rows in flight. */
export const SAVED_SEARCH_BUDGET_MS = 4 * 60_000;

const HOUR_MS = 3_600_000;
/**
 * The shortest gap per frequency, as `@Gezalink/core-sdk/saved-searches` keeps it (`MIN_GAP_MS`, not exported). `saved-search-due.test.ts`
 * pins each to `isAlertDue`, so a change there fails here.
 */
export const SAVED_SEARCH_GAP_MS = { instant: 0, daily: 23 * HOUR_MS, weekly: (7 * 24 - 1) * HOUR_MS } as const;

export interface SavedSearchRunResult {
  /** Rows read from the database (the SQL pre-filter's output). */
  scanned: number;
  /** Of those, the ones the run started and `isAlertDue` agrees are due (rows left unstarted when the budget ran out are only in `scanned`). */
  due: number;
  /** Alerts sent and recorded. */
  alerted: number;
  /** True when the run stopped on its budget (it is also true if the budget ran out exactly as the last page finished). */
  budget_exhausted: boolean;
}

export interface SavedSearchRunOptions {
  pageSize?: number;
  concurrency?: number;
  budgetMs?: number;
  /** A clock in ms, for tests. */
  clock?: () => number;
}

type Row = Awaited<ReturnType<typeof prisma.savedSearch.findMany>>[number];

const key = (path: string, equals: unknown): Prisma.SavedSearchWhereInput => ({ filters: { path: [path], equals: equals as Prisma.InputJsonValue } });
/** A JSON path that is absent (`filters #> path` is SQL NULL). `NOT (path = x)` alone drops these rows, which is why every branch below is positive. */
const absent = (path: string): Prisma.SavedSearchWhereInput => ({ filters: { path: [path], equals: Prisma.DbNull } });
/** `last_notified_at ?? created_at` is at or before `t`. */
const sinceAtOrBefore = (t: Date): Prisma.SavedSearchWhereInput => ({
  OR: [{ last_notified_at: { lte: t } }, { last_notified_at: null, created_at: { lte: t } }],
});

/** The SQL form of "this search may alert now" (see the header). */
export function dueWhere(now: Date): Prisma.SavedSearchWhereInput {
  const gate = (gapMs: number) => sinceAtOrBefore(new Date(now.getTime() - gapMs));
  return {
    AND: [
      // `notify: false` (the app's switch) is off whatever `alert_frequency` says
      { OR: [absent('notify'), { NOT: key('notify', false) }] },
      {
        OR: [
          // instant: no frequency, or any value that is not daily, weekly or off (`alertFrequencyOf` reads those as instant)
          { AND: [{ OR: [absent('alert_frequency'), { NOT: [key('alert_frequency', 'daily'), key('alert_frequency', 'weekly'), key('alert_frequency', 'off')] }] }, gate(SAVED_SEARCH_GAP_MS.instant)] },
          { AND: [key('alert_frequency', 'daily'), gate(SAVED_SEARCH_GAP_MS.daily)] },
          { AND: [key('alert_frequency', 'weekly'), gate(SAVED_SEARCH_GAP_MS.weekly)] },
        ],
      },
    ],
  };
}

const ORDER: Prisma.SavedSearchOrderByWithRelationInput[] = [{ last_notified_at: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }];

/** The rows after `last` in `ORDER`, from its values (NULLs sort first). `last_notified_at` is written by this job as a JS Date, so it round-trips exactly. */
function after(last: Pick<Row, 'id' | 'last_notified_at'> | null): Prisma.SavedSearchWhereInput {
  if (!last) return {};
  if (last.last_notified_at === null) return { OR: [{ last_notified_at: null, id: { gt: last.id } }, { last_notified_at: { not: null } }] };
  return { OR: [{ last_notified_at: { gt: last.last_notified_at } }, { last_notified_at: last.last_notified_at, id: { gt: last.id } }] };
}

export async function processSavedSearchesCron(options: SavedSearchRunOptions = {}): Promise<SavedSearchRunResult> {
  const pageSize = options.pageSize ?? SAVED_SEARCH_PAGE_SIZE;
  const concurrency = Math.max(1, options.concurrency ?? SAVED_SEARCH_CONCURRENCY);
  const budgetMs = options.budgetMs ?? SAVED_SEARCH_BUDGET_MS;
  const clock = options.clock ?? Date.now;
  const startedMs = clock();
  const runStart = new Date(startedMs);
  const outOfBudget = () => clock() - startedMs >= budgetMs;

  console.log('Starting saved search notification cron...');

  const result: SavedSearchRunResult = { scanned: 0, due: 0, alerted: 0, budget_exhausted: false };
  const dueNow = dueWhere(runStart);
  // Asked once a run: every search of one run is matched by the same engine.
  const smart = await smartSearchOn();

  /** One search: the count, the send, the advance. Never throws (a failure is logged and the search is tried again next hour). */
  async function handle(search: Row): Promise<void> {
    try {
      const filters = (search.filters ?? {}) as SearchFilters & SavedSearchAlertFields;

      // Parity with mobile (`saved-searches-repo`): the `notify` flag is folded
      // into the filters jsonb and defaults to on when absent. Honour an explicit
      // opt-out (`alertFrequencyOf` reads it as `off`), and the chosen frequency.
      const frequency = alertFrequencyOf(filters);

      // New = activated after the last alert, or after the search was saved.
      const sinceDate = search.last_notified_at ?? search.created_at;
      if (!isAlertDue(frequency, sinceDate, runStart)) return;
      result.due += 1;

      // With the smart search on, the stored filters are read whichever client saved them (`savedFiltersToQuery`: the app's camelCase
      // keys too, which `buildWhere` cannot read) and matched exactly as the search matches them, never relaxed to any word.
      const newMatchCount = smart
        ? await smartCount(prisma, savedFiltersToQuery(filters), { activatedAfter: sinceDate, strict: true })
        : await prisma.listing.count({
            where: {
              ...buildWhere(filters),
              activated_at: { gt: sinceDate },
            },
          });

      if (newMatchCount === 0) return;

      // The bell row, the push, the person's language and their saved-search preference are `notifications.send`'s (key `saved_search.alert`).
      // It runs first: when it throws, `last_notified_at` does not move and the next run tries this search again.
      await sendNotification('saved_search.alert', search.profile_id, { search_name: search.name, count: newMatchCount }, {
        entityId: search.id,
        // a retry of this very run (the update below failed) does not send the same alert twice
        dedupeKey: `saved_search:${search.id}:${sinceDate.getTime()}`,
      });

      await prisma.savedSearch.update({
        where: { id: search.id },
        data: { last_notified_at: new Date() },
      });
      result.alerted += 1;

      console.log(`Notified profile ${search.profile_id} for search ${search.id} (${newMatchCount} new matches)`);
    } catch (err) {
      console.error(`Error processing saved search ${search.id}:`, err);
    }
  }

  let last: Row | null = null;
  for (;;) {
    if (outOfBudget()) {
      result.budget_exhausted = true;
      break;
    }

    const page: Row[] = await prisma.savedSearch.findMany({
      where: { AND: [dueNow, after(last)] },
      orderBy: ORDER,
      take: pageSize,
    });
    if (page.length === 0) break;
    result.scanned += page.length;

    // A bounded pool over the page; a worker takes the next row only while the budget lasts.
    let next = 0;
    let skipped = false;
    const worker = async () => {
      while (next < page.length) {
        if (outOfBudget()) {
          skipped = true;
          return;
        }
        await handle(page[next++]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, page.length) }, worker));
    if (skipped) {
      result.budget_exhausted = true;
      break;
    }

    const tail = page[page.length - 1];
    // A short page was the last one; a page whose keyset did not move would loop (sub-millisecond `last_notified_at`, written by SQL `now()`).
    if (page.length < pageSize || (last && tail.id === last.id)) break;
    last = tail;
  }

  console.log(`Finished saved search notification cron: ${JSON.stringify(result)}`);
  return result;
}
