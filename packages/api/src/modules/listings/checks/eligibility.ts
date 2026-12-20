/**
 * Auto-publish eligibility and the spot-check sampler (decision D14, spec §2).
 *
 * A listing skips the moderator queue when ALL of these hold:
 *   1. no check failed and at most one warned;
 *   2. the owner has an active subscription OR a trust badge (Verified Owner / Verified Agency);
 *   3. the owner has had no listing taken down (`removed`) in the last 90 days;
 *   4. the listing has no video (video audit, dec-20): the six checks cannot look at a video, so a person has to.
 *
 * `autoPublishEligibility` is the whole rule as a pure function, so the truth table is a unit test. Conditions 1 and 3 are also
 * enforced in SQL by `_auto_publish_listing` (the second wall); condition 2 is only here, because its inputs (the badge
 * derivation of S3.4, the subscription of S4.6) are not in SQL yet.
 *
 * Auto-published listings are sampled into the spot-check queue at `system_configuration.spot_check_rate` (default 20 %).
 */

import type { Tx } from '../../../core/tx';
import * as billing from '../../billing';
import * as identity from '../../identity';
import type { CheckStatus } from './types';
import { CHECK_NAMES } from './types';

export const MAX_WARNINGS = 1;
export const REMOVAL_LOOKBACK_DAYS = 90;

export type IneligibleReason = 'checks_incomplete' | 'check_failed' | 'too_many_warnings' | 'no_trust' | 'recent_removal' | 'has_video';

export interface EligibilityInput {
  results: ReadonlyArray<{ status: CheckStatus }>;
  hasTrustBadge: boolean;
  hasActiveSubscription: boolean;
  /** Listings of this owner taken down in the last 90 days. */
  removalsInLookback: number;
  /** The listing has a video (uploaded or still uploading): no check reads one, so it waits for a moderator. */
  hasVideo?: boolean;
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
  if (input.hasVideo) reasons.push('has_video');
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
  const since = new Date(now.getTime() - REMOVAL_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  // S3.4: the badge comes from the one derivation (`identity.hasTrustBadge`, SQL `_profile_trust_badges`): an approved,
  // unexpired identity check is Verified Owner and a licence is Verified Agency. It is the same answer `mobile_listings` serves.
  const [badge, removals, subscribed] = await Promise.all([
    identity.hasTrustBadge(tx, ownerId),
    tx.listing.count({ where: { owner_id: ownerId, status: 'removed', updated_at: { gt: since } } }),
    billing.hasActiveSubscription(tx, ownerId),
  ]);
  return { hasTrustBadge: badge, hasActiveSubscription: subscribed, removalsInLookback: removals };
}
