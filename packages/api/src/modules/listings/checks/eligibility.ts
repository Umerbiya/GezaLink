/**
 * Auto-publish eligibility and the spot-check sampler (decision D14, spec §2).
 *
 * A listing skips the moderator queue when ALL of these hold:
 *   1. no check failed and at most one warned;
 *   2. the owner has an active subscription OR a trust badge (Verified Owner / Verified Agency);
 *   3. the owner has had no listing taken down (`removed`) in the last 90 days.
 *
 * `autoPublishEligibility` is the whole rule as a pure function, so the truth table is a unit test. Conditions 1 and 3 are also
 * enforced in SQL by `_auto_publish_listing` (the second wall); condition 2 is only here, because its inputs (the badge
 * derivation of S3.4, the subscription of S4.6) are not in SQL yet.
 *
 * Auto-published listings are sampled into the spot-check queue at `system_configuration.spot_check_rate` (default 20 %).
 */

import type { Tx } from '../../../core/tx';
import * as billing from '../../billing';
import type { CheckStatus } from './types';
import { CHECK_NAMES } from './types';

export const MAX_WARNINGS = 1;
export const REMOVAL_LOOKBACK_DAYS = 90;

export type IneligibleReason = 'checks_incomplete' | 'check_failed' | 'too_many_warnings' | 'no_trust' | 'recent_removal';

export interface EligibilityInput {
  results: ReadonlyArray<{ status: CheckStatus }>;
  hasTrustBadge: boolean;
  hasActiveSubscription: boolean;
  /** Listings of this owner taken down in the last 90 days. */
  removalsInLookback: number;
}

export interface Eligibility {
  eligible: boolean;
  reasons: IneligibleReason[];
}

export function autoPublishEligibility(input: EligibilityInput): Eligibility {
  const reasons: IneligibleReason[] = [];
  if (input.results.length !== CHECK_NAMES.length) reasons.push('checks_incomplete');
  if (input.results.some((r) => r.status === 'fail')) reasons.push('check_failed');
  if (input.results.filter((r) => r.status === 'warn').length > MAX_WARNINGS) reasons.push('too_many_warnings');
  if (!input.hasTrustBadge && !input.hasActiveSubscription) reasons.push('no_trust');
  if (input.removalsInLookback > 0) reasons.push('recent_removal');
  return { eligible: reasons.length === 0, reasons };
}

/**
 * Whether an auto-published listing goes into the spot-check queue. `random` is a draw in [0, 1): a rate of 0 never samples
 * and a rate of 1 always does, whatever the draw. Injectable so the tests need no luck.
 */
export function shouldSpotCheck(rate: number, random: number = Math.random()): boolean {
  if (!(rate > 0)) return false;
  return random < Math.min(rate, 1);
}

/** The owner-side facts condition 2 and 3 need. Runs as the lister: their own verifications and listings are readable. */
export async function loadOwnerStanding(
  tx: Tx,
  ownerId: string,
  now: Date = new Date(),
): Promise<Pick<EligibilityInput, 'hasTrustBadge' | 'hasActiveSubscription' | 'removalsInLookback'>> {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const since = new Date(now.getTime() - REMOVAL_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  // The same derivation as `mobile_listings.trust_badges` (S2.4): an approved identity check is Verified Owner, an approved
  // business licence is Verified Agency, and an expired one no longer counts. S3.4's badges.ts becomes the one place.
  const [badges, removals, subscribed] = await Promise.all([
    tx.verification.count({
      where: {
        profile_id: ownerId,
        kind: { in: ['identity', 'business_license'] },
        status: 'approved',
        OR: [{ expires_on: null }, { expires_on: { gte: today } }],
      },
    }),
    tx.listing.count({ where: { owner_id: ownerId, status: 'removed', updated_at: { gt: since } } }),
    billing.hasActiveSubscription(tx, ownerId),
  ]);
  return { hasTrustBadge: badges > 0, hasActiveSubscription: subscribed, removalsInLookback: removals };
}
