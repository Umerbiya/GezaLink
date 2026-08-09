import type { BrokerListing } from '@/types';

/**
 * Renewal state for the 30/60-day listing lifecycle (CLAUDE.md / schema.prisma
 * `Listing.last_renewed_at` comment):
 *   - Day 30 — the listing is demoted in search unless renewed.
 *   - Day 60 — a listing still not renewed is soft-deleted.
 * We warn from day 25 ("due"), and escalate to danger once demoted / past day 30
 * ("overdue"), counting down to removal.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DEMOTE_DAY = 30;
const REMOVE_DAY = 60;
const WARN_DAY = 25;

type RenewalLevel = 'ok' | 'warn' | 'danger';

export interface RenewalState {
  level: RenewalLevel;
  /** True when the broker should be offered a "Renew" action. */
  needsRenewal: boolean;
  /**
   * Days left in the current countdown: until demotion while still active/ok/warn,
   * or until removal once overdue/demoted. Null for non-active listings, where the
   * clock doesn't run.
   */
  daysLeft: number | null;
  title: string | null;
  message: string | null;
}

/** Days elapsed since the renewal clock (last_renewed_at, falling back to activation/creation). */
function daysSinceClock(listing: BrokerListing): number {
  const base = listing.last_renewed_at ?? listing.activated_at ?? listing.created_at;
  const ts = Date.parse(base);
  if (Number.isNaN(ts)) return 0;
  return Math.floor((Date.now() - ts) / DAY_MS);
}

/**
 * Computes the renewal countdown/banner for a listing. Only `active` listings age;
 * anything else returns an "ok" state with no action and no countdown.
 */
export function getRenewalState(listing: BrokerListing): RenewalState {
  if (listing.status !== 'active') {
    return { level: 'ok', needsRenewal: false, daysLeft: null, title: null, message: null };
  }

  const days = daysSinceClock(listing);
  const overdue = listing.is_demoted || days >= DEMOTE_DAY;

  if (overdue) {
    const daysLeft = Math.max(0, REMOVE_DAY - days);
    return {
      level: 'danger',
      needsRenewal: true,
      daysLeft,
      title: 'Renewal overdue',
      message:
        daysLeft > 0
          ? `This listing is demoted in search. Renew now or it will be removed in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`
          : 'This listing is demoted and about to be removed. Renew now to keep it live.',
    };
  }

  const daysLeft = Math.max(0, DEMOTE_DAY - days);

  if (days >= WARN_DAY) {
    return {
      level: 'warn',
      needsRenewal: true,
      daysLeft,
      title: 'Renewal due soon',
      message: `Renew within ${daysLeft} day${daysLeft === 1 ? '' : 's'} to avoid being demoted in search.`,
    };
  }

  return { level: 'ok', needsRenewal: false, daysLeft, title: null, message: null };
}
