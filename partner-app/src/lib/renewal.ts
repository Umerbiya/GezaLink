import { computeRenewalClock, type RenewalLevel } from '@Gezalink/api-client';

import type { BrokerListing } from '@/types';

/**
 * The broker's renewal banner. The 30/60-day clock itself is shared with
 * marketplace-app (`computeRenewalClock` in `@Gezalink/api-client`, P1.6); this
 * only adds partner-app's English copy.
 */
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

const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

export function getRenewalState(listing: BrokerListing): RenewalState {
  const clock = computeRenewalClock({
    status: listing.status,
    lastRenewedAt: listing.last_renewed_at,
    activatedAt: listing.activated_at,
    createdAt: listing.created_at,
    isDemoted: listing.is_demoted,
  });
  const { level, needsRenewal, daysLeft } = clock;
  switch (clock.phase) {
    case 'overdue':
      return {
        level, needsRenewal, daysLeft,
        title: 'Renewal overdue',
        message:
          daysLeft && daysLeft > 0
            ? `This listing is demoted in search. Renew now or it will be removed in ${plural(daysLeft)}.`
            : 'This listing is demoted and about to be removed. Renew now to keep it live.',
      };
    case 'due':
      return {
        level, needsRenewal, daysLeft,
        title: 'Renewal due soon',
        message: `Renew within ${plural(daysLeft ?? 0)} to avoid being demoted in search.`,
      };
    default:
      return { level: 'ok', needsRenewal: false, daysLeft, title: null, message: null };
  }
}
