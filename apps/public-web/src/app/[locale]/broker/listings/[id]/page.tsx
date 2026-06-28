import { BrokerListingEditor } from '@/src/components/broker-listing-editor';
import { getBrokerListing } from '@kiraylink/api/public/broker';
import { notFound } from 'next/navigation';

export default async function BrokerListingEditPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  const { data: listing, error } = await getBrokerListing(resolvedParams.id);

  if (error === 'NOT_FOUND' || !listing) {
    notFound();
  }

  if (error) {
    return <div className="p-8 text-center text-red-500">Error loading listing.</div>;
  }

  return (
    <div className="py-6">
      <BrokerListingEditor listing={listing} />
    </div>
  );
}
