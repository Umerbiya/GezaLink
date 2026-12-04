import type { NotificationCell } from '@/services/api/notification-prefs-repo';

/** One card of the screen: a category and its switches, in the channel order the server sent. */
export interface PreferenceGroup {
  category: string;
  /** Billing and security: every switch is on and cannot be turned off. */
  locked: boolean;
  /** Off until the person switches it on (marketing). */
  offByDefault: boolean;
  cells: NotificationCell[];
}

/** Group the server's cells by category, keeping the server's order (it is the display order). */
export function groupCells(cells: readonly NotificationCell[]): PreferenceGroup[] {
  const groups: PreferenceGroup[] = [];
  for (const cell of cells) {
    let g = groups.find((x) => x.category === cell.category);
    if (!g) {
      g = { category: cell.category, locked: cell.locked, offByDefault: cell.category === 'marketing', cells: [] };
      groups.push(g);
    }
    g.cells.push(cell);
  }
  return groups;
}

/** The same cells with one switch changed (the screen draws the change at once and rolls it back if the server refuses). */
export function withCell(cells: readonly NotificationCell[], category: string, channel: string, enabled: boolean): NotificationCell[] {
  return cells.map((c) => (c.category === category && c.channel === channel ? { ...c, enabled } : c));
}
