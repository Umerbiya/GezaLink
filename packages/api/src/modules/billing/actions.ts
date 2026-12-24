'use server';

/**
 * `billing` — Server Action wrappers (S4.1: the Admin and Finance catalog console of the portal).
 *
 * Each action runs the service as the signed-in staff member (`runAsSessionActor`: one `withUser` transaction, the actor from
 * `current_actor()`), and the service asks the matrix: reads as `payment.confirm` (Admin and Finance), writes as `catalog.manage`,
 * `plan.manage` and `bank_account.manage` (Admin only). A refusal is `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR` or
 * `CONFLICT` with the bare code in `message` (`price_not_set`, `price_unchanged`, `plan_incomplete`, `account_number_taken`, …).
 */

import { createHash, randomUUID } from 'node:crypto';

import { revalidatePath } from 'next/cache';

import { DomainError } from '../../core/errors';
import { appError, type ServerActionResult } from '../../errors';
import { runAsSessionActor } from '../../session-actor';
import { deleteStorageObjects, putStorageObject } from '../../storage';
import { createBankAccount, listBankAccounts, updateBankAccount, type BankAccountInput } from './bank-accounts';
import { getCatalogAdmin, setPrice, setProductActive } from './catalog';
import { exportInvoicesCsv, exportRevenueCsv, getPaymentDetail, getRevenueReport, listOrders, type OrdersListInput, type RevenueInput } from './finance';
import {
  getBillingDetails,
  getCompanyProfile,
  getInvoiceDownload,
  listInvoices,
  listMyInvoices,
  saveBillingDetails,
  updateCompanyProfile,
  type BillingDetailsInput,
  type CompanyProfileInput,
  type InvoiceListInput,
} from './invoices';
import { getUserEntitlementLedger, grant, listUserEntitlements, type GrantInput } from './entitlements';
import { applyBoost, cancelBoost, getBoostPlan, listMyBoostedListingIds, openBoostOrder, type BoostKindValue } from './boosts';
import {
  cancelOrder,
  confirmPayment,
  getOrder,
  hasMyOrders,
  listFinanceQueuePage,
  listMyOrdersWithSubjects,
  refundOrder,
  rejectPayment,
  submitReceipt,
} from './orders';
import { getPaymentInstructions, MAX_RECEIPT_BYTES, RECEIPT_CONTENT_TYPES } from './payment';
import { listPlans, updatePlan, type PlanPatch } from './plans';
import {
  cancelSubscription,
  downgradeSubscription,
  getMyPlan,
  renewSubscription,
  subscribe,
  upgradeSubscription,
} from './subscriptions';

export async function getCatalogAdminAction() {
  return runAsSessionActor('getCatalogAdmin', (tx, actor) => getCatalogAdmin(tx, actor));
}

/** `amount` is a decimal string (`'1250.50'`); `effectiveFrom` an ISO instant, or omitted for now. */
export async function setPriceAction(input: { productId: string; amount: string; effectiveFrom?: string }) {
  const result = await runAsSessionActor('setPrice', (tx, actor) =>
    setPrice(tx, actor, {
      productId: input.productId,
      amount: input.amount,
      ...(input.effectiveFrom ? { effectiveFrom: new Date(input.effectiveFrom) } : {}),
    }),
  );
  if (!result.error) revalidatePath('/admin/catalog');
  return result;
}

export async function setProductActiveAction(input: { productId: string; active: boolean }) {
  const result = await runAsSessionActor('setProductActive', (tx, actor) => setProductActive(tx, actor, input));
  if (!result.error) revalidatePath('/admin/catalog');
  return result;
}

export async function listPlansAction() {
  return runAsSessionActor('listPlans', (tx, actor) => listPlans(tx, actor));
}

export async function updatePlanAction(input: { id: string; patch: PlanPatch }) {
  const result = await runAsSessionActor('updatePlan', (tx, actor) => updatePlan(tx, actor, input));
  if (!result.error) revalidatePath('/admin/plans');
  return result;
}

export async function listBankAccountsAction() {
  return runAsSessionActor('listBankAccounts', (tx, actor) => listBankAccounts(tx, actor));
}

export async function createBankAccountAction(input: BankAccountInput) {
  const result = await runAsSessionActor('createBankAccount', (tx, actor) => createBankAccount(tx, actor, input));
  if (!result.error) revalidatePath('/admin/bank-accounts');
  return result;
}

export async function updateBankAccountAction(input: { id: string; values: BankAccountInput }) {
  const result = await runAsSessionActor('updateBankAccount', (tx, actor) => updateBankAccount(tx, actor, input));
  if (!result.error) revalidatePath('/admin/bank-accounts');
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// S4.2: the Finance queue and its three doors. No portal page consumes these yet (the plan's Finance console is S4.7);
// they exist so the service is reachable from the admin surface the moment that page is built, the same way S4.1's
// `getCatalogAdminAction` shipped ahead of `/admin/catalog`.
// ---------------------------------------------------------------------------------------------------------------------

/** The console's pages: a mutation on one order can change the queue, the orders table, the invoices and the revenue. */
function revalidateFinance(): void {
  for (const p of ['/admin/payments', '/admin/orders', '/admin/invoices', '/admin/revenue']) revalidatePath(p);
}

export async function confirmPaymentAction(input: { orderId: string }) {
  const result = await runAsSessionActor('confirmPayment', (tx, actor) => confirmPayment(tx, actor, { order_id: input.orderId }));
  if (!result.error) revalidateFinance();
  return result;
}

export async function rejectPaymentAction(input: { orderId: string; reasonCode: string; note?: string }) {
  const result = await runAsSessionActor('rejectPayment', (tx, actor) =>
    rejectPayment(tx, actor, { order_id: input.orderId, reason_code: input.reasonCode, note: input.note }),
  );
  if (!result.error) revalidateFinance();
  return result;
}

export async function refundOrderAction(input: { orderId: string; note?: string }) {
  const result = await runAsSessionActor('refundOrder', (tx, actor) => refundOrder(tx, actor, { order_id: input.orderId, note: input.note }));
  if (!result.error) revalidateFinance();
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// S4.3: entitlements. The grant card on the admin user page (Admin and Finance, matrix key `entitlement.grant`).
// ---------------------------------------------------------------------------------------------------------------------

/** The user's stock and its recent history, for the grant card. */
export async function getUserEntitlementsAction(input: { userId: string }) {
  return runAsSessionActor('getUserEntitlements', async (tx, actor) => ({
    stock: await listUserEntitlements(tx, actor, input),
    ledger: await getUserEntitlementLedger(tx, actor, { userId: input.userId, limit: 30 }),
  }));
}

/** `validUntil` is an ISO instant, or omitted for stock that does not run out. */
export async function grantEntitlementAction(input: Omit<GrantInput, 'validUntil'> & { validUntil?: string | null }) {
  return runAsSessionActor('grantEntitlement', (tx, actor) =>
    grant(tx, actor, { ...input, validUntil: input.validUntil ? new Date(input.validUntil) : null }),
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// S4.4: the buyer's payment screen (`/dashboard/orders/<id>`): the instructions, the receipt, the cancel.
// ---------------------------------------------------------------------------------------------------------------------

export async function getPaymentInstructionsAction(id: string) {
  return runAsSessionActor('getPaymentInstructions', (tx, actor) => getPaymentInstructions(tx, actor, { id }));
}

const RECEIPT_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/**
 * Uploads the receipt (`FormData`: `order_id`, `file`, `payer_name`, `paid_at`, optional `payer_bank`, `bank_reference`) and attaches it.
 * The bytes go to the PRIVATE bucket under `receipts/<order>/` from the server, outside any transaction, and the server hashes them
 * itself (so the duplicate-receipt flag is not a number the browser reports, and the bucket needs no CORS rule); the row is recorded
 * after, and the object is removed again if the row is refused. The order is checked first, as the buyer's own and open to a receipt.
 */
export async function uploadReceiptAction(formData: FormData): Promise<ServerActionResult<Awaited<ReturnType<typeof submitReceipt>>>> {
  const orderId = String(formData.get('order_id') ?? '');
  const file = formData.get('file');
  const bad = (code: string) => ({ data: null, error: appError('VALIDATION_ERROR', code) }) as ServerActionResult<never>;
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !(file instanceof File) || file.size === 0) return bad('invalid_input');
  if (file.size > MAX_RECEIPT_BYTES) return bad('file_too_large');
  const ext = RECEIPT_EXT[file.type];
  if (!ext || !(RECEIPT_CONTENT_TYPES as readonly string[]).includes(file.type)) return bad('unsupported_format');

  const gate = await runAsSessionActor('uploadReceipt.check', async (tx, actor) => {
    const order = await getOrder(tx, actor, { id: orderId });
    if (!['awaiting_payment', 'payment_submitted', 'rejected'].includes(order.status)) throw new DomainError('invalid_status');
    return true;
  });
  if (gate.error) return gate as ServerActionResult<never>;

  const bytes = Buffer.from(await file.arrayBuffer());
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const key = `receipts/${orderId}/${randomUUID()}.${ext}`;
  try {
    await putStorageObject(key, bytes, file.type);
  } catch {
    return { data: null, error: appError('INTERNAL', 'upload_failed') };
  }
  const text = (name: string) => {
    const v = formData.get(name);
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  const submitted = await runAsSessionActor('uploadReceipt', (tx, actor) =>
    submitReceipt(tx, actor, {
      order_id: orderId,
      storage_key: key,
      sha256,
      payer_name: text('payer_name') ?? '',
      payer_bank: text('payer_bank'),
      paid_at: text('paid_at') ?? '',
      bank_reference: text('bank_reference'),
    }),
  );
  if (submitted.error) await deleteStorageObjects([key]).catch(() => {});
  else revalidatePath(`/dashboard/orders/${orderId}`);
  return submitted;
}

export async function cancelOrderAction(id: string) {
  const result = await runAsSessionActor('cancelOrder', (tx, actor) => cancelOrder(tx, actor, { order_id: id }));
  if (!result.error) revalidatePath(`/dashboard/orders/${id}`);
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// S4.5: the "Boost this listing" sheet. Every action runs as the signed-in lister; the service asks the matrix (`listing.boost`,
// `listing.boost_cancel`) against the listing's owner, and the SQL doors check it again.
// ---------------------------------------------------------------------------------------------------------------------

export async function listMyBoostedListingIdsAction() {
  return runAsSessionActor('listMyBoostedListingIds', listMyBoostedListingIds);
}

export async function getBoostPlanAction(listingId: string) {
  return runAsSessionActor('getBoostPlan', (tx, actor) => getBoostPlan(tx, actor, { listing_id: listingId }));
}

export async function applyBoostAction(input: { listingId: string; kind: BoostKindValue; durationDays?: number | null }) {
  const result = await runAsSessionActor('applyBoost', (tx, actor) =>
    applyBoost(tx, actor, { listing_id: input.listingId, kind: input.kind, duration_days: input.durationDays ?? null }),
  );
  if (!result.error) revalidatePath('/dashboard');
  return result;
}

export async function buyBoostAction(input: { listingId: string; productId: string }) {
  return runAsSessionActor('buyBoost', (tx, actor) => openBoostOrder(tx, actor, { listing_id: input.listingId, product_id: input.productId }));
}

export async function cancelBoostAction(boostId: string) {
  const result = await runAsSessionActor('cancelBoost', (tx, actor) => cancelBoost(tx, actor, { boost_id: boostId }));
  if (!result.error) revalidatePath('/dashboard');
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// S4.6: the subscriber's own plan. Everything runs as the signed-in user; the service asks `order.create` (to buy) and
// `subscription.manage` (own) and returns bare codes (`subscription_already_active`, `plan_not_allowed_for_account`, ...).
// ---------------------------------------------------------------------------------------------------------------------

export async function getMyPlanAction() {
  return runAsSessionActor('getMyPlan', (tx, actor) => getMyPlan(tx, actor));
}

export async function subscribeAction(input: { planId: string; billingPeriod: 'monthly' | 'yearly' }) {
  const result = await runAsSessionActor('subscribe', (tx, actor) =>
    subscribe(tx, actor, { plan_id: input.planId, billing_period: input.billingPeriod }),
  );
  if (!result.error) revalidatePath('/dashboard/plan');
  return result;
}

export async function renewSubscriptionAction() {
  const result = await runAsSessionActor('renewSubscription', (tx, actor) => renewSubscription(tx, actor));
  if (!result.error) revalidatePath('/dashboard/plan');
  return result;
}

export async function upgradeSubscriptionAction(input: { planId: string }) {
  const result = await runAsSessionActor('upgradeSubscription', (tx, actor) => upgradeSubscription(tx, actor, { plan_id: input.planId }));
  if (!result.error) revalidatePath('/dashboard/plan');
  return result;
}

/** `planId: null` takes a waiting downgrade back. */
export async function downgradeSubscriptionAction(input: { planId: string | null }) {
  const result = await runAsSessionActor('downgradeSubscription', (tx, actor) =>
    downgradeSubscription(tx, actor, { plan_id: input.planId }),
  );
  if (!result.error) revalidatePath('/dashboard/plan');
  return result;
}

/** `cancel: false` takes a cancellation back. */
export async function cancelSubscriptionAction(input: { cancel: boolean }) {
  const result = await runAsSessionActor('cancelSubscription', (tx, actor) => cancelSubscription(tx, actor, input));
  if (!result.error) revalidatePath('/dashboard/plan');
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// S4.7: the Finance console (payments, orders, invoices, revenue) and the buyer's invoices. Reads as Admin or Finance
// (`payment.confirm`, `report.revenue`); the buyer's own (`invoice.read`, `own`).
// ---------------------------------------------------------------------------------------------------------------------

export async function getPaymentsQueueAction(input: { limit?: number; offset?: number } = {}) {
  return runAsSessionActor('getPaymentsQueue', (tx, actor) => listFinanceQueuePage(tx, actor, { ...input, status: 'payment_submitted' }));
}

export async function getPaymentDetailAction(orderId: string) {
  return runAsSessionActor('getPaymentDetail', (tx, actor) => getPaymentDetail(tx, actor, { order_id: orderId }));
}

export async function listOrdersAction(input: OrdersListInput = {}) {
  return runAsSessionActor('listOrders', (tx, actor) => listOrders(tx, actor, input));
}

export async function listInvoicesAction(input: InvoiceListInput = {}) {
  return runAsSessionActor('listInvoices', (tx, actor) => listInvoices(tx, actor, input));
}

export async function getRevenueReportAction(input: RevenueInput = {}) {
  return runAsSessionActor('getRevenueReport', (tx, actor) => getRevenueReport(tx, actor, input));
}

export async function exportRevenueCsvAction(input: RevenueInput = {}) {
  return runAsSessionActor('exportRevenueCsv', (tx, actor) => exportRevenueCsv(tx, actor, input));
}

export async function exportInvoicesCsvAction(input: { from?: string; to?: string; q?: string } = {}) {
  return runAsSessionActor('exportInvoicesCsv', (tx, actor) => exportInvoicesCsv(tx, actor, input));
}

export async function getCompanyProfileAction() {
  return runAsSessionActor('getCompanyProfile', (tx, actor) => getCompanyProfile(tx, actor));
}

export async function updateCompanyProfileAction(input: CompanyProfileInput) {
  const result = await runAsSessionActor('updateCompanyProfile', (tx, actor) => updateCompanyProfile(tx, actor, input));
  if (!result.error) revalidatePath('/admin/invoices');
  return result;
}

/** The buyer's orders (their own rows), each with what it is for and its invoice (dec-23 4.1). */
export async function listMyOrdersAction() {
  return runAsSessionActor('listMyOrders', (tx, actor) => listMyOrdersWithSubjects(tx, actor));
}

/** Whether the buyer has any order: what keeps Orders and Invoices open while billing is off. */
export async function hasMyOrdersAction() {
  return runAsSessionActor('hasMyOrders', (tx, actor) => hasMyOrders(tx, actor));
}

/** The buyer's invoices (their own rows). */
export async function listMyInvoicesAction() {
  return runAsSessionActor('listMyInvoices', (tx, actor) => listMyInvoices(tx, actor));
}

/** A five-minute link to an invoice's PDF: the buyer's own, or any invoice for Admin and Finance. */
export async function getInvoiceDownloadAction(input: { id: string; locale: string }) {
  return runAsSessionActor('getInvoiceDownload', (tx, actor) => getInvoiceDownload(tx, actor, input));
}

export async function getBillingDetailsAction() {
  return runAsSessionActor('getBillingDetails', (tx, actor) => getBillingDetails(tx, actor));
}

export async function saveBillingDetailsAction(input: BillingDetailsInput) {
  const result = await runAsSessionActor('saveBillingDetails', (tx, actor) => saveBillingDetails(tx, actor, input));
  if (!result.error) revalidatePath('/dashboard/invoices');
  return result;
}
