'use server';

/**
 * Commission & Invoice Lifecycle — Phases 2 & 3: Payment Verification & Payout Execution
 *
 * Phase 2 — confirmDealPayment   (City Admin confirms total bank receipt)
 * Phase 3 — settlePayout         (City Admin marks individual payees as paid)
 *           rejectPayout         (City Admin disputes a payout)
 *           getPayouts           (read — city-scoped)
 *
 * Every write is wrapped in a Prisma $transaction.
 * Every financial action writes an AuditLog.
 * All ETB amounts use decimal.js.
 * Idempotency guards are applied at the start of every transition.
 */

import { err, ok, appError } from './errors';
import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import crypto from 'crypto';
import { reportError } from './observability';

// ── Phase 2 — Payment Verification ───────────────────────────────────────────

/**
 * City Admin confirms that the full commission has been received via bank
 * transfer, then bulk-approves all pending PayoutRequests for the transaction.
 *
 * Idempotency: if a Payment with the same idempotency_key already exists and is
 * confirmed, the call is rejected as a duplicate.
 *
 * Pre-conditions:
 *  - Actor must be city_admin
 *  - All PayoutRequests must still be 'pending' (no partial approvals)
 *  - No existing confirmed Payment with the same idempotency_key
 *
 * State transitions:
 *   Payment:        (new) → 'confirmed'
 *   PayoutRequest:  'pending' → 'approved'  (all rows for this transaction)
 */
export async function confirmDealPayment(input: {
  transactionId: string;
  bankReferenceId: string;
  /** Caller-provided idempotency key. Format: "{transactionId}:bank_transfer" */
  idempotencyKey?: string;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    // @deprecated — settlement moved to City Finance (finance.ts two-step). City
    // Admin oversight is read-only via the city-scoped Commissions report.
    if (actor.role !== 'city_finance') {
      return err('FORBIDDEN', 'Only City Finance can confirm deal payments');
    }

    const { transactionId, bankReferenceId } = input;

    if (!bankReferenceId?.trim()) {
      return err('VALIDATION_ERROR', 'Bank reference ID is required');
    }

    // Derive idempotency key if caller did not supply one
    const idempotencyKey =
      input.idempotencyKey?.trim() ||
      `${transactionId}:bank_transfer:${bankReferenceId.trim()}`;

    // ── Idempotency: reject confirmed duplicate payments ────────────────────
    const existingPayment = await prisma.payment.findFirst({
      where: { idempotency_key: idempotencyKey },
      select: { id: true, status: true },
    });

    if (existingPayment?.status === 'confirmed') {
      // Already processed — return success silently (idempotent)
      return ok({ alreadyConfirmed: true, paymentId: existingPayment.id });
    }

    // Enforce City Finance is responsible for this transaction's city
    const cityAdmin = await prisma.cityFinanceProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    if (!cityAdmin) return err('FORBIDDEN', 'City Finance profile not found');

    // ── Load transaction and its payout requests ─────────────────────────────
    const transaction = await prisma.listingTransaction.findFirst({
      where: {
        id: transactionId,
        listing: {
          sub_city: {
            city_id: cityAdmin.assigned_city_id,
          },
        },
      },
      include: {
        payout_requests: {
          select: { id: true, status: true, payee_id: true, payout_type: true, amount: true },
        },
        listing: {
          select: { sub_city_id: true, sub_city: { include: { city: true } } },
        },
      },
    });

    if (!transaction) return err('NOT_FOUND', 'Transaction not found or you are not authorized to approve deals in this city');

    const payouts = transaction.payout_requests;

    // Pre-condition: check for already-approved payouts (retry protection)
    const alreadyApproved = payouts.some((p) => p.status === 'approved');
    const alreadySettled = payouts.some((p) => p.status === 'settled');
    if (alreadyApproved || alreadySettled) {
      return { data: null, error: appError('CONFLICT', 'PayoutRequests for this transaction have already been approved or settled. This may be a duplicate submission.') };
    }

    const pendingPayouts = payouts.filter((p) => p.status === 'pending');
    if (pendingPayouts.length === 0) {
      return err('NOT_FOUND', 'No pending payout requests found for this transaction');
    }

    const totalAmount = transaction.closing_price;

    // ── Atomic transaction ───────────────────────────────────────────────────
    const paymentId = await prisma.$transaction(async (tx) => {
      // 1 — Create Payment row
      const payment = await tx.payment.create({
        data: {
          transaction_id: transactionId,
          channel: 'bank_transfer',
          status: 'pending',
          amount: totalAmount,
          idempotency_key: idempotencyKey,
          paid_by_id: actor.id,
        },
      });

      // 2 — Confirm the payment immediately (bank receipt already in hand)
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'confirmed',
          confirmed_at: new Date(),
        },
      });

      // 3 — Approve all pending PayoutRequests atomically
      //     Re-read status inside tx to catch concurrent updates (FOR UPDATE semantics via Prisma tx)
      for (const payout of pendingPayouts) {
        const fresh = await tx.payoutRequest.findUnique({
          where: { id: payout.id },
          select: { status: true },
        });

        // Idempotency: skip if somehow already moved forward
        if (fresh?.status !== 'pending') continue;

        await tx.payoutRequest.update({
          where: { id: payout.id },
          data: {
            status: 'approved',
            resolved_by_id: actor.id,
            resolved_at: new Date(),
          },
        });
      }

      // 4 — AuditLog
      await tx.auditLog.create({
        data: {
          action: 'payout_edit',
          entity_type: 'listing_transaction',
          entity_id: transactionId,
          actor_id: actor.id,
          new_value: {
            phase: 'payment_confirmed',
            bank_reference_id: bankReferenceId,
            idempotency_key: idempotencyKey,
            payout_ids: pendingPayouts.map((p) => p.id),
            new_status: 'approved',
          } as Prisma.InputJsonValue,
          note: `City Admin confirmed bank receipt. Ref: ${bankReferenceId}`,
        },
      });

      return payment.id;
    });

    revalidatePath('/dashboard/payouts');
    revalidatePath(`/dashboard/transactions/${transactionId}`);
    return ok({ paymentId, confirmed: true });
  } catch (e: any) {
    console.error('[confirmDealPayment]', e);
    // §6.3 — a failed deal-payment confirmation is a money-path incident.
    reportError(e, { area: 'payouts', action: 'confirmDealPayment', transaction_id: input.transactionId });
    return err('INTERNAL', 'An unexpected error occurred during payment confirmation');
  }
}

// ── Phase 3 — Payout Execution ────────────────────────────────────────────────

/**
 * City Admin marks an individual PayoutRequest as settled after physically
 * transferring funds to the payee.
 *
 * Idempotency:
 *   - If status is already 'settled', return success silently.
 *   - If status is not 'approved', reject.
 *   - Explicit guard: refuse to write payout_debit if one already exists.
 *
 * State transition: 'approved' → 'settled'
 */
export async function settlePayout(payoutId: string, bankReferenceId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    if (actor.role !== 'city_finance') {
      return err('FORBIDDEN', 'Only City Finance can settle payouts');
    }

    if (!bankReferenceId?.trim()) {
      return err('VALIDATION_ERROR', 'Bank reference ID is required');
    }

    const cityAdmin = await prisma.cityAdminProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_city_id: true },
    });
    if (!cityAdmin) return err('FORBIDDEN', 'City Admin profile not found');

    await prisma.$transaction(async (tx) => {
      // Read current status inside tx (prevents TOCTOU race)
      const payout = await tx.payoutRequest.findUnique({
        where: { id: payoutId },
        select: {
          id: true,
          status: true,
          payee_id: true,
          transaction_id: true,
          amount: true,
          payout_type: true,
          payee: { select: { phone_number: true } },
          transaction: {
            select: {
              listing: {
                select: {
                  sub_city: {
                    select: { city_id: true }
                  }
                }
              }
            }
          }
        },
      });

      if (!payout) throw new Error('PAYOUT_NOT_FOUND');

      if (payout.transaction.listing.sub_city.city_id !== cityAdmin.assigned_city_id) {
        throw new Error('Forbidden: this payout does not belong to your city');
      }

      // Idempotency: already settled — return silently
      if (payout.status === 'settled') return;

      // Guard: only allow 'approved' → 'settled'
      if (payout.status !== 'approved') {
        throw new Error(
          `INVALID_TRANSITION: PayoutRequest ${payoutId} has status '${payout.status}', expected 'approved'`,
        );
      }

      // Self-approval protection
      if (payout.payee_id === actor.id) {
        throw new Error('SELF_SETTLEMENT: Cannot settle your own payout');
      }

      // Explicit ledger guard: refuse to write payout_debit if one already exists
      // (belt-and-suspenders on top of the status check)
      const existingDebit = await tx.transactionLedgerEntry.findFirst({
        where: {
          transaction_id: payout.transaction_id,
          recipient_id: payout.payee_id,
          entry_type: 'payout_debit',
        },
        select: { id: true },
      });

      if (existingDebit) {
        throw new Error(
          `LEDGER_GUARD: payout_debit already exists for payee ${payout.payee_id} on transaction ${payout.transaction_id}`,
        );
      }

      // 1 — Settle the PayoutRequest
      await tx.payoutRequest.update({
        where: { id: payoutId },
        data: {
          status: 'settled',
          bank_reference_id: bankReferenceId.trim(),
          resolved_by_id: actor.id,
          resolved_at: new Date(),
        },
      });

      // 2 — Immutable ledger debit entry
      await tx.transactionLedgerEntry.create({
        data: {
          transaction_id: payout.transaction_id,
          recipient_id: payout.payee_id,
          amount: payout.amount,
          entry_type: 'payout_debit',
          note: `${payout.payout_type} payout settled by City Admin. Ref: ${bankReferenceId}`,
        },
      });

      // 3 — AuditLog
      await tx.auditLog.create({
        data: {
          action: 'payout_settled',
          entity_type: 'payout_request',
          entity_id: payoutId,
          actor_id: actor.id,
          new_value: {
            status: 'settled',
            bank_reference_id: bankReferenceId,
            payout_type: payout.payout_type,
          } as Prisma.InputJsonValue,
          note: `Payout settled. Bank ref: ${bankReferenceId}`,
        },
      });

      // 4 — Notify payee (queued)
      await tx.notificationLog.create({
        data: {
          recipient: payout.payee.phone_number,
          channel: 'in_app',
          template: 'payout_settled',
          status: 'queued',
          entity_type: 'payout_request',
          entity_id: payoutId,
          payload: {
            amount: payout.amount.toString(),
            payout_type: payout.payout_type,
            bank_reference_id: bankReferenceId,
          } as Prisma.InputJsonValue,
        },
      });
    });

    revalidatePath('/dashboard/payouts');
    return ok({ settled: true });
  } catch (e: any) {
    console.error('[settlePayout]', e);

    if (e.message?.startsWith('PAYOUT_NOT_FOUND')) {
      return err('NOT_FOUND', 'Payout request not found');
    }
    if (e.message?.startsWith('INVALID_TRANSITION')) {
      return { data: null, error: appError('CONFLICT', e.message) };
    }
    if (e.message?.startsWith('SELF_SETTLEMENT')) {
      return { data: null, error: appError('PAYOUT_SELF_APPROVAL', 'Cannot settle your own payout') };
    }
    if (e.message?.startsWith('LEDGER_GUARD')) {
      return { data: null, error: appError('CONFLICT', 'A payout_debit ledger entry already exists for this payee') };
    }

    // §6.3 — only truly unexpected failures reach here (the guards above are
    // expected business outcomes); a failed settlement is a money-path incident.
    reportError(e, { area: 'payouts', action: 'settlePayout', payout_id: payoutId });
    return err('INTERNAL', 'An unexpected error occurred during payout settlement');
  }
}

/**
 * City Admin rejects a disputed payout (e.g. broker has compliance_flag = true).
 *
 * A rejected PayoutRequest must never be left in 'pending'.
 * Writes AuditLog with the mandatory reason string.
 *
 * State transition: 'pending' | 'approved' → 'rejected'
 */
export async function rejectPayout(payoutId: string, reason: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    if (actor.role !== 'city_finance') {
      return err('FORBIDDEN', 'Only City Finance can reject payouts');
    }

    if (!reason?.trim()) {
      return err('VALIDATION_ERROR', 'A rejection reason is required');
    }

    await prisma.$transaction(async (tx) => {
      const payout = await tx.payoutRequest.findUnique({
        where: { id: payoutId },
        select: {
          id: true,
          status: true,
          payee_id: true,
          payout_type: true,
          amount: true,
          payee: { select: { phone_number: true } },
        },
      });

      if (!payout) throw new Error('PAYOUT_NOT_FOUND');

      // Idempotency: already rejected — return silently
      if (payout.status === 'rejected') return;

      // Cannot reject a settled payout
      if (payout.status === 'settled') {
        throw new Error('INVALID_TRANSITION: Cannot reject a settled payout');
      }

      // Self-rejection protection
      if (payout.payee_id === actor.id) {
        throw new Error('SELF_REJECTION: Cannot reject your own payout');
      }

      await tx.payoutRequest.update({
        where: { id: payoutId },
        data: {
          status: 'rejected',
          resolved_by_id: actor.id,
          resolved_at: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'payout_request',
          entity_id: payoutId,
          actor_id: actor.id,
          old_value: { status: payout.status } as Prisma.InputJsonValue,
          new_value: { status: 'rejected', payout_type: payout.payout_type } as Prisma.InputJsonValue,
          note: `Rejected: ${reason.trim()}`,
        },
      });

      await tx.notificationLog.create({
        data: {
          recipient: payout.payee.phone_number,
          channel: 'in_app',
          template: 'payout_rejected',
          status: 'queued',
          entity_type: 'payout_request',
          entity_id: payoutId,
          payload: {
            amount: payout.amount.toString(),
            reason: reason.trim(),
            payout_type: payout.payout_type,
          } as Prisma.InputJsonValue,
        },
      });
    });

    revalidatePath('/dashboard/payouts');
    return ok({ rejected: true });
  } catch (e: any) {
    console.error('[rejectPayout]', e);

    if (e.message?.startsWith('PAYOUT_NOT_FOUND')) return err('NOT_FOUND', 'Payout not found');
    if (e.message?.startsWith('INVALID_TRANSITION')) {
      return { data: null, error: appError('CONFLICT', e.message) };
    }
    if (e.message?.startsWith('SELF_REJECTION')) {
      return { data: null, error: appError('PAYOUT_SELF_APPROVAL', 'Cannot reject your own payout') };
    }

    reportError(e, { area: 'payouts', action: 'rejectPayout', payout_id: payoutId }); // §6.3
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ── Read ──────────────────────────────────────────────────────────────────────

export async function getPayouts(filters?: {
  status?: string;
  transactionId?: string;
  payoutType?: string;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    if (!['city_finance', 'super_admin'].includes(actor.role)) {
      return err('FORBIDDEN', 'Insufficient permissions');
    }

    let whereClause: Prisma.PayoutRequestWhereInput = {};

    if (filters?.status && filters.status !== '__all__') {
      whereClause.status = filters.status as any;
    }
    if (filters?.transactionId) {
      whereClause.transaction_id = filters.transactionId;
    }
    if (filters?.payoutType && filters.payoutType !== '__all__') {
      whereClause.payout_type = filters.payoutType as any;
    }

    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      });
      if (cityAdmin) {
        const subcities = await prisma.subCity.findMany({
          where: { city_id: cityAdmin.assigned_city_id },
          select: { id: true },
        });
        const subcityIds = subcities.map((sc) => sc.id);
        whereClause = {
          ...whereClause,
          transaction: { listing: { sub_city_id: { in: subcityIds } } },
        };
      }
    }

    const payouts = await prisma.payoutRequest.findMany({
      where: whereClause,
      include: {
        payee: { select: { id: true, full_name: true, role: true, phone_number: true } },
        transaction: {
          select: {
            id: true,
            closing_price: true,
            listing_source: true,
            closed_at: true,
            listing: { select: { id: true, title: true } },
          },
        },
        resolved_by: { select: { full_name: true } },
      },
      orderBy: { created_at: 'desc' },
    });

    const serialized = payouts.map((p) => ({
      ...p,
      amount: p.amount.toString(),
      transaction: {
        ...p.transaction,
        closing_price: p.transaction.closing_price.toString(),
      },
    }));

    return ok(serialized);
  } catch (e: any) {
    console.error('[getPayouts]', e);
    return err('INTERNAL', 'Failed to fetch payouts');
  }
}

/**
 * Bulk-approve multiple PayoutRequests (convenience wrapper for admin UI).
 * Each payout is processed inside the same atomic transaction.
 * Idempotent: already-approved rows are skipped silently.
 *
 * @deprecated Prefer confirmDealPayment for the standard Phase 2 flow.
 *             This function exists for administrative overrides only.
 */
export async function approvePayout(payoutIds: string | string[]) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    if (!['city_finance', 'super_admin'].includes(actor.role)) {
      return err('FORBIDDEN', 'Insufficient permissions');
    }

    const ids = Array.isArray(payoutIds) ? payoutIds : [payoutIds];

    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const payout = await tx.payoutRequest.findUnique({
          where: { id },
          select: { id: true, status: true, payee_id: true },
        });

        if (!payout) throw new Error(`PAYOUT_NOT_FOUND:${id}`);

        // Idempotency: already approved — skip silently
        if (payout.status === 'approved') continue;

        if (payout.status !== 'pending') {
          throw new Error(
            `INVALID_TRANSITION:${id}: status is '${payout.status}', expected 'pending'`,
          );
        }

        if (payout.payee_id === actor.id) {
          throw new Error(`SELF_APPROVAL:${id}`);
        }

        await tx.payoutRequest.update({
          where: { id },
          data: {
            status: 'approved',
            resolved_by_id: actor.id,
            resolved_at: new Date(),
          },
        });

        await tx.auditLog.create({
          data: {
            action: 'payout_edit',
            entity_type: 'payout_request',
            entity_id: id,
            actor_id: actor.id,
            old_value: { status: 'pending' } as Prisma.InputJsonValue,
            new_value: { status: 'approved' } as Prisma.InputJsonValue,
            note: 'Admin override approval',
          },
        });
      }
    });

    revalidatePath('/dashboard/payouts');
    return ok({ approved: true });
  } catch (e: any) {
    console.error('[approvePayout]', e);

    if (e.message?.startsWith('PAYOUT_NOT_FOUND')) return err('NOT_FOUND', 'One or more payouts not found');
    if (e.message?.startsWith('INVALID_TRANSITION')) {
      return { data: null, error: appError('CONFLICT', e.message) };
    }
    if (e.message?.startsWith('SELF_APPROVAL')) {
      return { data: null, error: appError('PAYOUT_SELF_APPROVAL', 'Cannot approve your own payout') };
    }

    reportError(e, { area: 'payouts', action: 'approvePayout' }); // §6.3
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
