/**
 * The lister dashboard's pure helpers (S3.5): the status filter tabs, which bulk actions a selection allows, and where an item that
 * needs attention points to.
 */
import type { BulkAction } from '@Gezalink/api/modules/listings';

/**
 * Which statuses each bulk action can move. Restated here because this file is imported by a client component and the module's
 * index is server code; `dashboard.test.ts` pins it to `BULK_FROM` in the service.
 */
export const BULK_FROM: Record<BulkAction, readonly string[]> = {
  pause: ['active'],
  resume: ['paused'],
  renew: ['expired'],
  archive: ['draft', 'pending_review', 'active', 'paused', 'under_offer', 'expired', 'rejected'],
};

export const STATUS_FILTERS = ['all', 'active', 'draft', 'pending_review', 'paused', 'expired', 'rejected', 'closed'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/** The statuses behind a filter chip (`closed` is rented and sold; `all` leaves the archived ones out, they are gone). */
export const FILTER_STATUSES: Record<StatusFilter, readonly string[]> = {
  all: [],
  active: ['active', 'under_offer'],
  draft: ['draft'],
  pending_review: ['pending_review', 'pending_payment'],
  paused: ['paused'],
  expired: ['expired'],
  rejected: ['rejected'],
  closed: ['rented', 'sold'],
};

export function parseFilter(v: string | string[] | undefined): StatusFilter {
  const s = Array.isArray(v) ? v[0] : v;
  return (STATUS_FILTERS as readonly string[]).includes(s ?? '') ? (s as StatusFilter) : 'all';
}

/** How many listings a chip stands for, from the per-status counts of the overview. */
export function filterCount(filter: StatusFilter, counts: Record<string, number>): number {
  if (filter === 'all') return Object.entries(counts).reduce((n, [, c]) => n + c, 0);
  return FILTER_STATUSES[filter].reduce((n, s) => n + (counts[s] ?? 0), 0);
}

/** Per bulk action, the selected rows it applies to; an action is offered only when it applies to at least one. */
export function bulkEligibility(rows: ReadonlyArray<{ id: string; status: string }>): Record<BulkAction, string[]> {
  const out = { pause: [], resume: [], renew: [], archive: [] } as Record<BulkAction, string[]>;
  for (const action of Object.keys(out) as BulkAction[]) {
    out[action] = rows.filter((r) => BULK_FROM[action].includes(r.status)).map((r) => r.id);
  }
  return out;
}

/** Where a lister goes to deal with a listing in `status`: a draft or a rejected listing opens the wizard, the rest the same editor. */
export const editHref = (id: string): string => `/dashboard/listings/${id}/edit`;

/** The statuses whose row shows a "View" link to the public page. */
export const isPubliclyViewable = (status: string): boolean => status === 'active' || status === 'under_offer';

export const PAGE_SIZE = 20;

export type RowAction = 'boost' | 'pause' | 'resume' | 'renew' | 'reopen' | 'archive' | 'rented' | 'sold' | 'cancelSubmission' | 'pay';

/**
 * The row actions a status allows, in menu order. Boost is on offer only while boosts are on sale (`v2_billing` and `v2_boosts`), or
 * when the listing already has one to manage (dec-23 ACC-06).
 */
export function rowActions(status: string, purpose: string, boost: { flags: Record<string, boolean>; hasBoost: boolean }): RowAction[] {
  const boosting: RowAction[] = boost.hasBoost || (boost.flags.v2_billing && boost.flags.v2_boosts) ? ['boost'] : [];
  const close = purpose === 'rent' ? 'rented' : 'sold';
  switch (status) {
    case 'active': return [...boosting, 'pause', close, 'archive'];
    case 'under_offer': return [...boosting, 'reopen', close, 'archive'];
    case 'paused': return ['resume', 'archive'];
    case 'expired': return ['renew', 'archive'];
    case 'pending_payment': return ['pay', 'cancelSubmission'];
    case 'draft': case 'rejected': case 'pending_review': return ['archive'];
    default: return [];
  }
}
