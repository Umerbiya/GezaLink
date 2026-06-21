import { getMyProfile, getListing, getOwnershipVerifications } from '@kiraylink/api';
import { notFound, redirect } from 'next/navigation';
import { OwnershipVerificationQueue } from '@/components/listings/OwnershipVerificationQueue';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

interface PageProps {
  params: { listingId: string };
}

export async function generateMetadata({ params }: PageProps) {
  return { title: `Ownership Verification | KirayLink Portal` };
}

export default async function VerifyOwnershipPage({ params }: PageProps) {
  const { listingId } = await params;
  const [{ data: actor }, { data: listing, error }, { data: docs }] = await Promise.all([
    getMyProfile(),
    getListing(listingId),
    getOwnershipVerifications(listingId),
  ]);

  if (!actor) redirect('/auth/login');
  if (error || !listing || !docs) notFound();

  if (listing.owner_id !== actor.id && !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
    redirect('/dashboard/listings');
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex items-center gap-4">
        <Link href={`/dashboard/listings/${listingId}/edit`}>
          <Button variant="ghost" size="icon" className="text-zinc-400 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Ownership Verification</h1>
          <p className="text-sm text-zinc-400">
            {listing.title} ({listing.status})
          </p>
        </div>
      </div>

      <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-6">
        <OwnershipVerificationQueue listingId={listingId} docs={docs} actorRole={actor.role} />
      </div>
    </div>
  );
}
