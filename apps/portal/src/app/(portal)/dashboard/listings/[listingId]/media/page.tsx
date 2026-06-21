import { getListing, getListingMedia, getMyProfile } from '@kiraylink/api';
import { notFound, redirect } from 'next/navigation';
import { MediaUploader } from '@/components/listings/MediaUploader';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

interface PageProps {
  params: { listingId: string };
}

export async function generateMetadata({ params }: PageProps) {
  const { listingId } = await params;
  return { title: `Manage Media | KirayLink Portal` };
}

export default async function ListingMediaPage({ params }: PageProps) {
  const { listingId } = await params;
  const [{ data: actor }, { data: listing, error }, { data: media }] = await Promise.all([
    getMyProfile(),
    getListing(listingId),
    getListingMedia(listingId),
  ]);

  if (!actor) redirect('/auth/login');
  if (error || !listing || !media) notFound();

  // Basic check for owner or admin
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
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Manage Media</h1>
          <p className="text-sm text-zinc-400">
            {listing.title} ({listing.status})
          </p>
        </div>
      </div>

      <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-6">
        <MediaUploader listingId={listingId} initialMedia={media as any} />
      </div>
    </div>
  );
}
