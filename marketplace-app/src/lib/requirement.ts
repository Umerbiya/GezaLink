import type { BadgeTone } from '@/components/ui/badge';
import type { MessageKey } from '@/i18n/messages';
import { formatAmount } from '@/lib/format';
import type { Requirement, RequirementStatus } from '@/types/requirement';

/** Same shape as `useTranslation().t` — injected so these helpers stay plain, testable data. */
export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/** Still being worked on: the customer can cancel it and it can still gain offers and viewings. */
export function isRequirementOpen(status: RequirementStatus): boolean {
  return status === 'new' || status === 'qualifying' || status === 'active' || status === 'paused';
}

export function requirementStatusTone(status: RequirementStatus): BadgeTone {
  switch (status) {
    case 'active':
      return 'brand';
    case 'new':
    case 'qualifying':
      return 'gold';
    default:
      return 'neutral';
  }
}

/** Copy keys for a status badge and its one-line explanation. */
export function requirementStatusKeys(status: RequirementStatus): { label: MessageKey; hint: MessageKey } {
  switch (status) {
    case 'new':
      return { label: 'requests.status.new', hint: 'requests.status.new.hint' };
    case 'qualifying':
      return { label: 'requests.status.qualifying', hint: 'requests.status.qualifying.hint' };
    case 'active':
      return { label: 'requests.status.active', hint: 'requests.status.active.hint' };
    case 'paused':
      return { label: 'requests.status.paused', hint: 'requests.status.paused.hint' };
    case 'fulfilled':
      return { label: 'requests.status.fulfilled', hint: 'requests.status.fulfilled.hint' };
    case 'cancelled':
      return { label: 'requests.status.cancelled', hint: 'requests.status.cancelled.hint' };
    case 'expired':
      return { label: 'requests.status.expired', hint: 'requests.status.expired.hint' };
  }
}

/** Open requests first, each group newest-activity first; the server already orders by recency. */
export function sortRequirements(list: readonly Requirement[]): Requirement[] {
  const open = list.filter((r) => isRequirementOpen(r.status));
  const closed = list.filter((r) => !isRequirementOpen(r.status));
  return [...open, ...closed];
}

export interface RequirementSummary {
  /** "Looking to rent" — always present. */
  headline: string;
  /** "in Bole, Kirkos" / "3+ beds" / "Budget 20,000–40,000 ETB", in that order, when known. */
  details: string[];
}

/** The one-glance description of what the customer is after, built only from what is known. */
export function summarizeRequirement(r: Requirement, t: Translate): RequirementSummary {
  const headline = t(
    r.purpose === 'rent' ? 'requests.looking.rent' : r.purpose === 'sale' ? 'requests.looking.sale' : 'requests.looking.any',
  );
  const details: string[] = [];
  if (r.areas.length > 0) {
    details.push(t('requests.in', { areas: r.areas.map((a) => a.name).join(', ') }));
  } else if (r.cityName) {
    details.push(t('requests.in', { areas: r.cityName }));
  }
  if (r.bedroomsMin != null && r.bedroomsMin > 0) details.push(t('requests.beds', { count: r.bedroomsMin }));
  const min = r.budgetMin != null ? formatAmount(r.budgetMin) : null;
  const max = r.budgetMax != null ? formatAmount(r.budgetMax) : null;
  if (min && max) details.push(t('requests.budget', { range: min === max ? min : `${min}–${max}` }));
  else if (max) details.push(t('requests.budgetUpTo', { amount: max }));
  else if (min) details.push(t('requests.budgetFrom', { amount: min }));
  return { headline, details };
}

/** "2 viewings" / "1 offer" / "3 saved places" chips — only the non-zero ones. */
export function requirementCounts(
  r: Requirement,
  t: Translate,
): { key: 'showings' | 'offers' | 'shortlist'; label: string }[] {
  const plural = (n: number, one: MessageKey, other: MessageKey) => t(n === 1 ? one : other, { count: n });
  const out: { key: 'showings' | 'offers' | 'shortlist'; label: string }[] = [];
  if (r.totalShowings > 0) {
    out.push({ key: 'showings', label: plural(r.totalShowings, 'requests.count.showingOne', 'requests.count.showingOther') });
  }
  if (r.totalOffers > 0) {
    out.push({ key: 'offers', label: plural(r.totalOffers, 'requests.count.offerOne', 'requests.count.offerOther') });
  }
  if (r.shortlistedListings > 0) {
    out.push({
      key: 'shortlist',
      label: plural(r.shortlistedListings, 'requests.count.shortlistOne', 'requests.count.shortlistOther'),
    });
  }
  return out;
}
