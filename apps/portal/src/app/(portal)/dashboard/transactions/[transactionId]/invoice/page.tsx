import { getTransaction } from '@Gezalink/api';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Clock } from 'lucide-react';
import { InvoiceDocument } from '@/components/transactions/InvoiceDocument';

export async function generateMetadata() {
  return { title: 'Invoice | Gezalink Portal' };
}

export default async function InvoicePage({ params }: { params: Promise<{ transactionId: string }> }) {
  const resolved = await params;
  const { data: transaction, error } = await getTransaction(resolved.transactionId);

  if (error || !transaction) notFound();

  // The invoice only exists once City Finance verifies the deal (Stage 10).
  if (!transaction.invoice) {
    return (
      <div className="max-w-xl mx-auto py-16 flex flex-col items-center text-center space-y-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10">
          <Clock className="h-6 w-6 text-amber-400" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-foreground">Invoice not issued yet</h1>
          <p className="text-sm text-muted-foreground mt-1 max-w-md">
            The official invoice is generated automatically when City Finance verifies this deal&rsquo;s
            payment. Check back once the deal status is <span className="font-medium">Verified</span>.
          </p>
        </div>
        <Link href={`/dashboard/transactions/${resolved.transactionId}`}>
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Transaction
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto py-2">
      <InvoiceDocument transaction={{ ...transaction, invoice: transaction.invoice }} />
    </div>
  );
}
