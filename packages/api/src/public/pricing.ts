'use server';

import { getServerSession } from '../auth';
import { domainFailure } from '../core/errors';
import { type ServerActionResult } from '../errors';
import { getPricing as readPricing, type Pricing } from '../modules/billing';
import { withUser } from '../rpc-core';

/**
 * The public Pricing page's read (S4.6): the plans that are on sale and the price of each period. A visitor needs no account; a signed-in
 * caller is passed on only so the billing flags are evaluated for them (a flag may be on for an audience). The service reads active plans
 * and prices in force only.
 */
export async function getPricing(): Promise<ServerActionResult<Pricing>> {
  // permissions: n/a — the plans and their prices are public by design; the guest role sees only what row security shows everyone.
  try {
    const { data: session } = await getServerSession();
    const user = session.user;
    const data = await withUser(user ? { id: user.id, email: user.email } : null, (tx) => readPricing(tx, user?.id));
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'getPricing');
  }
}
