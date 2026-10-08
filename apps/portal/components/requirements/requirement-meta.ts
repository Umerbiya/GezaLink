import { WORKSPACE_TABS, type WorkspaceTab } from '@/components/advisor/advisor-meta';

/**
 * Vocabulary for the requirement workspace (stage-3.md Phase 3.4). Pure, so the
 * one rule the dashboard promised — "an unknown or missing `tab` is `overview`" —
 * is a tested function rather than a comment.
 */

export const TAB_LABEL: Record<WorkspaceTab, string> = {
  overview: 'Overview',
  matching: 'Matching',
  showings: 'Showings',
  offers: 'Offers',
  activity: 'Activity',
  'follow-ups': 'Follow-ups',
};

export function parseTab(raw: string | string[] | undefined | null): WorkspaceTab {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (WORKSPACE_TABS as readonly string[]).includes(v ?? '') ? (v as WorkspaceTab) : 'overview';
}

/** Reasons staff may close a requirement with. `merged` is the merge's own, never picked by hand. */
export const STAFF_CLOSE_REASONS = [
  { value: 'found_elsewhere', label: 'Found a place elsewhere' },
  { value: 'budget_mismatch', label: 'Budget mismatch' },
  { value: 'no_longer_looking', label: 'No longer looking' },
  { value: 'could_not_contact', label: 'Could not be contacted' },
  { value: 'customer_cancelled', label: 'Customer asked us to cancel' },
  { value: 'other', label: 'Other (say why)' },
] as const;

export const ADVISOR_CHANGE_LABEL: Record<string, string> = {
  initial_assignment: 'First assignment',
  manual_reassignment: 'Reassigned by hand',
  advisor_unavailable: 'Advisor unavailable',
  advisor_revoked: 'Advisor removed',
};

export const SHORTLIST_CHIP: Record<string, { label: string; className: string }> = {
  suggested: { label: 'Suggested', className: 'bg-muted text-muted-foreground border-transparent' },
  interested: { label: 'Interested', className: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:text-emerald-400' },
  rejected: { label: 'Rejected', className: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400' },
  unavailable: { label: 'Unavailable', className: 'bg-amber-500/10 text-amber-700 border-amber-500/20 dark:text-amber-400' },
};

/** Showings that can still be moved, re-assigned or cancelled (`SHOWING_BEFORE_START_STATUSES`). */
export const SHOWING_BEFORE_START: readonly string[] = ['requested', 'confirmed'];

export const SHOWING_STATUS_LABEL: Record<string, string> = {
  requested: 'Requested',
  confirmed: 'Confirmed',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};
