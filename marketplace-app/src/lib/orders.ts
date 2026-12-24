/**
 * The vocabulary of a member's orders (dec-23 5.2), the same rules as the portal's `apps/portal/lib/orders.ts`: what an order buys, and
 * the order of the list. Pure.
 */

import type { MessageKey } from '@/i18n/messages';

export type OrderSubject = 'posting' | 'boost' | 'plan';

/** What is being bought, read from the order's lines. Every order buys one kind of thing. */
export function orderSubject(items: readonly { product_kind: string }[]): OrderSubject {
  const kind = items[0]?.product_kind ?? '';
  if (kind === 'subscription') return 'plan';
  return kind.startsWith('boost_') ? 'boost' : 'posting';
}

/** What needs the buyer first, then what is being checked, then everything settled. */
const RANK: Record<string, number> = { awaiting_payment: 0, rejected: 0, payment_submitted: 1 };

/** Unpaid orders first, newest first within each group. */
export function sortOrders<T extends { status: string; created_at: string }>(orders: readonly T[]): T[] {
  const rank = (o: T) => RANK[o.status] ?? 2;
  return [...orders].sort((a, b) => rank(a) - rank(b) || b.created_at.localeCompare(a.created_at));
}

/** The payment screen's heading: a posting fee, or what else was bought. */
export const orderTitleKey = (subject: OrderSubject): MessageKey =>
  subject === 'plan' ? 'orders.titlePlan' : subject === 'boost' ? 'orders.titleBoost' : 'orders.title';

/** The statuses whose words mention the listing, so a plan or boost order needs its own. */
const OWN_WORDS = new Set(['confirmed', 'rejected', 'expired', 'cancelled']);

export function orderBodyKey(subject: OrderSubject, status: string): MessageKey {
  const suffix = subject === 'posting' || !OWN_WORDS.has(status) ? '' : subject === 'plan' ? 'Plan' : 'Boost';
  return `orders.status.${status}.body${suffix}` as MessageKey;
}
