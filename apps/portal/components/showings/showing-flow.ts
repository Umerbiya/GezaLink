import type { ExecutorCandidate } from '@Gezalink/api/domain/showings';

/**
 * The booking flow's executor picker, as pure data (stage-3.md Phase 3.4, D6).
 * Order is the order a booker should consider them in: themselves first ("I'll
 * attend"), then the cascade's default delegate, then everyone else by tier.
 */

export const EXECUTOR_KIND_LABEL: Record<string, string> = {
  current_advisor: 'Requirement advisor',
  premium_broker: 'Premium broker',
  subcity_admin: 'SubCity admin',
  city_admin: 'City admin',
  cover_advisor: 'Cover advisor',
};

export function sortExecutors(list: readonly ExecutorCandidate[]): ExecutorCandidate[] {
  const rank = (c: ExecutorCandidate) => (c.isSelf ? 0 : c.isDefault ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.tier - b.tier || a.name.localeCompare(b.name));
}
