'use server';

/**
 * Commission & Invoice Lifecycle — Phase 3: Payout Execution
 *
 * settlePayout   (City Finance marks individual payees as paid)
 * rejectPayout   (City Finance disputes a payout)
 * getPayouts     (read — city-scoped)
 *
 * Every write is wrapped in a Prisma $transaction.
 * Every financial action writes an AuditLog.
 * All ETB amounts use decimal.js.
 * Idempotency guards are applied at the start of every transition.
 */

import { validateInput } from './validate-input';
import { settlePayoutSchema, rejectPayoutSchema, approvePayoutSchema } from '@Gezalink/core-sdk/validators';
import { err, ok, appError, type ServerActionResult, getErrorMessage, maybeErrorMessage } from './errors';
import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import crypto from 'crypto';
import { reportError } from './observability';
import { blockedWriteError } from './write-guard';
import { authorizeRole } from './domain/authorize';
import { mustTransition, transitionPayout } from './status-transition';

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
export async function settlePayout(payoutId: string, bankReferenceId: string): Promise<ServerActionResult<{ settled: true }>> {
  const auth = await authorizeRole('payout.settle');
  if (auth.error) return { data: null, error: auth.error };

  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    const parsed = validateInput(settlePayoutSchema, { payoutId, bankReferenceId });
    if (parsed.error) return { data: null, error: parsed.error };
    bankReferenceId = parsed.data.bankReferenceId;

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
      await mustTransition(transitionPayout(tx, payoutId, 'settled', 'approved'), 'transitionPayout settled');
      await tx.payoutRequest.update({
        where: { id: payoutId },
        data: {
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
      if (payout.payee.phone_number) {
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
      }
    });

    revalidatePath('/admin/payouts');
    return ok({ settled: true });
  } catch (e: unknown) {
    console.error('[settlePayout]', e);

    if (maybeErrorMessage(e)?.startsWith('PAYOUT_NOT_FOUND')) {
      return err('NOT_FOUND', 'Payout request not found');
    }
    if (maybeErrorMessage(e)?.startsWith('INVALID_TRANSITION')) {
      return { data: null, error: appError('CONFLICT', getErrorMessage(e)) };
    }
    if (maybeErrorMessage(e)?.startsWith('SELF_SETTLEMENT')) {
      return { data: null, error: appError('PAYOUT_SELF_APPROVAL', 'Cannot settle your own payout') };
    }
    if (maybeErrorMessage(e)?.startsWith('LEDGER_GUARD')) {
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
export async function rejectPayout(payoutId: string, reason: string): Promise<ServerActionResult<{ rejected: true }>> {
  const auth = await authorizeRole('payout.reject');
  if (auth.error) return { data: null, error: auth.error };

  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    const parsed = validateInput(rejectPayoutSchema, { payoutId, reason });
    if (parsed.error) return { data: null, error: parsed.error };
    reason = parsed.data.reason;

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

      await transitionPayout(tx, payoutId, 'rejected');
      await tx.payoutRequest.update({
        where: { id: payoutId },
        data: {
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

      if (payout.payee.phone_number) {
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
      }
    });

    revalidatePath('/admin/payouts');
    return ok({ rejected: true });
  } catch (e: unknown) {
    console.error('[rejectPayout]', e);

    if (maybeErrorMessage(e)?.startsWith('PAYOUT_NOT_FOUND')) return err('NOT_FOUND', 'Payout not found');
    if (maybeErrorMessage(e)?.startsWith('INVALID_TRANSITION')) {
      return { data: null, error: appError('CONFLICT', getErrorMessage(e)) };
    }
    if (maybeErrorMessage(e)?.startsWith('SELF_REJECTION')) {
      return { data: null, error: appError('PAYOUT_SELF_APPROVAL', 'Cannot reject your own payout') };
    }

    reportError(e, { area: 'payouts', action: 'rejectPayout', payout_id: payoutId }); // §6.3
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ── Read ──────────────────────────────────────────────────────────────────────

export interface PayoutRow {
  id: string;
  payee: { id: string; full_name: string; role: string; phone_number: string | null };
  transaction: { id: string; listing_source: string; closed_at: Date; listing: { id: string; title: string }; closing_price: string };
  amount: string;
  status: string;
  payout_type: string;
  bank_reference_id: string | null;
  resolved_by: { full_name: string } | null;
  created_at: Date;
}

export interface PayoutStats {
  total: number;
  pending: number;
  approved: number;
  settled: number;
  rejected: number;
}

function payoutScopeWhere(actor: { id: string; role: string }): Promise<Prisma.PayoutRequestWhereInput> {
  if (actor.role !== 'city_admin') return Promise.resolve({});
  return prisma.cityAdminProfile
    .findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } })
    .then(async (cityAdmin) => {
      if (!cityAdmin) return {};
      const subcities = await prisma.subCity.findMany({ where: { city_id: cityAdmin.assigned_city_id }, select: { id: true } });
      return { transaction: { listing: { sub_city_id: { in: subcities.map((sc) => sc.id) } } } };
    });
}

export async function getPayoutStats(): Promise<ServerActionResult<PayoutStats>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'Unauthorized');
  if (!['city_finance', 'super_admin'].includes(actor.role)) return err('FORBIDDEN', 'Insufficient permissions');

  const base = await payoutScopeWhere(actor);
  const [total, pending, approved, settled, rejected] = await Promise.all([
    prisma.payoutRequest.count({ where: base }),
    prisma.payoutRequest.count({ where: { ...base, status: 'pending' } }),
    prisma.payoutRequest.count({ where: { ...base, status: 'approved' } }),
    prisma.payoutRequest.count({ where: { ...base, status: 'settled' } }),
    prisma.payoutRequest.count({ where: { ...base, status: 'rejected' } }),
  ]);

  return ok({ total, pending, approved, settled, rejected });
}

export async function getPayouts(filters?: {
  status?: string;
  payoutType?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ data: PayoutRow[] | null; total: number; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, total: 0, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!['city_finance', 'super_admin'].includes(actor.role)) {
    return { data: null, total: 0, error: appError('FORBIDDEN', 'Insufficient permissions') };
  }

  try {
    const page = Math.max(1, filters?.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters?.pageSize ?? 20));
    const scope = await payoutScopeWhere(actor);

    const whereClause: Prisma.PayoutRequestWhereInput = {
      ...scope,
      ...(filters?.status && filters.status !== '__all__' ? { status: filters.status as Prisma.PayoutRequestWhereInput['status'] } : {}),
      ...(filters?.payoutType && filters.payoutType !== '__all__' ? { payout_type: filters.payoutType as Prisma.PayoutRequestWhereInput['payout_type'] } : {}),
      ...(filters?.search?.trim()
        ? {
            OR: [
              { payee: { full_name: { contains: filters.search.trim(), mode: 'insensitive' } } },
              { transaction: { listing: { title: { contains: filters.search.trim(), mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };

    const [payouts, total] = await Promise.all([
      prisma.payoutRequest.findMany({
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
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.payoutRequest.count({ where: whereClause }),
    ]);

    const data = payouts.map((p) => ({
      ...p,
      amount: p.amount.toString(),
      transaction: {
        ...p.transaction,
        closing_price: p.transaction.closing_price.toString(),
      },
    }));

    return { data, total, error: null };
  } catch (e: unknown) {
    console.error('[getPayouts]', e);
    return { data: null, total: 0, error: appError('INTERNAL', 'Failed to fetch payouts') };
  }
}

/**
 * Bulk-approve multiple PayoutRequests (convenience wrapper for admin UI).
 * Each payout is processed inside the same atomic transaction.
 * Idempotent: already-approved rows are skipped silently.
 *
 * Administrative override — bulk-approves outside the standard verifyDeal
 * (finance.ts) flow.
 */
export async function approvePayout(payoutIds: string | string[]): Promise<ServerActionResult<{ approved: true }>> {
  const auth = await authorizeRole('payout.approve');
  if (auth.error) return { data: null, error: auth.error };

  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    const parsed = validateInput(approvePayoutSchema, { payoutIds: Array.isArray(payoutIds) ? payoutIds : [payoutIds] });
    if (parsed.error) return { data: null, error: parsed.error };
    const ids = parsed.data.payoutIds;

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

        await mustTransition(transitionPayout(tx, id, 'approved', 'pending'), 'transitionPayout approved');
        await tx.payoutRequest.update({
          where: { id },
          data: {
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

    revalidatePath('/admin/payouts');
    return ok({ approved: true });
  } catch (e: unknown) {
    console.error('[approvePayout]', e);

    if (maybeErrorMessage(e)?.startsWith('PAYOUT_NOT_FOUND')) return err('NOT_FOUND', 'One or more payouts not found');
    if (maybeErrorMessage(e)?.startsWith('INVALID_TRANSITION')) {
      return { data: null, error: appError('CONFLICT', getErrorMessage(e)) };
    }
    if (maybeErrorMessage(e)?.startsWith('SELF_APPROVAL')) {
      return { data: null, error: appError('PAYOUT_SELF_APPROVAL', 'Cannot approve your own payout') };
    }

    reportError(e, { area: 'payouts', action: 'approvePayout' }); // §6.3
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
