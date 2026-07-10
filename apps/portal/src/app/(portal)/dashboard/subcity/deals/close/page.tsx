import { getListing } from '@Gezalink/api';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';

import { DealCloseForm } from '@/components/subcity/deal-close-form';

export const metadata = { title: 'Close Deal | Gezalink Portal' };

export default async function CloseDealPage({ searchParams }: { searchParams: { listingId?: string; showingId?: string } }) {
  const { listingId, showingId } = await searchParams;

  if (!listingId) {
    return (
      <div className="mx-auto max-w-2xl py-10 text-center">
        <p className="text-sm text-muted-foreground">
          Open the Deal Closure form from a lead or listing (missing <code>listingId</code>).
        </p>
      </div>
    );
  }

  const { data: listing } = await getListing(listingId);
  const title = (listing as { title?: string } | null)?.title ?? null;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/dashboard/subcity" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Field Operations
      </Link>
      <h1 className="text-xl font-bold tracking-tight text-foreground">Deal Closure</h1>
      <DealCloseForm listingId={listingId} listingTitle={title} showingId={showingId} />
    </div>
  );
}
