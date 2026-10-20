import { getMyProfile, getTransaction, getTransactionLedger } from '@Gezalink/api';
import { notFound } from 'next/navigation';
import { TransactionLedger } from '@/components/finance/TransactionLedger';

export async function generateMetadata() {
  return { title: 'Transaction | Gezalink Portal' };
}

export default async function TransactionLedgerPage({ params }: { params: Promise<{ transactionId: string }> }) {
  const resolved = await params;
  const [{ data: entries, error }, { data: transaction, error: txError }, { data: me }] = await Promise.all([
    getTransactionLedger(resolved.transactionId),
    getTransaction(resolved.transactionId),
    getMyProfile(),
  ]);

  if (error || !entries || txError || !transaction) {
    notFound();
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <TransactionLedger
        transaction={transaction}
        ledgerEntries={entries}
        canRaiseDispute={['city_admin', 'city_finance', 'super_admin'].includes(me?.role ?? '')}
      />
    </div>
  );
}
