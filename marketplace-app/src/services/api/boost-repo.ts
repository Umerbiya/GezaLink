import type { ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * Boosts (S4.5): the sheet's plan, spending stock, buying, cancelling. Every call is a contract-first endpoint
 * (`packages/core-sdk/src/contracts/billing.ts`); a failure is the client's `{ message }` error with the bare code, shown through
 * `listingErrorMessage`.
 */

export type BoostPlan = ContractOutputs['billing.getBoostPlan'];
export type AppliedBoost = ContractOutputs['billing.applyBoost'];
export type OrderView = ContractOutputs['billing.buyBoost'];

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const fetchBoostPlan = async (listingId: string): Promise<BoostPlan> => unwrap(await apiClient.contract('billing.getBoostPlan', { id: listingId }));

export const applyBoost = async (listingId: string, kind: 'premium' | 'featured' | 'refresh', durationDays: number | null): Promise<AppliedBoost> =>
  unwrap(await apiClient.contract('billing.applyBoost', { id: listingId, kind, duration_days: durationDays }));

export const buyBoost = async (listingId: string, productId: string): Promise<OrderView> =>
  unwrap(await apiClient.contract('billing.buyBoost', { id: listingId, product_id: productId }));

export const cancelBoost = async (boostId: string) => unwrap(await apiClient.contract('billing.cancelBoost', { id: boostId }));
