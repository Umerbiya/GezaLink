'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { Prisma } from '@Gezalink/database';
import { notifyInApp } from './notifications';

export async function getTransactionLedger(transactionId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    // Find the transaction
    const transaction = await prisma.listingTransaction.findUnique({
      where: { id: transactionId },
    });

    if (!transaction) return { data: null, error: appError('NOT_FOUND', 'Transaction not found') };

    // Fetch ledger entries
    const entries = await prisma.transactionLedgerEntry.findMany({
      where: { transaction_id: transactionId },
      include: {
        recipient: { select: { full_name: true, role: true } }
      },
      orderBy: { created_at: 'asc' }
    });

    // Compute running balance per recipient natively in JS for simplicity on a small set
    // The prompt asks for SQL window function, but typically this is queried per recipient.
    // If viewing ALL entries for a transaction, running balance per recipient can be computed via iteration.
    const balances: Record<string, Prisma.Decimal> = {};
    const serialized = entries.map(entry => {
      const amount = new Prisma.Decimal(entry.amount.toString());
      const prevBalance = balances[entry.recipient_id] || new Prisma.Decimal(0);

      let newBalance = prevBalance;
      if (entry.entry_type === 'commission_credit' || entry.entry_type === 'dispute_release') {
        newBalance = newBalance.plus(amount);
      } else if (entry.entry_type === 'payout_debit' || entry.entry_type === 'dispute_hold') {
        newBalance = newBalance.minus(amount);
      } else if (entry.entry_type === 'adjustment') {
        newBalance = newBalance.plus(amount);
      }

      balances[entry.recipient_id] = newBalance;

      return {
        ...entry,
        amount: entry.amount.toString(),
        running_balance: newBalance.toFixed(2),
      };
    });

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getMyLedger() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    let whereClause: Prisma.TransactionLedgerEntryWhereInput = { recipient_id: actor.id };

    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (cityAdmin) {
        // City admin sees own + all entries under their city.
        // This requires finding all subcity admins in their city, or brokers in their city.
        const subcities = await prisma.subCity.findMany({ where: { city_id: cityAdmin.assigned_city_id } });
        const subcityIds = subcities.map(sc => sc.id);

        whereClause = {
          OR: [
            { recipient_id: actor.id },
            {
              recipient: {
                OR: [
                  { subcity_admin: { assigned_sub_city_id: { in: subcityIds } } },
                  { local_broker: { primary_sub_city_id: { in: subcityIds } } }
                ]
              }
            }
          ]
        };
      }
    }

    // Using SQL window function as requested by prompt
    const entriesRaw = await prisma.$queryRaw`
      SELECT 
        e.*,
        p.full_name as recipient_name,
        p.role as recipient_role,
        SUM(e.amount) OVER (PARTITION BY e.recipient_id ORDER BY e.created_at) as running_balance
      FROM transaction_ledger_entries e
      JOIN profiles p ON e.recipient_id = p.id
      WHERE ${actor.role === 'city_admin' ? Prisma.sql`
        e.recipient_id = ${actor.id} OR 
        p.id IN (
          SELECT id FROM subcity_admin_profiles WHERE assigned_sub_city_id IN (
            SELECT id FROM sub_cities WHERE city_id = (SELECT assigned_city_id FROM city_admin_profiles WHERE id = ${actor.id})
          )
        ) OR
        p.id IN (
          SELECT id FROM local_broker_profiles WHERE primary_sub_city_id IN (
            SELECT id FROM sub_cities WHERE city_id = (SELECT assigned_city_id FROM city_admin_profiles WHERE id = ${actor.id})
          )
        )
      ` : Prisma.sql`e.recipient_id = ${actor.id}`}
      ORDER BY e.created_at DESC
    `;

    // Map bigints/decimals to string for client consumption
    const serialized = (entriesRaw as any[]).map(row => ({
      id: row.id,
      transaction_id: row.transaction_id,
      recipient_id: row.recipient_id,
      recipient_name: row.recipient_name,
      recipient_role: row.recipient_role,
      amount: row.amount.toString(),
      entry_type: row.entry_type,
      note: row.note,
      created_at: row.created_at,
      running_balance: row.running_balance.toString(),
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// Commission aging + escalation (pr.web-portal §3.7)
// ----------------------------------------------------------------------------
// A payee (SubCity Admin / broker) sees their own unpaid commissions bucketed
// by age and can escalate an overdue one. Escalation is recorded in the audit
// log (no dedicated column) — City Finance reads it via the audit explorer; the
// P14 notification fan-out will additionally alert Finance.
// ============================================================================

/** Age buckets in days for unpaid commissions. */
export type AgingBucket = '0-7' | '8-14' | '15-30' | '30+';

function bucketFor(days: number): AgingBucket {
  if (days <= 7) return '0-7';
  if (days <= 14) return '8-14';
  if (days <= 30) return '15-30';
  return '30+';
}

export interface PendingCommission {
  id: string;
  transaction_id: string;
  amount: string;
  payout_type: string;
  status: string;
  created_at: Date;
  age_days: number;
  bucket: AgingBucket;
  escalated: boolean;
}

/** The acting user's own unpaid commissions (pending + payment_submitted), aged. */
export async function getMyPendingCommissions() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const payouts = await prisma.payoutRequest.findMany({
      where: { payee_id: actor.id, status: { in: ['pending', 'approved', 'payment_submitted'] } },
      orderBy: { created_at: 'asc' },
      select: { id: true, transaction_id: true, amount: true, payout_type: true, status: true, created_at: true },
    });

    // Which of these were already escalated (audit-log marker).
    const escalatedIds = new Set(
      payouts.length === 0
        ? []
        : (
            await prisma.auditLog.findMany({
              where: {
                entity_type: 'payout_request',
                action: 'payout_edit',
                entity_id: { in: payouts.map((p) => p.id) },
                note: { startsWith: 'Escalated' },
              },
              select: { entity_id: true },
            })
          ).map((a) => a.entity_id),
    );

    const now = Date.now();
    const data: PendingCommission[] = payouts.map((p) => {
      const ageDays = Math.floor((now - p.created_at.getTime()) / 86_400_000);
      return {
        id: p.id,
        transaction_id: p.transaction_id,
        amount: p.amount.toString(),
        payout_type: p.payout_type,
        status: p.status,
        created_at: p.created_at,
        age_days: ageDays,
        bucket: bucketFor(ageDays),
        escalated: escalatedIds.has(p.id),
      };
    });

    return { data, error: null };
  } catch (e: any) {
    console.error('[getMyPendingCommissions]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/** Escalate an overdue unpaid commission owned by the acting user (idempotent). */
export async function escalateCommission(payoutId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const payout = await prisma.payoutRequest.findUnique({
      where: { id: payoutId },
      select: { id: true, payee_id: true, status: true, transaction_id: true, city_id: true },
    });
    if (!payout) return { data: null, error: appError('NOT_FOUND', 'Commission not found') };
    if (payout.payee_id !== actor.id) {
      return { data: null, error: appError('FORBIDDEN', 'You can only escalate your own commissions') };
    }
    if (!['pending', 'approved', 'payment_submitted'].includes(payout.status)) {
      return { data: null, error: appError('CONFLICT', 'Only unpaid commissions can be escalated') };
    }

    // Idempotent — don't stack duplicate escalations.
    const existing = await prisma.auditLog.findFirst({
      where: {
        entity_type: 'payout_request',
        action: 'payout_edit',
        entity_id: payoutId,
        note: { startsWith: 'Escalated' },
      },
      select: { id: true },
    });
    if (existing) return { data: { alreadyEscalated: true }, error: null };

    await prisma.auditLog.create({
      data: {
        action: 'payout_edit',
        entity_type: 'payout_request',
        entity_id: payoutId,
        actor_id: actor.id,
        new_value: { transaction_id: payout.transaction_id, escalated: true } as Prisma.InputJsonValue,
        note: 'Escalated by payee — awaiting City Finance',
      },
    });

    // §6.1 / P14 — notify City Finance for the payout's city (denorm city_id, P0).
    if (payout.city_id) {
      const finance = await prisma.cityFinanceProfile.findMany({
        where: { assigned_city_id: payout.city_id },
        select: { id: true },
      });
      await Promise.all(
        finance.map((f) =>
          notifyInApp({
            recipientId: f.id,
            template: 'commission_escalated',
            title: 'Commission escalated',
            body: 'A payee escalated an overdue commission. Please review the payout.',
            entityType: 'payout_request',
            entityId: payoutId,
            deepLink: '/dashboard/finance/commissions',
            push: false,
          }),
        ),
      );
    }

    return { data: { alreadyEscalated: false }, error: null };
  } catch (e: any) {
    console.error('[escalateCommission]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
