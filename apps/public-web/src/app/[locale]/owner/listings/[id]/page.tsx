import { ListingEditor } from '@/src/components/owner/listing-editor';
import { getOwnerListing } from '@kiraylink/api/public/owner-listings';
import { notFound } from 'next/navigation';

export default async function OwnerListingEditPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  const { data: listing, error } = await getOwnerListing(resolvedParams.id);

  if (error === 'NOT_FOUND' || !listing) {
    notFound();
  }

  if (error) {
    return <div className="p-8 text-center text-red-500">Error loading listing.</div>;
  }

  return (
    <div className="py-6">
      <ListingEditor listing={listing} />
    </div>
  );
}
