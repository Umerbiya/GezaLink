'use server';

import { prisma, type Prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult, maybeErrorMessage } from './errors';
import { getMyProfile } from './profile';
import { getCurrentSystemConfig } from './system-config-core';
import { notifyInApp } from './notify-core';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';
import { validateInput } from './validate-input';
import { boostPackageSchema, boostRequestIdSchema, rejectBoostRequestSchema } from '@Gezalink/core-sdk/validators';

/**
 * Boost admin backend — pricing tiers, bank accounts, and the owner
 * bank-transfer request queue (§6.6). Packages/bank accounts are the same
 * tables the mobile owner app reads via `get_boost_options()`; the request
 * queue resolves the same `ListingBoostRecord` rows the mobile app writes via
 * `request_boost()` (see db/2026-07-05-boost-and-listing-media.sql). Only
 * super_admin may edit pricing/bank accounts; approve/reject matches
 * `boostListing`'s cap enforcement in listings.ts.
 */

const DEFAULT_BOOST_CAP = 10;

// ---------------------------------------------------------------------------
// Pricing tiers (BoostPackage)
// ---------------------------------------------------------------------------

export interface BoostPackageRow {
  id: string;
  label: string;
  duration_days: number;
  price_etb: string;
  is_active: boolean;
  sort_order: number;
}

/** Boost pricing and bank accounts: `boost.configure` (Super Admin). Throws the codes the callers map. */
async function authorizeBoostConfig() {
  const auth = await authorizeFor('boost.configure');
  if (auth.error) throw new Error(auth.error.code === 'UNAUTHORIZED' ? 'UNAUTHENTICATED' : 'FORBIDDEN');
  return auth.data;
}

export async function getBoostPackages(): Promise<ServerActionResult<BoostPackageRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    return err('UNAUTHORIZED', 'Unauthorized');
  }
  const rows = await prisma.boostPackage.findMany({ orderBy: { sort_order: 'asc' } });
  return ok(rows.map((p) => ({
    id: p.id, label: p.label, duration_days: p.duration_days,
    price_etb: p.price_etb.toString(), is_active: p.is_active, sort_order: p.sort_order,
  })));
}

export interface BoostPackageInput {
  label: string;
  duration_days: number;
  price_etb: string;
  sort_order?: number;
}

export async function createBoostPackage(input: BoostPackageInput): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizeBoostConfig();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage boost pricing.');
  }
  const parsed = validateInput(boostPackageSchema, input);
  if (parsed.error) return { data: null, error: parsed.error };
  const pkg = parsed.data;

  const row = await prisma.boostPackage.create({
    data: { label: pkg.label, duration_days: pkg.duration_days, price_etb: pkg.price_etb, sort_order: pkg.sort_order ?? 0 },
  });
  revalidatePath('/admin/system-config/boost-packages');
  return ok({ id: row.id });
}

export async function updateBoostPackage(id: string, input: BoostPackageInput): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizeBoostConfig();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage boost pricing.');
  }
  const parsed = validateInput(boostPackageSchema, input);
  if (parsed.error) return { data: null, error: parsed.error };
  const pkg = parsed.data;

  const existing = await prisma.boostPackage.findUnique({ where: { id } });
  if (!existing) return err('NOT_FOUND', 'Boost package not found.');

  await prisma.boostPackage.update({
    where: { id },
    data: { label: pkg.label, duration_days: pkg.duration_days, price_etb: pkg.price_etb, sort_order: pkg.sort_order ?? existing.sort_order },
  });
  revalidatePath('/admin/system-config/boost-packages');
  return ok({ id });
}

export async function setBoostPackageActive(id: string, isActive: boolean): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizeBoostConfig();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage boost pricing.');
  }
  const existing = await prisma.boostPackage.findUnique({ where: { id } });
  if (!existing) return err('NOT_FOUND', 'Boost package not found.');
  await prisma.boostPackage.update({ where: { id }, data: { is_active: isActive } });
  revalidatePath('/admin/system-config/boost-packages');
  return ok({ id });
}

// ---------------------------------------------------------------------------
// Bank accounts (BoostBankAccount)
// ---------------------------------------------------------------------------

export interface BoostBankAccountRow {
  id: string;
  bank_name: string;
  account_name: string;
  account_number: string;
  is_active: boolean;
  sort_order: number;
}

export async function getBoostBankAccounts(): Promise<ServerActionResult<BoostBankAccountRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    return err('UNAUTHORIZED', 'Unauthorized');
  }
  const rows = await prisma.boostBankAccount.findMany({ orderBy: { sort_order: 'asc' } });
  return ok(rows.map((b) => ({
    id: b.id, bank_name: b.bank_name, account_name: b.account_name,
    account_number: b.account_number, is_active: b.is_active, sort_order: b.sort_order,
  })));
}

export interface BoostBankAccountInput {
  bank_name: string;
  account_name: string;
  account_number: string;
  sort_order?: number;
}

export async function createBoostBankAccount(input: BoostBankAccountInput): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizeBoostConfig();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage boost bank accounts.');
  }
  if (!input.bank_name?.trim() || !input.account_name?.trim() || !input.account_number?.trim()) {
    return err('VALIDATION_ERROR', 'Bank name, account name, and account number are required.');
  }
  const row = await prisma.boostBankAccount.create({
    data: {
      bank_name: input.bank_name.trim(), account_name: input.account_name.trim(),
      account_number: input.account_number.trim(), sort_order: input.sort_order ?? 0,
    },
  });
  revalidatePath('/admin/system-config/boost-packages');
  return ok({ id: row.id });
}

export async function updateBoostBankAccount(id: string, input: BoostBankAccountInput): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizeBoostConfig();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage boost bank accounts.');
  }
  if (!input.bank_name?.trim() || !input.account_name?.trim() || !input.account_number?.trim()) {
    return err('VALIDATION_ERROR', 'Bank name, account name, and account number are required.');
  }
  const existing = await prisma.boostBankAccount.findUnique({ where: { id } });
  if (!existing) return err('NOT_FOUND', 'Bank account not found.');

  await prisma.boostBankAccount.update({
    where: { id },
    data: {
      bank_name: input.bank_name.trim(), account_name: input.account_name.trim(),
      account_number: input.account_number.trim(), sort_order: input.sort_order ?? existing.sort_order,
    },
  });
  revalidatePath('/admin/system-config/boost-packages');
  return ok({ id });
}

export async function setBoostBankAccountActive(id: string, isActive: boolean): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    await authorizeBoostConfig();
  } catch (e: unknown) {
    return err(maybeErrorMessage(e) === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Only Super Admin can manage boost bank accounts.');
  }
  const existing = await prisma.boostBankAccount.findUnique({ where: { id } });
  if (!existing) return err('NOT_FOUND', 'Bank account not found.');
  await prisma.boostBankAccount.update({ where: { id }, data: { is_active: isActive } });
  revalidatePath('/admin/system-config/boost-packages');
  return ok({ id });
}

// ---------------------------------------------------------------------------
// Boost transactions / requests queue
// ---------------------------------------------------------------------------

export interface BoostRequestRow {
  id: string;
  status: string;
  amount: string | null;
  duration_days: number;
  bank_name: string | null;
  bank_reference: string | null;
  package_label: string | null;
  requested_by: string;
  approved_by: string | null;
  created_at: Date;
  approved_at: Date | null;
  expires_at: Date | null;
  listing_id: string;
  listing_title: string;
  listing_is_boosted: boolean;
  sub_city: string;
  city: string;
}

type Scope = { where: Prisma.ListingBoostRecordWhereInput } | { error: ReturnType<typeof appError> };

async function resolveBoostScope(): Promise<Scope> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { error: appError('UNAUTHORIZED', 'You are not signed in.') };

  if (actor.role === 'super_admin') return { where: {} };

  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    if (!ca) return { error: appError('NO_CITY_ASSIGNMENT', 'No city assignment.') };
    return { where: { listing: { sub_city: { city_id: ca.assigned_city_id } } } };
  }

  if (actor.role === 'subcity_admin') {
    const sa = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_sub_city_id: true } });
    if (!sa) return { error: appError('NOT_FOUND', 'No sub-city assignment.') };
    return { where: { listing: { sub_city_id: sa.assigned_sub_city_id } } };
  }

  return { error: appError('FORBIDDEN', 'Listing admin access only.') };
}

export interface BoostRequestStats {
  total: number;
  pending: number;
  confirmed: number;
  rejected: number;
}

export async function getBoostRequestStats(): Promise<ServerActionResult<BoostRequestStats>> {
  const scope = await resolveBoostScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const [total, pending, confirmed, rejected] = await Promise.all([
    prisma.listingBoostRecord.count({ where: scope.where }),
    prisma.listingBoostRecord.count({ where: { ...scope.where, status: 'pending' } }),
    prisma.listingBoostRecord.count({ where: { ...scope.where, status: 'confirmed' } }),
    prisma.listingBoostRecord.count({ where: { ...scope.where, status: 'failed' } }),
  ]);

  return ok({ total, pending, confirmed, rejected });
}

export async function getBoostRequests(filters?: {
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<ServerActionResult<BoostRequestRow[]> & { canReview?: boolean; total?: number }> {
  const scope = await resolveBoostScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const where: Prisma.ListingBoostRecordWhereInput = { ...scope.where };
  if (filters?.status) where.status = filters.status as any;
  if (filters?.search?.trim()) where.listing = { title: { contains: filters.search.trim(), mode: 'insensitive' } };

  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = Math.max(1, Math.min(100, filters?.pageSize ?? 20));

  const [rows, total] = await Promise.all([
    prisma.listingBoostRecord.findMany({
      where,
      orderBy: { created_at: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        listing: { select: { id: true, title: true, is_boosted: true, sub_city: { select: { name: true, city: { select: { name: true } } } } } },
        requested_by: { select: { full_name: true } },
        approved_by: { select: { full_name: true } },
        package: { select: { label: true } },
      },
    }),
    prisma.listingBoostRecord.count({ where }),
  ]);

  return {
    data: rows.map((r) => ({
      id: r.id,
      status: r.status,
      amount: r.amount?.toString() ?? null,
      duration_days: r.duration_days,
      bank_name: r.bank_name,
      bank_reference: r.bank_reference,
      package_label: r.package?.label ?? null,
      requested_by: r.requested_by.full_name,
      approved_by: r.approved_by?.full_name ?? null,
      created_at: r.created_at,
      approved_at: r.approved_at,
      expires_at: r.expires_at,
      listing_id: r.listing.id,
      listing_title: r.listing.title,
      listing_is_boosted: r.listing.is_boosted,
      sub_city: r.listing.sub_city.name,
      city: r.listing.sub_city.city.name,
    })),
    error: null,
    canReview: true, // resolveBoostScope only succeeds for the roles that hold boost.review
    total,
  };
}

/** Admin approve: activate the boost (respects the per-subcity Featured cap). Mirrors the mobile `approve_boost()` RPC. */
export async function approveBoostRequest(id: string): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const gate = await authorizeFor('boost.review');
  if (gate.error) return { data: null, error: gate.error };
  const scope = await resolveBoostScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const parsed = validateInput(boostRequestIdSchema, { id });
  if (parsed.error) return { data: null, error: parsed.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const record = await prisma.listingBoostRecord.findFirst({
    where: { id, ...scope.where },
    select: { id: true, status: true, duration_days: true, listing_id: true, requested_by_id: true },
  });
  if (!record) return err('NOT_FOUND', 'Boost request not found.');
  if (record.status !== 'pending') return { data: null, error: appError('CONFLICT', 'This request has already been reviewed.') };

  let cap = DEFAULT_BOOST_CAP;
  try {
    const config = await getCurrentSystemConfig();
    cap = config?.boost_cap_per_subcity ?? DEFAULT_BOOST_CAP;

    let listingTitle = '';
    await prisma.$transaction(async (tx) => {
      const listing = await tx.listing.findUnique({
        where: { id: record.listing_id },
        select: { id: true, title: true, status: true, is_boosted: true, sub_city_id: true },
      });
      if (!listing || listing.status !== 'active') throw new Error('LISTING_NOT_ACTIVE');
      if (listing.is_boosted) throw new Error('ALREADY_BOOSTED');
      listingTitle = listing.title;

      // Same subcity-scoped advisory lock as boostListing() — race-free cap check.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${listing.sub_city_id}::text))`;

      const activeBoosts = await tx.listing.count({
        where: { sub_city_id: listing.sub_city_id, is_boosted: true, status: 'active' },
      });
      if (cap <= 0 || activeBoosts >= cap) throw new Error('BOOST_CAP_REACHED');

      const now = new Date();
      const expiresAt = new Date(now.getTime() + record.duration_days * 24 * 60 * 60 * 1000);

      await tx.listingBoostRecord.update({
        where: { id: record.id },
        data: { status: 'confirmed', approved_by_id: actor.id, approved_at: now, expires_at: expiresAt },
      });

      await tx.listing.update({ where: { id: listing.id }, data: { is_boosted: true, boosted_at: now } });

      await tx.auditLog.create({
        data: {
          action: 'status_change', entity_type: 'listing', entity_id: listing.id, actor_id: actor.id,
          old_value: { is_boosted: false } as Prisma.InputJsonValue,
          new_value: { is_boosted: true, boosted_at: now.toISOString(), boost_record_id: record.id } as Prisma.InputJsonValue,
          note: 'boost_request_approved',
        },
      });

      await notifyInApp(
        {
          recipientId: record.requested_by_id,
          template: 'boost_confirmed',
          title: 'Boost Approved',
          body: `Your ${record.duration_days}-day boost for "${listing.title}" is now live.`,
          deepLink: `/listing/${listing.id}`,
          entityType: 'listing', entityId: listing.id,
        },
        tx,
      );
    });

    revalidatePath('/admin/listings/boost-requests');
    revalidatePath('/admin/listings');
    return ok({ id: record.id });
  } catch (e: unknown) {
    switch (maybeErrorMessage(e)) {
      case 'LISTING_NOT_ACTIVE':
        return err('LISTING_NOT_ACTIVE', 'Only active listings can be boosted.');
      case 'ALREADY_BOOSTED':
        return { data: null, error: appError('CONFLICT', 'Listing is already boosted.') };
      case 'BOOST_CAP_REACHED':
        return {
          data: null,
          error: appError(
            'BOOST_CAP_REACHED',
            cap <= 0
              ? 'Boosting is currently disabled for all subcities.'
              : `This subcity has reached its Featured Listings cap (${cap}). Unboost another listing or raise the cap in System Configuration.`
          ),
        };
      default:
        console.error('[approveBoostRequest]', e);
        return err('INTERNAL', 'Failed to approve the boost request.');
    }
  }
}

/** Admin reject: mark the payment failed (leaves the listing unboosted). Mirrors the mobile `reject_boost()` RPC. */
export async function rejectBoostRequest(id: string, reason?: string): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const gate = await authorizeFor('boost.review');
  if (gate.error) return { data: null, error: gate.error };
  const scope = await resolveBoostScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const rejection = validateInput(rejectBoostRequestSchema, { id, reason });
  if (rejection.error) return { data: null, error: rejection.error };
  reason = rejection.data.reason;

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const record = await prisma.listingBoostRecord.findFirst({
    where: { id, ...scope.where },
    select: { id: true, status: true, requested_by_id: true, listing: { select: { id: true, title: true } } },
  });
  if (!record) return err('NOT_FOUND', 'Boost request not found.');
  if (record.status !== 'pending') return { data: null, error: appError('CONFLICT', 'This request has already been reviewed.') };

  try {
    await prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.listingBoostRecord.update({
        where: { id: record.id },
        data: { status: 'failed', approved_by_id: actor.id, approved_at: now },
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change', entity_type: 'listing', entity_id: record.listing.id, actor_id: actor.id,
          new_value: { boost_record_id: record.id, reason: reason?.trim() || null } as Prisma.InputJsonValue,
          note: 'boost_request_rejected',
        },
      });

      await notifyInApp(
        {
          recipientId: record.requested_by_id,
          template: 'boost_rejected',
          title: 'Boost Request Rejected',
          body: reason?.trim()
            ? `Your boost request for "${record.listing.title}" was rejected: ${reason.trim()}`
            : `Your boost request for "${record.listing.title}" was rejected. Contact support for details.`,
          deepLink: `/listing/${record.listing.id}`,
          entityType: 'listing', entityId: record.listing.id,
        },
        tx,
      );
    });

    revalidatePath('/admin/listings/boost-requests');
    return ok({ id: record.id });
  } catch (e) {
    console.error('[rejectBoostRequest]', e);
    return err('INTERNAL', 'Failed to reject the boost request.');
  }
}
