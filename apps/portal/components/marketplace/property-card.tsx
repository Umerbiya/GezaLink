import Image from 'next/image';
import { BedDouble, Bath, Maximize, MapPin } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { cn, formatETB } from '@/lib/utils';
import { FavoriteButton } from '@/components/marketplace/favorite-button';
import type { PropertyCardData } from '@/lib/marketplace-types';

const PURPOSE_LABEL: Record<string, string> = { sale: 'For Sale', rent: 'For Rent' };

/**
 * Server-rendered listing card (SEO-friendly). The only client island is the
 * FavoriteButton overlay. Accepts any object matching PropertyCardData —
 * SearchListingResult and SimilarListing are both structurally compatible.
 */
export function PropertyCard({
  data,
  priority = false,
  className,
}: {
  data: PropertyCardData;
  priority?: boolean;
  className?: string;
}) {
  const img = resolveMediaUrl(data.primary_image_url);
  const purpose = PURPOSE_LABEL[data.purpose] ?? data.purpose;

  return (
    <article
      className={cn(
        'group relative overflow-hidden rounded-xl border border-border bg-card transition-shadow hover:shadow-md',
        className,
      )}
    >
      <div className="absolute right-2.5 top-2.5 z-10">
        <FavoriteButton listingId={data.id} />
      </div>

      <Link href={`/listings/${data.id}`} className="block">
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
          {img ? (
            <Image
              src={img}
              alt={data.title}
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
              className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              priority={priority}
            />
          ) : (
            <div className="grid h-full place-items-center text-muted-foreground">
              <MapPin className="size-8" />
            </div>
          )}

          <div className="absolute left-2.5 top-2.5 flex gap-1.5">
            <Badge variant="secondary" className="backdrop-blur">{purpose}</Badge>
            {data.is_boosted && (
              <Badge className="bg-amber-500 text-white hover:bg-amber-500">Featured</Badge>
            )}
            {data.listing_tier === 'premium' && (
              <Badge variant="outline" className="bg-background/80 backdrop-blur">Premium</Badge>
            )}
          </div>
        </div>

        <div className="space-y-1.5 p-3">
          <p className="text-lg font-bold tracking-tight">{formatETB(data.price)}</p>
          <h3 className="line-clamp-1 text-sm font-medium">{data.title}</h3>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" />
            <span className="line-clamp-1">{data.sub_city?.name}</span>
          </p>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-muted-foreground">
            {data.bedrooms > 0 && (
              <span className="flex items-center gap-1">
                <BedDouble className="size-3.5" /> {data.bedrooms}
              </span>
            )}
            {data.bathrooms > 0 && (
              <span className="flex items-center gap-1">
                <Bath className="size-3.5" /> {data.bathrooms}
              </span>
            )}
            {data.area_sqm && (
              <span className="flex items-center gap-1">
                <Maximize className="size-3.5" /> {data.area_sqm} m²
              </span>
            )}
            {data.is_furnished && <span className="text-foreground/70">· Furnished</span>}
          </div>
        </div>
      </Link>
    </article>
  );
}
