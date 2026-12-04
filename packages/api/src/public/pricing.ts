'use server';

import { domainFailure } from '../core/errors';
import { type ServerActionResult } from '../errors';
import { getPricing as readPricing, type Pricing } from '../modules/billing';
import { withUser } from '../rpc-core';

/**
 * The public Pricing page's read (S4.6): the plans that are on sale and the price of each period. A visitor needs no account, so it
 * runs as the guest role (`anon`), for which row security shows only active plans and prices in force.
 */
export async function getPricing(): Promise<ServerActionResult<Pricing>> {
  // permissions: n/a — the plans and their prices are public by design; the guest role sees only what row security shows everyone.
  try {
    const data = await withUser(null, (tx) => readPricing(tx));
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'getPricing');
  }
}
