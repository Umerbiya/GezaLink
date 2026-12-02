'use server';

/**
 * `billing` — Server Action wrappers (S4.1: the Admin and Finance catalog console of the portal).
 *
 * Each action runs the service as the signed-in staff member (`runAsSessionActor`: one `withUser` transaction, the actor from
 * `current_actor()`), and the service asks the matrix: reads as `payment.confirm` (Admin and Finance), writes as `catalog.manage`,
 * `plan.manage` and `bank_account.manage` (Admin only). A refusal is `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR` or
 * `CONFLICT` with the bare code in `message` (`price_not_set`, `price_unchanged`, `plan_incomplete`, `account_number_taken`, …).
 */

import { revalidatePath } from 'next/cache';

import { runAsSessionActor } from '../../session-actor';
import { createBankAccount, listBankAccounts, updateBankAccount, type BankAccountInput } from './bank-accounts';
import { getCatalogAdmin, setPrice, setProductActive } from './catalog';
import { listPlans, updatePlan, type PlanPatch } from './plans';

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
