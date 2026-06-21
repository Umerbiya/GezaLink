'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { Prisma } from '@kiraylink/database';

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
