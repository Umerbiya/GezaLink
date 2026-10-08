/**
 * The vocabulary of the management requirements list, kept free of Prisma so a
 * client component can import it (`oversight.ts` itself pulls the database client
 * in). `oversight.ts` re-exports everything here, so server code can import from
 * either.
 */

/** `open` and `closed` are groups; the rest are one status. */
export const OVERSIGHT_STATUS_FILTERS = [
  'open',
  'new',
  'qualifying',
  'active',
  'paused',
  'closed',
  'fulfilled',
  'cancelled',
  'expired',
] as const;
export type OversightStatusFilter = (typeof OVERSIGHT_STATUS_FILTERS)[number];

export function isOversightStatusFilter(v: unknown): v is OversightStatusFilter {
  return (OVERSIGHT_STATUS_FILTERS as readonly string[]).includes(v as string);
}

export const OVERSIGHT_STATUS_LABELS: Record<OversightStatusFilter, string> = {
  open: 'Open',
  new: 'New',
  qualifying: 'Qualifying',
  active: 'Active',
  paused: 'Paused',
  closed: 'Closed',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

export interface OversightFilters {
  /** Defaults to `open`. Ignored for intake, which is pinned to `new` + `qualifying`. */
  status?: OversightStatusFilter | null;
  cityId?: string | null;
  subCityId?: string | null;
  advisorId?: string | null;
  /** Only briefs created at least this many days ago. */
  minAgeDays?: number | null;
  /** Only live briefs whose owner is blocked, revoked or gone. */
  needsReassignment?: boolean;
  /** Only live briefs nobody owns yet (`new` / `qualifying`). */
  unassigned?: boolean;
  limit?: number;
}

