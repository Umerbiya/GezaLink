import { getTransaction } from '@Gezalink/api';
import { notFound } from 'next/navigation';
import { prisma } from '@Gezalink/database';
import { AgreementDocument } from '@/components/transactions/AgreementDocument';

export async function generateMetadata({ params }: { params: Promise<{ transactionId: string }> }) {
  return { title: 'Deal Agreement | Gezalink Portal' };
}

export default async function AgreementPage({ params }: { params: Promise<{ transactionId: string }> }) {
  const resolved = await params;
  const { data: transaction, error } = await getTransaction(resolved.transactionId);

  if (error || !transaction) notFound();

  // Lease term (rentals only) — same direct-prisma pattern as the ledger page,
  // since there's no dedicated server action for a single listing's lease.
  const lease = transaction.contract_type === 'rental'
    ? await prisma.leaseContract.findFirst({
      where: { listing_id: transaction.listing_id },
      orderBy: { created_at: 'desc' },
      select: { lease_start: true, lease_end: true },
    })
    : null;

  return (
    <div className="max-w-3xl mx-auto py-2">
      <AgreementDocument transaction={transaction} lease={lease} />
    </div>
  );
}
