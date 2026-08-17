import { getListingDetail, getListingOffers, getListingVideo, getMyProfile } from '@Gezalink/api';
import { ListingDetail } from '@/components/listings/ListingDetail';
import { ListingOffers } from '@/components/listings/ListingOffers';
import { notFound, redirect } from 'next/navigation';

interface PageProps {
  params: { listingId: string };
}

export async function generateMetadata({ params }: PageProps) {
  const { listingId } = await params;
  return { title: `Listing Details | Gezalink Portal` };
}

export default async function ListingDetailPage({ params }: PageProps) {
  const { listingId } = await params;

  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin', 'local_broker'].includes(actor.role)) {
    redirect('/admin');
  }

  const { data: listing, error } = await getListingDetail(listingId);
  if (error || !listing) notFound();

  const [{ data: offers, nextCursor }, { data: video }] = await Promise.all([
    getListingOffers(listingId),
    getListingVideo(listingId),
  ]);

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ListingDetail listing={listing as any} video={video as any} actorId={actor.id} actorRole={actor.role} />
      <ListingOffers listingId={listingId} initialOffers={offers ?? []} initialCursor={nextCursor} />
    </div>
  );
}
