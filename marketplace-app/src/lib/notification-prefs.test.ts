import { describe, expect, it } from '@jest/globals';

import { groupCells, withCell } from '@/lib/notification-prefs';
import type { NotificationCell } from '@/services/api/notification-prefs-repo';

const cell = (category: string, channel: string, enabled = true, locked = false) => ({ category, channel, enabled, locked }) as NotificationCell;

const CELLS = [
  cell('messages', 'push'), cell('messages', 'email'), cell('offers', 'push'),
  cell('billing', 'in_app', true, true), cell('billing', 'email', true, true),
  cell('marketing', 'email', false),
];

describe('groupCells', () => {
  it('groups by category in the server order, with the channels of each as the server sent them', () => {
    const groups = groupCells(CELLS);
    expect(groups.map((g) => g.category)).toEqual(['messages', 'offers', 'billing', 'marketing']);
    expect(groups[0]!.cells.map((c) => c.channel)).toEqual(['push', 'email']);
  });

  it('marks billing as locked and marketing as off by default', () => {
    const groups = groupCells(CELLS);
    expect(groups.filter((g) => g.locked).map((g) => g.category)).toEqual(['billing']);
    expect(groups.filter((g) => g.offByDefault).map((g) => g.category)).toEqual(['marketing']);
  });

  it('is empty for no cells', () => {
    expect(groupCells([])).toEqual([]);
  });
});

describe('withCell', () => {
  it('changes one switch and leaves the others, and the original, alone', () => {
    const next = withCell(CELLS, 'offers', 'push', false);
    expect(next.find((c) => c.category === 'offers')!.enabled).toBe(false);
    expect(next.filter((c) => c.enabled)).toHaveLength(CELLS.filter((c) => c.enabled).length - 1);
    expect(CELLS.find((c) => c.category === 'offers')!.enabled).toBe(true);
    expect(withCell(CELLS, 'offers', 'email', false)).toEqual(CELLS);
  });
});
