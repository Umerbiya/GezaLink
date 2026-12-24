/**
 * What a lister can do with a listing in each status (S3.6). Restated from the doors in
 * `packages/api/src/modules/listings/transitions.ts` (the app cannot import the server); the server decides, and answers
 * `invalid_status` when this list is ever out of date, so the worst a drift costs is a refused tap. `listing-status.test.ts`
 * walks every status.
 */

export const LISTING_STATUSES = [
  'draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer',
  'rented', 'sold', 'expired', 'rejected', 'removed', 'archived',
] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export const isListingStatus = (v: string): v is ListingStatus => (LISTING_STATUSES as readonly string[]).includes(v);

export type ListingAction =
  | 'edit' | 'boost' | 'submit' | 'pay' | 'cancelSubmission' | 'pause' | 'resume' | 'markRented' | 'markSold' | 'reopen' | 'renew' | 'archive';

/** Statuses a lister can still edit (the same list as the web wizard: `isEditableInWizard`). */
const EDITABLE: readonly ListingStatus[] = ['draft', 'rejected', 'pending_review', 'active', 'paused', 'under_offer', 'expired'];
/** Statuses `archive` ("delete") accepts: any that is not already over. */
const NON_TERMINAL: readonly ListingStatus[] = ['draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer', 'expired', 'rejected'];

/**
 * The actions offered on a listing, in the order they are shown. `markRented` / `markSold` depend on the purpose; `boost` is offered only
 * while boosts are on sale (`boostOffered`, dec-23 ACC-06).
 */
export function actionsFor(status: string, purpose: 'rent' | 'sale', boost: boolean): ListingAction[] {
  if (!isListingStatus(status)) return [];
  const out: ListingAction[] = [];
  if (EDITABLE.includes(status)) out.push('edit');
  if (status === 'draft' || status === 'rejected') out.push('submit');
  if (status === 'pending_payment') out.push('pay', 'cancelSubmission');
  if (boost && (status === 'active' || status === 'under_offer')) out.push('boost');
  if (status === 'active') out.push('pause');
  if (status === 'paused') out.push('resume');
  if (status === 'active' || status === 'under_offer') out.push(purpose === 'sale' ? 'markSold' : 'markRented');
  if (status === 'under_offer') out.push('reopen');
  if (status === 'expired') out.push('renew');
  if (NON_TERMINAL.includes(status)) out.push('archive');
  return out;
}

/** The status filter chips: which statuses each one stands for (`all` leaves out what is over: removed and archived). */
export const STATUS_FILTERS = ['all', 'active', 'draft', 'pending_review', 'paused', 'expired', 'rejected', 'closed'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const FILTER_STATUSES: Record<StatusFilter, readonly ListingStatus[]> = {
  all: [],
  active: ['active', 'under_offer'],
  draft: ['draft'],
  pending_review: ['pending_review', 'pending_payment'],
  paused: ['paused'],
  expired: ['expired'],
  rejected: ['rejected'],
  closed: ['rented', 'sold'],
};

/** Does a listing in `status` show under `filter`? */
export function matchesFilter(filter: StatusFilter, status: string): boolean {
  if (filter === 'all') return status !== 'removed' && status !== 'archived';
  return (FILTER_STATUSES[filter] as readonly string[]).includes(status);
}

/** The statuses that have a public page to look at. */
export const isPubliclyViewable = (status: string): boolean => status === 'active' || status === 'under_offer';

export const REJECTION_CODES = [
  'incomplete_info', 'poor_photos', 'duplicate', 'misleading_price', 'prohibited_content', 'wrong_category', 'suspected_fraud', 'other',
] as const;

/** `listings.rejection_reason` holds `code` or `code: note`; this splits it (the same rule as the portal's `parseRejection`). */
export function parseRejection(stored: string | null | undefined): { code: string; note: string | null } | null {
  if (!stored) return null;
  const i = stored.indexOf(': ');
  return i === -1 ? { code: stored, note: null } : { code: stored.slice(0, i), note: stored.slice(i + 2) };
}

/** The whole days from `now` until `iso`, or `null` when there is no date. Negative once it has passed. */
export function daysLeft(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - now.getTime()) / 86_400_000);
}
