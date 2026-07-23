import Image from 'next/image';
import { MessageSquare } from 'lucide-react';
import { getTenantProfile, getTenantLeads } from '@Gezalink/api/public/tenant-account';
import { Link } from '@/i18n/navigation';
import { formatETB } from '@/lib/utils';
import { shouldBypassOptimizer } from '@/lib/image-opt';

export default async function AccountLeadsPage() {
  const { data: profile } = await getTenantProfile();
  const { data: leads } = profile ? await getTenantLeads(profile.id) : { data: [] as any[] };
  const items = leads ?? [];

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">My enquiries</h1>

      {items.length === 0 ? (
        <div className="mt-6 grid place-items-center rounded-xl border border-dashed border-border py-16 text-center">
          <MessageSquare className="size-10 text-muted-foreground" />
          <p className="mt-4 text-lg font-medium">No enquiries yet</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            When you contact an agent about a listing, it’ll appear here.
          </p>
          <Link href="/listings" className="mt-4 text-sm font-medium text-primary hover:underline">
            Browse listings
          </Link>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-border rounded-xl border border-border">
          {items.map((lead) => {
            const img: string | null = lead.listing?.media?.[0]?.watermarked_url ?? null;
            return (
              <li key={lead.id} className="flex items-center gap-4 p-4">
                <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-md bg-muted">
                  {img && (
                    <Image
                      src={img}
                      alt=""
                      fill
                      sizes="80px"
                      className="object-cover"
                      unoptimized={shouldBypassOptimizer(img)}
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{lead.listing?.title ?? 'Listing'}</p>
                  {lead.listing?.price != null && (
                    <p className="text-sm text-muted-foreground">{formatETB(String(lead.listing.price))}</p>
                  )}
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Enquired {new Date(lead.created_at).toLocaleDateString()}
                  </p>
                </div>
                {lead.listing_id && (
                  <Link
                    href={`/listings/${lead.listing_id}`}
                    className="shrink-0 text-sm font-medium text-primary hover:underline"
                  >
                    View
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
