'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';

export type Result<T = void> = { data?: T; error?: string };

async function assertBrokerSession() {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { user: null, error: 'UNAUTHENTICATED' as const };

  const broker = await prisma.localBrokerProfile.findUnique({
    where: { id: user.id },
  });
  if (!broker) return { user: null, error: 'UNAUTHORIZED' as const };

  return { user, broker, error: null };
}

export type CommissionSummary = {
  lifetime_earnings: string;
  pending_payout: string;
  settled_this_month: string;
  history: any[]; // The table data
};
// permissions: n/a — a broker's own commissions: assertBrokerSession requires a local_broker profile and every aggregate is filtered by that broker's id (reads only)
export async function getBrokerCommissions(): Promise<Result<CommissionSummary>> {
  const { user, broker, error } = await assertBrokerSession();
  if (error || !user || !broker) return { error: error || 'UNAUTHORIZED' };

  try {
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const [lifetime, pending, settledMonth, historyEntries] = await Promise.all([
      prisma.transactionLedgerEntry.aggregate({
        where: { recipient_id: broker.id, entry_type: 'commission_credit' },
        _sum: { amount: true },
      }),
      prisma.payoutRequest.aggregate({
        where: {
          payee_id: broker.id,
          payout_type: 'broker',
          status: { in: ['pending', 'approved'] },
        },
        _sum: { amount: true },
      }),
      prisma.transactionLedgerEntry.aggregate({
        where: {
          recipient_id: broker.id,
          entry_type: 'payout_debit',
          created_at: { gte: startOfMonth },
        },
        _sum: { amount: true },
      }),
      prisma.transactionLedgerEntry.findMany({
        where: { recipient_id: broker.id, entry_type: 'commission_credit' },
        include: {
          transaction: {
            include: {
              listing: { select: { title: true } },
              payout_requests: {
                where: { payee_id: broker.id },
              },
            },
          },
        },
        orderBy: { created_at: 'desc' },
      }),
    ]);

    const history = historyEntries.map(entry => {
      const payout = entry.transaction?.payout_requests[0];
      const commissionPercent = entry.transaction
        ? (Number(entry.amount) / Number(entry.transaction.closing_price) * 100).toFixed(1)
        : '0.0';

      return {
        id: entry.id,
        transaction_id: entry.transaction_id,
        listing_title: entry.transaction?.listing.title || 'Unknown Listing',
        closing_price: entry.transaction?.closing_price.toString() || '0.00',
        amount: entry.amount.toString(),
        commission_percent: commissionPercent,
        status: payout ? payout.status : 'pending',
        closed_at: entry.transaction?.closed_at,
        payout_reference: payout?.bank_reference_id || null,
        payout_id: payout?.id || null,
      };
    });

    return {
      data: {
        lifetime_earnings: lifetime._sum.amount?.toString() ?? '0.00',
        pending_payout: pending._sum.amount?.toString() ?? '0.00',
        settled_this_month: settledMonth._sum.amount?.toString() ?? '0.00',
        history,
      },
    };
  } catch (err: unknown) {
    console.error('getBrokerCommissions error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
// permissions: n/a — a broker's own commissions: assertBrokerSession requires a local_broker profile and every aggregate is filtered by that broker's id (reads only)
// permissions: n/a — a broker's own transaction: assertBrokerSession requires a local_broker profile and the row is refused unless the broker has a ledger entry on it (reads only)
export async function getBrokerTransactionDetail(transactionId: string): Promise<Result<any>> {
  const { user, broker, error } = await assertBrokerSession();
  if (error || !user || !broker) return { error: error || 'UNAUTHORIZED' };

  try {
    const transaction = await prisma.listingTransaction.findUnique({
      where: { id: transactionId },
      include: {
        listing: { select: { title: true, is_boosted: true, listing_tier: true } },
        ledger_entries: {
          where: { recipient_id: broker.id },
          orderBy: { created_at: 'asc' },
        },
        payout_requests: {
          where: { payee_id: broker.id },
        },
      },
    });

    if (!transaction) return { error: 'NOT_FOUND' };

    // Security check: ensure broker has ledger entries for this transaction, otherwise they shouldn't see it
    if (transaction.ledger_entries.length === 0) return { error: 'UNAUTHORIZED' };

    return { data: transaction };
  } catch (err: unknown) {
    console.error('getBrokerTransactionDetail error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
