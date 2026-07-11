import Link from 'next/link';
import { listListings } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { MapPin, Building2 } from 'lucide-react';
import { ShareListingButton } from '@/components/subcity/ShareListingButton';

export const metadata = { title: 'My Sub-city Listings | Gezalink Portal' };

// Public site base used for quick-share links; falls back to a relative path in dev.
const PUBLIC_BASE = process.env.PUBLIC_WEB_URL ?? '';

export default async function SubCityListingsPage({
  searchParams,
}: {
  searchParams: { status?: string };
}) {
  const { status } = await searchParams;
  // listListings auto-scopes to the SubCity admin's assigned sub-city.
  const { data: listings, error } = await listListings({ status: status ?? 'active', pageSize: 50 });

  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-8">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">Listings in My Sub-city</h1>
        <p className="text-sm text-muted-foreground">Browse and quick-share the properties in your area.</p>
      </div>

      {error || !listings ? (
        <p className="text-sm text-muted-foreground">Failed to load listings.</p>
      ) : listings.length === 0 ? (
        <p className="text-sm text-muted-foreground">No listings found in your sub-city.</p>
      ) : (
        <div className="space-y-3">
          {listings.map((l: any) => {
            const shareUrl = `${PUBLIC_BASE}/en/listings/${l.id}`;
            return (
              <Card key={l.id} className="bg-card border-border shadow-none">
                <CardContent className="flex items-center justify-between gap-4 p-4">
                  <div className="min-w-0">
                    <Link href={`/dashboard/listings/${l.id}`} className="text-sm font-medium text-foreground hover:underline flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="truncate">{l.title}</span>
                    </Link>
                    <p className="text-xs text-muted-foreground mt-1">
                      {formatETB(l.price)}
                      {l.purpose === 'rent' ? ' / month' : ''}
                    </p>
                    <p className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
                      <MapPin className="h-3 w-3" />
                      {l.sub_city?.name}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline" className="bg-background border-border text-muted-foreground capitalize text-xs">
                      {String(l.status).replace(/_/g, ' ')}
                    </Badge>
                    <ShareListingButton url={shareUrl} />
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
