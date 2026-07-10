'use server';

import { prisma, type Prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { requireRecentReauth } from './session-security';
import { notifyInApp } from './notifications';

/**
 * City Finance — Pending Financial Verification + Verify/Reject (pr.web-portal
 * §5.1–5.2, Stages 10). Deal closure (Stage 9) already created the
 * ListingTransaction (verification_status = pending_financial_verification), its
 * ledger entries and pending (UNPAID) PayoutRequests. Verification flips it to
 * `verified`, generates the Invoice, and notifies. Immutable + audit-heavy:
 * corrections are compensating rows (P13), never edits.
 *
 * Verify/Reject are City Finance only and require an in-session password re-entry
 * (§6.7). The queue is readable by City Finance + City Admin (oversight, §2.8) +
 * Super Admin.
 */

type Scope = { cityId: string | null; canVerify: boolean } | { error: ReturnType<typeof appError> };

async function resolveFinanceScope(): Promise<Scope> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { error: appError('UNAUTHORIZED', 'You are not signed in.') };
  if (actor.role === 'super_admin') return { cityId: null, canVerify: false };
  if (actor.role === 'city_finance') {
    const cf = await prisma.cityFinanceProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    return cf ? { cityId: cf.assigned_city_id, canVerify: true } : { error: appError('NOT_FOUND', 'No city assignment.') };
  }
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    return ca ? { cityId: ca.assigned_city_id, canVerify: false } : { error: appError('NOT_FOUND', 'No city assignment.') };
  }
  return { error: appError('FORBIDDEN', 'Finance access only.') };
}

function cityWhere(cityId: string | null): Prisma.ListingTransactionWhereInput {
  return cityId ? { listing: { sub_city: { city_id: cityId } } } : {};
}

export interface VerificationRow {
  id: string;
  listing: string;
  closer: string;
  closing_price: string;
  contract_type: string | null;
  payment_channel: string | null;
  payment_reference: string | null;
  closed_at: Date;
  aging_hours: number;
}

export async function getPendingVerifications(filters?: { cursor?: string }): Promise<{ data: VerificationRow[] | null; nextCursor: string | null; error: ReturnType<typeof appError> | null }> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, nextCursor: null, error: scope.error };

  const PAGE = 50;
  const rows = await prisma.listingTransaction.findMany({
    where: { verification_status: 'pending_financial_verification', ...cityWhere(scope.cityId) },
    orderBy: [{ closed_at: 'asc' }, { id: 'asc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, closing_price: true, contract_type: true, payment_channel: true, payment_reference: true, closed_at: true,
      listing: { select: { title: true } },
      executed_by: { select: { full_name: true } },
    },
  });

  const now = Date.now();
  const data = rows.map((t) => ({
    id: t.id,
    listing: t.listing.title,
    closer: t.executed_by.full_name,
    closing_price: t.closing_price.toString(),
    contract_type: t.contract_type,
    payment_channel: t.payment_channel,
    payment_reference: t.payment_reference,
    closed_at: t.closed_at,
    aging_hours: Math.floor((now - t.closed_at.getTime()) / 3_600_000),
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

export interface VerificationDetail extends VerificationRow {
  buyer_name: string | null;
  buyer_phone: string | null;
  remarks: string | null;
  verification_status: string;
  total_commission: string | null;
  distribution: { recipient: string; type: string; amount: string }[];
  documents: { id: string; doc_type: string }[];
  invoice_number: string | null;
}

export async function getVerificationDetail(transactionId: string): Promise<ServerActionResult<VerificationDetail>> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const t = await prisma.listingTransaction.findFirst({
    where: { id: transactionId, ...cityWhere(scope.cityId) },
    select: {
      id: true, closing_price: true, contract_type: true, payment_channel: true, payment_reference: true, closed_at: true,
      buyer_name: true, buyer_phone: true, remarks: true, verification_status: true, total_commission: true, listing_id: true,
      listing: { select: { title: true } },
      executed_by: { select: { full_name: true } },
      payout_requests: { select: { amount: true, payout_type: true, payee: { select: { full_name: true } } } },
      invoice: { select: { invoice_number: true } },
    },
  });
  if (!t) return err('NOT_FOUND', 'Deal not found.');

  const documents = await prisma.legalDocument.findMany({
    where: { listing_id: t.listing_id },
    select: { id: true, doc_type: true },
  });

  return ok({
    id: t.id,
    listing: t.listing.title,
    closer: t.executed_by.full_name,
    closing_price: t.closing_price.toString(),
    contract_type: t.contract_type,
    payment_channel: t.payment_channel,
    payment_reference: t.payment_reference,
    closed_at: t.closed_at,
    aging_hours: Math.floor((Date.now() - t.closed_at.getTime()) / 3_600_000),
    buyer_name: t.buyer_name,
    buyer_phone: t.buyer_phone,
    remarks: t.remarks,
    verification_status: t.verification_status,
    total_commission: t.total_commission?.toString() ?? null,
    distribution: t.payout_requests.map((p) => ({ recipient: p.payee.full_name, type: p.payout_type, amount: p.amount.toString() })),
    documents,
    invoice_number: t.invoice?.invoice_number ?? null,
  });
}

/** Generate a per-city invoice number: INV-<cityPrefix>-<YYYYMM>-<seq>. */
async function nextInvoiceNumber(tx: Prisma.TransactionClient, cityId: string | null): Promise<string> {
  const prefix = (cityId ?? 'GLOBAL').replace(/-/g, '').slice(0, 6).toUpperCase();
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const count = await tx.invoice.count({ where: { invoice_number: { startsWith: `INV-${prefix}-${ym}-` } } });
  return `INV-${prefix}-${ym}-${String(count + 1).padStart(4, '0')}`;
}

/**
 * Verify Payment (Stage 10, §5.2). City Finance only + password re-entry. Flips
 * the deal to `verified`, generates the Invoice, and notifies the closer/broker
 * (commission unpaid) — the pending PayoutRequests created at close are the
 * unpaid records settled in P12.
 */
export async function verifyDeal(transactionId: string): Promise<ServerActionResult<{ invoiceNumber: string }>> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };
  if (!scope.canVerify) return err('FORBIDDEN', 'Only City Finance can verify deals.');

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const t = await prisma.listingTransaction.findFirst({
    where: { id: transactionId, ...cityWhere(scope.cityId) },
    select: { id: true, verification_status: true, executed_by_id: true, payout_requests: { select: { payee_id: true, payout_type: true } } },
  });
  if (!t) return err('NOT_FOUND', 'Deal not found.');
  if (t.verification_status !== 'pending_financial_verification') {
    return { data: null, error: appError('CONFLICT', 'This deal is not pending verification.') };
  }

  try {
    const invoiceNumber = await prisma.$transaction(async (tx) => {
      await tx.listingTransaction.update({
        where: { id: transactionId },
        data: { verification_status: 'verified', verified_by_id: actor.id, verified_at: new Date() },
      });

      const number = await nextInvoiceNumber(tx, scope.cityId);
      await tx.invoice.create({
        data: { invoice_number: number, transaction_id: transactionId, status: 'active', issued_by_id: actor.id },
      });

      // Notify commission recipients (broker + subcity) that a payout is now due.
      for (const p of t.payout_requests) {
        if (p.payout_type === 'broker' || p.payout_type === 'subcity_admin') {
          await notifyInApp(
            {
              recipientId: p.payee_id,
              template: 'commission_unpaid',
              title: 'Commission pending payout',
              body: 'A verified deal has an unpaid commission awaiting settlement.',
              deepLink: '/dashboard/finance/my-ledger',
              entityType: 'listing_transaction',
              entityId: transactionId,
            },
            tx,
          );
        }
      }

      await tx.auditLog.create({
        data: { action: 'deal_verified', entity_type: 'listing_transaction', entity_id: transactionId, actor_id: actor.id, new_value: { invoice_number: number }, note: 'Deal verified; invoice issued' },
      });

      return number;
    });

    revalidatePath('/dashboard/finance/verifications');
    return ok({ invoiceNumber });
  } catch (e) {
    console.error('[verifyDeal]', e);
    return err('INTERNAL', 'Failed to verify the deal.');
  }
}

/** Reject / request correction (§5.2). City Finance only. Notifies the closer to resubmit. */
export async function rejectDeal(transactionId: string, reason: string): Promise<ServerActionResult<{ id: string }>> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };
  if (!scope.canVerify) return err('FORBIDDEN', 'Only City Finance can reject deals.');
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required.');

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const t = await prisma.listingTransaction.findFirst({
    where: { id: transactionId, ...cityWhere(scope.cityId) },
    select: { id: true, verification_status: true, executed_by_id: true },
  });
  if (!t) return err('NOT_FOUND', 'Deal not found.');
  if (t.verification_status !== 'pending_financial_verification') {
    return { data: null, error: appError('CONFLICT', 'This deal is not pending verification.') };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.listingTransaction.update({ where: { id: transactionId }, data: { verification_status: 'rejected' } });
      await notifyInApp(
        {
          recipientId: t.executed_by_id,
          template: 'deal_rejected',
          title: 'Deal verification rejected',
          body: `Your deal closure needs correction: ${reason.trim()}`,
          deepLink: '/dashboard/transactions',
          entityType: 'listing_transaction',
          entityId: transactionId,
        },
        tx,
      );
      await tx.auditLog.create({
        data: { action: 'verification_rejected', entity_type: 'listing_transaction', entity_id: transactionId, actor_id: actor.id, new_value: { reason: reason.trim() }, note: `Deal rejected: ${reason.trim()}` },
      });
    });
    revalidatePath('/dashboard/finance/verifications');
    return ok({ id: transactionId });
  } catch (e) {
    console.error('[rejectDeal]', e);
    return err('INTERNAL', 'Failed to reject the deal.');
  }
}
