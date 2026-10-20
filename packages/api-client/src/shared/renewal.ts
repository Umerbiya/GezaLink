/**
 * The 30/60-day listing renewal clock, shared by both Expo apps (P1.6). Each app
 * maps the result to its own copy (marketplace-app: i18n keys; partner-app:
 * English strings), so only the arithmetic lives here.
 *
 *   - Day 25 — warn ("due").
 *   - Day 30 — the listing is demoted in search unless renewed ("overdue").
 *   - Day 60 — a listing still not renewed is removed.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const RENEWAL_WARN_DAY = 25;
export const RENEWAL_DEMOTE_DAY = 30;
export const RENEWAL_REMOVE_DAY = 60;

export type RenewalLevel = 'ok' | 'warn' | 'danger';
export type RenewalPhase = 'not_running' | 'ok' | 'due' | 'overdue';

export interface RenewalClockInput {
  status: string;
  lastRenewedAt?: string | null;
  activatedAt?: string | null;
  createdAt: string;
  isDemoted?: boolean | null;
}

export interface RenewalClock {
  phase: RenewalPhase;
  level: RenewalLevel;
  needsRenewal: boolean;
  /**
   * Days left in the current countdown: until demotion while `ok`/`due`, until
   * removal once `overdue`. Null when the clock is not running (non-active listing).
   */
  daysLeft: number | null;
}

/** Only `active` listings age; anything else returns `not_running`. */
export function computeRenewalClock(listing: RenewalClockInput, now: number = Date.now()): RenewalClock {
  if (listing.status !== 'active') {
    return { phase: 'not_running', level: 'ok', needsRenewal: false, daysLeft: null };
  }
  const base = listing.lastRenewedAt ?? listing.activatedAt ?? listing.createdAt;
  const ts = Date.parse(base);
  // An unparseable date reads as day 0 rather than NaN (both apps' copies did this).
  const days = Number.isNaN(ts) ? 0 : Math.floor((now - ts) / DAY_MS);

  if (listing.isDemoted || days >= RENEWAL_DEMOTE_DAY) {
    return { phase: 'overdue', level: 'danger', needsRenewal: true, daysLeft: Math.max(0, RENEWAL_REMOVE_DAY - days) };
  }
  const daysLeft = Math.max(0, RENEWAL_DEMOTE_DAY - days);
  if (days >= RENEWAL_WARN_DAY) {
    return { phase: 'due', level: 'warn', needsRenewal: true, daysLeft };
  }
  return { phase: 'ok', level: 'ok', needsRenewal: false, daysLeft };
}
