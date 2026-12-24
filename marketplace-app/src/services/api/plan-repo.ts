import type { ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/**
 * Plans and invoices (S6.4): the pricing sheet, the caller's plan, the five doors on it, and their invoices. Every call is a contract-first
 * endpoint (`packages/core-sdk/src/contracts/billing.ts`); a failure is the client's `{ message }` error with the bare code, shown through
 * `planErrorMessage`. A plan is paid like any order: the order these calls open is paid on `/orders/<id>`.
 */

export type Pricing = ContractOutputs['billing.getPricing'];
export type PricingPlan = Pricing['plans'][number];
export type MyPlan = ContractOutputs['billing.getMyPlan'];
export type PlanOrderView = ContractOutputs['billing.subscribe'];
export type InvoiceItem = ContractOutputs['billing.listMyInvoices']['items'][number];
export type BillingPeriod = 'monthly' | 'yearly';

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const fetchPricing = async (): Promise<Pricing> => unwrap(await apiClient.contract('billing.getPricing', {}));
export const fetchMyPlan = async (): Promise<MyPlan> => unwrap(await apiClient.contract('billing.getMyPlan', {}));

export const subscribeToPlan = async (planId: string, period: BillingPeriod): Promise<PlanOrderView> =>
  unwrap(await apiClient.contract('billing.subscribe', { plan_id: planId, billing_period: period }));
export const renewPlan = async (): Promise<PlanOrderView> => unwrap(await apiClient.contract('billing.renewPlan', {}));
export const upgradePlan = async (planId: string): Promise<PlanOrderView> => unwrap(await apiClient.contract('billing.upgradePlan', { plan_id: planId }));
export const downgradePlan = async (planId: string | null) => unwrap(await apiClient.contract('billing.downgradePlan', { plan_id: planId }));
export const cancelPlan = async (cancel: boolean) => unwrap(await apiClient.contract('billing.cancelPlan', { cancel }));

export const fetchInvoices = async (): Promise<InvoiceItem[]> => unwrap(await apiClient.contract('billing.listMyInvoices', {})).items;
export type BillingDetails = ContractOutputs['billing.getBillingDetails'];
export const fetchBillingDetails = async (): Promise<BillingDetails> => unwrap(await apiClient.contract('billing.getBillingDetails', {}));
export const saveBillingDetails = async (details: BillingDetails): Promise<BillingDetails> => unwrap(await apiClient.contract('billing.saveBillingDetails', details));

export const fetchInvoiceLink = async (id: string, locale: 'en' | 'am') => unwrap(await apiClient.contract('billing.getInvoiceDownload', { id, locale }));
