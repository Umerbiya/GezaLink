import { getFieldReviewListing } from '@Gezalink/api';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { ListingReviewActions } from '@/components/subcity/listing-review-actions';
import { mediaUrl } from '@/components/subcity/field-ui';

export const metadata = { title: 'Listing Review | Gezalink Portal' };

function Field({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className="flex justify-between gap-3 py-1.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-right text-sm font-medium text-foreground">{value || value === 0 ? value : '—'}</span>
    </div>
  );
}

export default async function ListingReviewDetailPage({ params }: { params: { id: string } }) {
  const { id } = await params;
  const { data: l, error } = await getFieldReviewListing(id);
  if (error || !l) notFound();

  const images = l.images.map(mediaUrl).filter(Boolean) as string[];
  const price = Number(l.price);

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-24">
      <Link href="/dashboard/subcity/listings/review" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Listing Review
      </Link>

      {/* Photo carousel */}
      {images.length > 0 ? (
        <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1">
          {images.map((u) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={u} src={u} alt={l.title} className="h-56 w-72 shrink-0 snap-center rounded-xl object-cover" />
          ))}
        </div>
      ) : (
        <div className="h-40 rounded-xl bg-muted" />
      )}

      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-foreground">{l.title}</h1>
          <p className="text-sm text-muted-foreground">
            {l.subcity_name}, {l.city_name}
            {l.woreda ? ` · Woreda ${l.woreda}` : ''}
          </p>
        </div>
        {l.is_resubmission ? <Badge variant="outline">Resubmission</Badge> : null}
      </div>

      {l.is_resubmission && l.rejection_reason ? (
        <Card className="border-amber-500/30 bg-amber-500/5 p-4">
          <p className="text-sm font-semibold text-amber-600">Previous rejection reason</p>
          <p className="mt-1 text-sm text-foreground">{l.rejection_reason}</p>
        </Card>
      ) : null}

      <Card className="p-4">
        <Field label="Price" value={`ETB ${price.toLocaleString()}${l.purpose === 'rent' ? ' / month' : ''}`} />
        <Field label="Listing Type" value={l.purpose === 'rent' ? 'For Rent' : 'For Sale'} />
        <Field label="Property Type" value={l.property_type} />
        <Field label="Bedrooms" value={l.bedrooms} />
        <Field label="Bathrooms" value={l.bathrooms} />
        <Field label="Size (sqm)" value={l.area_sqm} />
      </Card>

      {l.description ? (
        <Card className="p-4">
          <h2 className="mb-1 text-sm font-semibold text-foreground">Description</h2>
          <p className="text-sm leading-6 text-muted-foreground">{l.description}</p>
        </Card>
      ) : null}

      <Card className="p-4">
        <h2 className="mb-1 text-sm font-semibold text-foreground">Broker</h2>
        <Field label="Name" value={l.broker_name} />
        <Field label="Phone" value={l.broker_phone} />
      </Card>

      {l.status === 'pending_verification' || l.is_resubmission ? <ListingReviewActions listingId={l.id} /> : null}
    </div>
  );
}
