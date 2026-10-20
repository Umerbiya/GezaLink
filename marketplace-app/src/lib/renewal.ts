import { computeRenewalClock, type RenewalLevel } from '@Gezalink/api-client';

import type { MessageKey } from '@/i18n/messages';
import type { MyListing } from '@/types/listing-management';

/**
 * The owner's renewal banner. The 30/60-day clock itself is shared with
 * partner-app (`computeRenewalClock` in `@Gezalink/api-client`, P1.6); this only
 * maps it to marketplace-app's i18n keys.
 */
export interface RenewalState {
  level: RenewalLevel;
  /** True when the owner should be offered a "Renew" action. */
  needsRenewal: boolean;
  /** Message keys, resolved via `t()` at the render site — this is plain data, not a component. */
  titleKey: MessageKey | null;
  messageKey: MessageKey | null;
  messageParams?: Record<string, string | number>;
}

export function getRenewalState(listing: MyListing): RenewalState {
  const clock = computeRenewalClock({
    status: listing.status,
    lastRenewedAt: listing.lastRenewedAt,
    activatedAt: listing.activatedAt,
    createdAt: listing.createdAt,
    isDemoted: listing.isDemoted,
  });
  const days = clock.daysLeft ?? 0;
  switch (clock.phase) {
    case 'overdue':
      return {
        level: clock.level,
        needsRenewal: true,
        titleKey: 'renewal.overdueTitle',
        messageKey: days > 0 ? (days === 1 ? 'renewal.overdueMessageOne' : 'renewal.overdueMessageOther') : 'renewal.overdueExpiredMessage',
        messageParams: { days },
      };
    case 'due':
      return {
        level: clock.level,
        needsRenewal: true,
        titleKey: 'renewal.dueSoonTitle',
        messageKey: days === 1 ? 'renewal.dueSoonMessageOne' : 'renewal.dueSoonMessageOther',
        messageParams: { days },
      };
    default:
      return { level: 'ok', needsRenewal: false, titleKey: null, messageKey: null };
  }
}
