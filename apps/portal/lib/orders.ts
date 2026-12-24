/**
 * The vocabulary of a member's orders (dec-23 4.1, 4.3), as pure functions: what an order buys, and the order of the list. No React,
 * no I/O, so the orders list and the payment page agree.
 */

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
