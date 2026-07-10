import { getMyLedger } from '@Gezalink/api';
import { notFound } from 'next/navigation';
import { MyLedger } from '@/components/finance/MyLedger';

export const metadata = { title: 'My Ledger | Gezalink Portal' };

export default async function MyLedgerPage() {
  const { data: entries, error } = await getMyLedger();

  if (error || !entries) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load ledger: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <MyLedger ledgerEntries={entries} />
    </div>
  );
}
