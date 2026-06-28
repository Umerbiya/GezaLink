import { getBrokerListing } from '@kiraylink/api/public/broker';
import { getOwnerListingMedia } from '@kiraylink/api/public/owner-media';
import { MediaManager } from '@/src/components/owner/media-manager';
import { notFound, redirect } from 'next/navigation';
import { ChevronLeft, Image as ImageIcon } from 'lucide-react';
import Link from 'next/link';

export default async function OwnerMediaPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  
  // Verify ownership and existence
  const { data: listing, error: listingError } = await getBrokerListing(resolvedParams.id);
  
  if (listingError === 'NOT_FOUND' || !listing) {
    notFound();
  }

  if (listingError === 'UNAUTHENTICATED') {
    redirect('/auth/login');
  }

  const { data: media, error: mediaError } = await getOwnerListingMedia(resolvedParams.id);

  if (mediaError) {
    return <div className="p-8 text-center text-rose-500">Error loading media.</div>;
  }

  return (
    <div className="max-w-5xl mx-auto space-y-8 py-6">
      <div className="flex items-center gap-4 border-b border-slate-200 pb-6">
        <Link href={`/broker/listings/${resolvedParams.id}`} className="text-slate-400 hover:text-slate-900 transition-colors">
          <ChevronLeft size={24} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ImageIcon className="text-indigo-600" size={24} />
            Manage Photos
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {listing.title} • {listing.status.replace('_', ' ').toUpperCase()}
          </p>
        </div>
      </div>

      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
        <strong>Note:</strong> All uploaded photos will be automatically watermarked with the KirayLink logo. 
        Please ensure you own the rights to the photos. Watermarking may take a few seconds after upload.
      </div>

      <MediaManager listingId={resolvedParams.id} initialMedia={media || []} />
    </div>
  );
}
