import { beforeEach, describe, expect, it, vi } from 'vitest';

// S6.3: `setSavedSearchAlert` writes the chosen frequency into the row's own filters and into nobody else's.
const h = vi.hoisted(() => ({
  session: { user: { id: 'me' } } as { user?: { id: string } },
  row: null as { filters: unknown } | null,
  findFirst: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock('@Gezalink/database', () => ({
  prisma: {
    savedSearch: { findFirst: h.findFirst, updateMany: h.updateMany },
    profile: { findUnique: async () => ({ id: 'me', role: 'user', status: 'active', deleted_at: null }) },
  },
  Prisma: {},
}));
vi.mock('../auth', () => ({ getServerSession: async () => ({ data: h.session }) }));

import { setSavedSearchAlert } from '../public/saved-searches';

beforeEach(() => {
  h.session = { user: { id: 'me' } };
  h.row = { filters: { q: 'bole', bedrooms: 2 } };
  h.findFirst.mockReset().mockImplementation(async () => h.row);
  h.updateMany.mockReset().mockResolvedValue({ count: 1 });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('setSavedSearchAlert', () => {
  it('writes both keys and keeps every other filter', async () => {
    const res = await setSavedSearchAlert('s1', 'daily');
    expect(res).toEqual({ data: { frequency: 'daily' }, error: null });
    expect(h.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', profile_id: 'me' },
      data: { filters: { q: 'bole', bedrooms: 2, notify: true, alert_frequency: 'daily' } },
    });
  });

  it('turns the app switch off with "off"', async () => {
    await setSavedSearchAlert('s1', 'off');
    expect(h.updateMany.mock.calls[0]?.[0].data.filters).toMatchObject({ notify: false, alert_frequency: 'off' });
  });

  it('only ever reads and writes the signed-in person\'s own row', async () => {
    await setSavedSearchAlert('s1', 'weekly');
    expect(h.findFirst.mock.calls[0]?.[0].where).toEqual({ id: 's1', profile_id: 'me' });
    h.row = null; // someone else's id matches no row for this profile
    const res = await setSavedSearchAlert('theirs', 'weekly');
    expect(res.error).toBe('Saved search not found');
    expect(h.updateMany).toHaveBeenCalledTimes(1);
  });

  it('writes nothing when the choice is already that one', async () => {
    h.row = { filters: { q: 'bole', alert_frequency: 'weekly', notify: true } };
    const res = await setSavedSearchAlert('s1', 'weekly');
    expect(res.data).toEqual({ frequency: 'weekly' });
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a guest and a name that is not a frequency', async () => {
    expect((await setSavedSearchAlert('s1', 'hourly')).error).toBe('Invalid alert frequency');
    h.session = {};
    expect((await setSavedSearchAlert('s1', 'daily')).error).toBe('UNAUTHENTICATED');
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('treats a row whose filters are not an object as empty filters', async () => {
    h.row = { filters: null };
    await setSavedSearchAlert('s1', 'instant');
    // null reads as the default, so "instant" is already the choice: nothing is written
    expect(h.updateMany).not.toHaveBeenCalled();
    h.row = { filters: ['x'] };
    await setSavedSearchAlert('s1', 'daily');
    expect(h.updateMany.mock.calls[0]?.[0].data.filters).toEqual({ notify: true, alert_frequency: 'daily' });
  });
});
