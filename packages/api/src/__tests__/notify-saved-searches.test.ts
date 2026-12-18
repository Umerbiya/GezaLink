import { beforeEach, describe, expect, it, vi } from 'vitest';

// S6.3: a saved search alerts at the frequency it was saved with. The job runs hourly; what is under test is which searches it reaches.
const h = vi.hoisted(() => ({
  searches: [] as Array<Record<string, unknown>>,
  count: vi.fn(),
  update: vi.fn(),
  send: vi.fn(),
}));

vi.mock('@Gezalink/database', () => ({
  prisma: {
    savedSearch: { findMany: async () => h.searches, update: h.update },
    listing: { count: h.count },
  },
  Prisma: {},
}));
vi.mock('../notify-core', () => ({ sendNotification: h.send }));
// The legacy matcher (`v2_smart_search` off); the smart one is proved in `modules/discovery/__tests__/search.db.test.ts`.
vi.mock('../public/search', () => ({ buildWhere: () => ({}), smartSearchOn: async () => false }));

import { processSavedSearchesCron } from '../cron/notify-saved-searches';

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
const row = (id: string, filters: object, lastNotifiedHoursAgo: number | null, createdHoursAgo = 24 * 30) => ({
  id,
  profile_id: `profile-${id}`,
  name: `search ${id}`,
  filters,
  last_notified_at: lastNotifiedHoursAgo === null ? null : ago(lastNotifiedHoursAgo),
  created_at: ago(createdHoursAgo),
});

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  h.count.mockReset().mockResolvedValue(3);
  h.update.mockReset().mockResolvedValue({});
  h.send.mockReset().mockResolvedValue(undefined);
});

const alerted = () => h.send.mock.calls.map((c) => (c[3] as { entityId: string }).entityId);

describe('processSavedSearchesCron (S6.3 alert frequency)', () => {
  it('alerts an instant search every run, and a search saved before the choice existed counts as instant', async () => {
    h.searches = [row('a', { alert_frequency: 'instant' }, 1), row('b', {}, 2), row('c', { notify: true }, null)];
    await processSavedSearchesCron();
    expect(alerted()).toEqual(['a', 'b', 'c']);
    expect(h.update).toHaveBeenCalledTimes(3);
  });

  it('holds a daily search until 23 hours after its last alert, and counts nothing while it waits', async () => {
    h.searches = [row('early', { alert_frequency: 'daily' }, 5), row('due', { alert_frequency: 'daily' }, 23.5)];
    await processSavedSearchesCron();
    expect(alerted()).toEqual(['due']);
    expect(h.count).toHaveBeenCalledTimes(1);
  });

  it('holds a weekly search for a week; one never alerted counts from the day it was saved', async () => {
    h.searches = [
      row('early', { alert_frequency: 'weekly' }, 24 * 3),
      row('due', { alert_frequency: 'weekly' }, 24 * 7),
      row('new', { alert_frequency: 'weekly' }, null, 24 * 2),
      row('old', { alert_frequency: 'weekly' }, null, 24 * 10),
    ];
    await processSavedSearchesCron();
    expect(alerted()).toEqual(['due', 'old']);
  });

  it('never alerts an off search, nor one the app switched off with notify: false', async () => {
    h.searches = [row('off', { alert_frequency: 'off' }, null), row('app', { notify: false }, null), row('both', { notify: false, alert_frequency: 'daily' }, null)];
    await processSavedSearchesCron();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.count).not.toHaveBeenCalled();
  });

  it('does not move last_notified_at when there is no new match, so the next hour looks again', async () => {
    h.count.mockResolvedValue(0);
    h.searches = [row('quiet', { alert_frequency: 'daily' }, 30)];
    await processSavedSearchesCron();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
  });

  it('does not move last_notified_at when the send throws, and carries on with the next search', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.send.mockRejectedValueOnce(new Error('push down'));
    h.searches = [row('a', {}, 1), row('b', {}, 1)];
    await processSavedSearchesCron();
    expect(h.update).toHaveBeenCalledTimes(1);
    expect(h.update.mock.calls[0]?.[0]).toMatchObject({ where: { id: 'b' } });
  });
});
