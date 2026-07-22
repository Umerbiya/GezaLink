import type { MessageKey } from '@/i18n/messages';
import type { MyListing } from '@/types/listing-management';

/**
 * Renewal state for the 30/60-day listing lifecycle (CLAUDE.md §Listing Lifecycle):
 *   • Day 30 — the listing is demoted in search unless renewed.
 *   • Day 60 — a listing still not renewed is removed.
 * We warn from day 25 ("due"), and escalate to danger once demoted / past day 30
 * ("overdue"), counting down to removal.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DEMOTE_DAY = 30;
const REMOVE_DAY = 60;
const WARN_DAY = 25;

export type RenewalLevel = 'ok' | 'warn' | 'danger';

export interface RenewalState {
  level: RenewalLevel;
  /** True when the owner should be offered a "Renew" action. */
  needsRenewal: boolean;
  /** Message keys, resolved via `t()` at the render site — this is plain data, not a component. */
  titleKey: MessageKey | null;
  messageKey: MessageKey | null;
  messageParams?: Record<string, string | number>;
}

/** Days elapsed since the renewal clock (last_renewed_at, falling back to activation/creation). */
function daysSinceClock(listing: MyListing): number {
  const base = listing.lastRenewedAt ?? listing.activatedAt ?? listing.createdAt;
  const ts = Date.parse(base);
  if (Number.isNaN(ts)) return 0;
  return Math.floor((Date.now() - ts) / DAY_MS);
}

/**
 * Computes the renewal banner for a listing. Only `active` listings age; anything
 * else returns an "ok" state with no action.
 */
export function getRenewalState(listing: MyListing): RenewalState {
  if (listing.status !== 'active') {
    return { level: 'ok', needsRenewal: false, titleKey: null, messageKey: null };
  }

  const days = daysSinceClock(listing);
  const overdue = listing.isDemoted || days >= DEMOTE_DAY;

  if (overdue) {
    const daysLeft = Math.max(0, REMOVE_DAY - days);
    return {
      level: 'danger',
      needsRenewal: true,
      titleKey: 'renewal.overdueTitle',
      messageKey:
        daysLeft > 0
          ? daysLeft === 1
            ? 'renewal.overdueMessageOne'
            : 'renewal.overdueMessageOther'
          : 'renewal.overdueExpiredMessage',
      messageParams: { days: daysLeft },
    };
  }

  if (days >= WARN_DAY) {
    const daysLeft = Math.max(0, DEMOTE_DAY - days);
    return {
      level: 'warn',
      needsRenewal: true,
      titleKey: 'renewal.dueSoonTitle',
      messageKey: daysLeft === 1 ? 'renewal.dueSoonMessageOne' : 'renewal.dueSoonMessageOther',
      messageParams: { days: daysLeft },
    };
  }

  return { level: 'ok', needsRenewal: false, titleKey: null, messageKey: null };
}
