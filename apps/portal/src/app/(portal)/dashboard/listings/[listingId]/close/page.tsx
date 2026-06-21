import { getListing, getCompletedShowings } from '@kiraylink/api';
import { notFound, redirect } from 'next/navigation';
import { DealClosedForm } from '@/components/transactions/DealClosedForm';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

interface PageProps {
  params: { listingId: string };
}

export async function generateMetadata({ params }: PageProps) {
  return { title: `Close Deal | KirayLink Portal` };
}

export default async function CloseDealPage({ params }: PageProps) {
  const resolved = await params;
  const { data: listing, error } = await getListing(resolved.listingId);
  const { data: showings } = await getCompletedShowings(resolved.listingId);

  if (error || !listing) notFound();

  if (listing.status !== 'active') {
    return (
      <div className="flex h-full flex-col items-center justify-center space-y-4">
        <p className="text-zinc-400">Only active listings can be closed.</p>
        <Link href={`/dashboard/listings/${resolved.listingId}/edit`}>
          <Button variant="outline">Back to Listing</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex items-center gap-4">
        <Link href={`/dashboard/listings/${resolved.listingId}/edit`}>
          <Button variant="ghost" size="icon" className="text-zinc-400 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Close Deal</h1>
          <p className="text-sm text-zinc-400">
            {listing.title}
          </p>
        </div>
      </div>

      <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-6">
        <DealClosedForm listing={listing} completedShowings={showings || []} />
      </div>
    </div>
  );
}
