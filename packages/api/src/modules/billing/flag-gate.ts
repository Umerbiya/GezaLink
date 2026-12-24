/**
 * `billing` — the release flags in front of every paid action (dec-8 M6, GAP-003).
 *
 * `v2_billing` is the kill switch: with it off nothing can be bought, on web, in the app or over the API. Every purchase ends in
 * `checkout` (the posting fee, a boost, a subscription start, renewal or upgrade), so the one check lives there; the two narrower
 * flags (`v2_boosts`, `v2_subscriptions`) are asked first by their own entry points, and so is spending a boost credit
 * (`applyBoost`, which opens no order). The flag is evaluated for the caller, so an audience (staff first, a percentage) works.
 *
 * What stays open with the flag off, on purpose: reads, the receipt upload and cancel of an order that already exists (money
 * may already have been sent), Finance's payments, orders, invoices and revenue screens, a refund, and a subscriber's
 * downgrade or cancel. None of those is a new purchase.
 *
 * The same switches decide what is priced: the plan list, the boost sheet's options and the posting-fee list ask `isBillingOpen` and
 * come back empty, so nothing that cannot be bought is quoted.
 *
 * A flag check never replaces `assertCan`: callers authorize first, then ask here.
 */

import { DomainError } from '../../core/errors';
import type { Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { isEnabled, type FlagActor } from '../admin/flags';

/** The flags that narrow `v2_billing` to one product family. */
export type BillingNarrowFlag = 'v2_boosts' | 'v2_subscriptions';

/** Is `v2_billing` (and `narrow`, when given) on for `actor`? `null` is a guest. For a read that leaves paid things out. */
export async function isBillingOpen(tx: Tx, actor: FlagActor | null, narrow?: BillingNarrowFlag): Promise<boolean> {
  // permissions: n/a — a release flag, not an authorization.
  if (narrow && !(await isEnabled(narrow, actor, tx))) return false;
  return isEnabled('v2_billing', actor, tx);
}

/**
 * Throws `DomainError('feature_disabled')` unless `v2_billing` (and `narrow`, when given) is on for `actor`.
 * An absent or malformed flag row is OFF (the evaluator fails closed), so an environment that never seeded the rows sells nothing.
 */
export async function assertBillingOpen(tx: Tx, actor: Pick<Actor, 'id' | 'role'>, narrow?: BillingNarrowFlag): Promise<void> {
  // permissions: n/a — a release flag, not an authorization; every caller has already run `assertCan`.
  if (!(await isBillingOpen(tx, actor, narrow))) throw new DomainError('feature_disabled');
}
