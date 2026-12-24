import 'server-only';

import { cache } from 'react';
import { hasMyOrdersAction } from '@Gezalink/api/modules/billing/actions';
import { withBillingRecords } from '@/lib/account-links';
import { getFlags } from '@/lib/flags';

/**
 * The caller's flags plus `billing_records`: are Orders and Invoices open to them? The orders are only looked up while `v2_billing` is
 * off. The pages and the links to them both ask here.
 */
export const getAccountFlags = cache(async (): Promise<Record<string, boolean>> => {
  const flags = await getFlags();
  const hasOrders = !flags.v2_billing && (await hasMyOrdersAction()).data === true;
  return withBillingRecords(flags, hasOrders);
});
