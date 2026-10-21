'use server';

import { prisma, type CompanyPaymentAccountKind } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { ok, err, type ServerActionResult, maybeErrorMessage } from './errors';
import { getMyProfile } from './profile';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';

/**
 * Company Payment Accounts — the bank/wallet accounts a rep shows the
 * buyer/tenant at Deal Closure (pr.md payment step). City-scoped: each
 * city's finance operation has its own bank branches and wallet numbers.
 * Managed by super_admin; read by super_admin/city_admin/subcity_admin
 * (the roles that can close a deal from the portal), each forced to their
 * own assigned city unless they're super_admin.
 */

export interface CompanyPaymentAccountRow {
  id: string;
  city_id: string;
  kind: CompanyPaymentAccountKind;
  provider_name: string;
  account_name: string;
  account_number: string;
  is_active: boolean;
  sort_order: number;
}

/** `payment_account.manage` (Super Admin). Throws the codes the callers map. */
async function authorizePaymentAccountAdmin() {
  const auth = await authorizeFor('payment_account.manage');
  if (auth.error) throw new Error(auth.error.code === 'UNAUTHORIZED' ? 'UNAUTHENTICATED' : 'FORBIDDEN');
  return auth.data;
}

/**
 * Resolves the effective city scope for the reading actor.
 * - super_admin: whatever cityId was requested (null = every city).
 * - city_admin / subcity_admin: always forced to their own assigned city.
 * Returns `undefined` city scope to mean "unauthorized".
 */
async function resolveReadScope(requestedCityId: string | null | undefined) {
  const { data: actor } = await getMyProfile();
  if (!actor) return { actor: null, cityId: undefined as string | null | undefined };

  if (actor.role === 'super_admin') {
    return { actor, cityId: requestedCityId ?? null };
  }
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    return { actor, cityId: ca?.assigned_city_id ?? null };
  }
  if (actor.role === 'subcity_admin') {
    const sca = await prisma.subCityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city: { select: { city_id: true } } },
    });
    return { actor, cityId: sca?.assigned_sub_city?.city_id ?? null };
  }
  // Premium Brokers have no fixed city assignment — they may only read the
  // specific city the caller asks for (the app resolves this from the
  // listing being closed), never "all cities".
  if (actor.role === 'local_broker') {
    return { actor, cityId: requestedCityId ?? null };
  }
  return { actor, cityId: undefined };
}

export async function getCompanyPaymentAccounts(
  cityId?: string | null,
  opts?: { activeOnly?: boolean },
): Promise<ServerActionResult<CompanyPaymentAccountRow[]>> {
  const { actor, cityId: scopedCityId } = await resolveReadScope(cityId);
  if (!actor || scopedCityId === undefined) return err('UNAUTHORIZED', 'Unauthorized');
  if (scopedCityId === null && actor.role !== 'super_admin') return err('NO_CITY_ASSIGNMENT', 'You are not assigned to a city.');

  const rows = await prisma.companyPaymentAccount.findMany({
    where: {
      ...(scopedCityId ? { city_id: scopedCityId } : {}),
      ...(opts?.activeOnly ? { is_active: true } : {}),
    },
    orderBy: [{ kind: 'asc' }, { sort_order: 'asc' }],
  });
  return ok(rows.map((r) => ({
    id: r.id,
    city_id: r.city_id,
    kind: r.kind,
    provider_name: r.provider_name,
    account_name: r.account_name,
    account_number: r.account_number,
    is_active: r.is_active,
    sort_order: r.sort_order,
  })));
}

export interface CompanyPaymentAccountInput {
  city_id: string;
  kind: CompanyPaymentAccountKind;
  provider_name: string;
  account_name: string;
  account_number: string;
  sort_order?: number;
}

function validateInput(input: CompanyPaymentAccountInput): string | null {
  if (!input.city_id?.trim()) return 'A city is required.';
  if (input.kind !== 'bank' && input.kind !== 'wallet') return 'Account kind must be bank or wallet.';
  if (!input.provider_name?.trim()) return 'Provider name (bank or wallet name) is required.';
  if (!input.account_name?.trim()) return 'Account name is required.';
  if (!input.account_number?.trim()) return 'Account number is required.';
  return null;
}

export async function createCompanyPaymentAccount(
  input: CompanyPaymentAccountInput,
): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizePaymentAccountAdmin();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage payment accounts.');
  }
  const validationError = validateInput(input);
  if (validationError) return err('VALIDATION_ERROR', validationError);

  const city = await prisma.city.findUnique({ where: { id: input.city_id } });
  if (!city) return err('NOT_FOUND', 'City not found.');

  const row = await prisma.companyPaymentAccount.create({
    data: {
      city_id: input.city_id,
      kind: input.kind,
      provider_name: input.provider_name.trim(),
      account_name: input.account_name.trim(),
      account_number: input.account_number.trim(),
      sort_order: input.sort_order ?? 0,
    },
  });
  revalidatePath('/admin/system-config/payment-accounts');
  return ok({ id: row.id });
}

export async function updateCompanyPaymentAccount(
  id: string,
  input: CompanyPaymentAccountInput,
): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizePaymentAccountAdmin();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage payment accounts.');
  }
  const validationError = validateInput(input);
  if (validationError) return err('VALIDATION_ERROR', validationError);

  const existing = await prisma.companyPaymentAccount.findUnique({ where: { id } });
  if (!existing) return err('NOT_FOUND', 'Payment account not found.');

  const city = await prisma.city.findUnique({ where: { id: input.city_id } });
  if (!city) return err('NOT_FOUND', 'City not found.');

  await prisma.companyPaymentAccount.update({
    where: { id },
    data: {
      city_id: input.city_id,
      kind: input.kind,
      provider_name: input.provider_name.trim(),
      account_name: input.account_name.trim(),
      account_number: input.account_number.trim(),
      sort_order: input.sort_order ?? existing.sort_order,
    },
  });
  revalidatePath('/admin/system-config/payment-accounts');
  return ok({ id });
}

export async function setCompanyPaymentAccountActive(
  id: string,
  isActive: boolean,
): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizePaymentAccountAdmin();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage payment accounts.');
  }
  const existing = await prisma.companyPaymentAccount.findUnique({ where: { id } });
  if (!existing) return err('NOT_FOUND', 'Payment account not found.');
  await prisma.companyPaymentAccount.update({ where: { id }, data: { is_active: isActive } });
  revalidatePath('/admin/system-config/payment-accounts');
  return ok({ id });
}
