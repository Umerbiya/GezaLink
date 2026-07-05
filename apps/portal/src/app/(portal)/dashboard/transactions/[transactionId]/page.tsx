import { getTransactionLedger } from '@Gezalink/api';
import { notFound } from 'next/navigation';
import { TransactionLedger } from '@/components/finance/TransactionLedger';
import { prisma } from '@Gezalink/database';

export async function generateMetadata({ params }: { params: { transactionId: string } }) {
  return { title: 'Transaction Ledger | Gezalink Portal' };
}

export default async function TransactionLedgerPage({ params }: { params: { transactionId: string } }) {
  const resolved = await params;
  const { data: entries, error } = await getTransactionLedger(resolved.transactionId);

  if (error || !entries) {
    notFound();
  }

  // We need the transaction for header info, get it from DB directly here since it's a server component
  const transaction = await prisma.listingTransaction.findUnique({
    where: { id: resolved.transactionId }
  });

  if (!transaction) notFound();

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <TransactionLedger transaction={transaction} ledgerEntries={entries} />
    </div>
  );
}
