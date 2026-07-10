import { getFieldReviewListings } from '@Gezalink/api';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { FilterTabs } from '@/components/subcity/filter-tabs';
import { mediaUrl } from '@/components/subcity/field-ui';

export const metadata = { title: 'Listing Review | Gezalink Portal' };

function fmtEtb(v: string) {
  const n = Number(v);
  return `ETB ${Number.isFinite(n) ? n.toLocaleString() : v}`;
}

export default async function ListingReviewPage({ searchParams }: { searchParams: { status?: string } }) {
  const { status = 'pending' } = await searchParams;
  const { data: listings, error } = await getFieldReviewListings(status);

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">Listing Review</h1>
        <p className="text-sm text-muted-foreground">Approve or reject broker listings awaiting review.</p>
      </div>

      <FilterTabs
        basePath="/dashboard/subcity/listings/review"
        current={status}
        options={[
          { value: 'pending', label: 'Pending' },
          { value: 'approved', label: 'Approved' },
          { value: 'rejected', label: 'Rejected' },
          { value: 'all', label: 'All' },
        ]}
      />

      {error ? (
        <p className="text-sm text-destructive">Could not load listings.</p>
      ) : listings && listings.length > 0 ? (
        <div className="space-y-3">
          {listings.map((l) => {
            const cover = mediaUrl(l.cover_url);
            return (
              <Link key={l.id} href={`/dashboard/subcity/listings/review/${l.id}`}>
                <Card className="flex gap-3 p-3 transition-colors hover:bg-muted/50">
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt={l.title} className="h-20 w-20 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <div className="h-20 w-20 shrink-0 rounded-lg bg-muted" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate font-semibold text-foreground">{l.title}</p>
                      {l.is_resubmission ? <Badge variant="outline">Resubmission</Badge> : null}
                    </div>
                    <p className="mt-0.5 text-sm font-medium text-muted-foreground">
                      {fmtEtb(l.price)}
                      {l.purpose === 'rent' ? ' / month' : ''}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {l.broker_name} · {new Date(l.created_at).toLocaleDateString()}
                    </p>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">No listings found.</p>
      )}
    </div>
  );
}
