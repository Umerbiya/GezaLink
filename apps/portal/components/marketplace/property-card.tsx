import Image from 'next/image';
import { BedDouble, Bath, Maximize, MapPin } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { shouldBypassOptimizer } from '@/lib/image-opt';
import { Link } from '@/i18n/navigation';
import { cn, formatETB } from '@/lib/utils';
import { FavoriteButton } from '@/components/marketplace/favorite-button';
import type { PropertyCardData } from '@/lib/marketplace-types';

const PURPOSE_LABEL: Record<string, string> = { sale: 'For Sale', rent: 'For Rent' };

/**
 * Server-rendered listing card (SEO-friendly). Price is the dominant element;
 * hover lifts the card and zooms the photo. The only client island is the
 * FavoriteButton overlay. Accepts anything matching PropertyCardData.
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
        'group relative overflow-hidden rounded-2xl border border-border bg-card transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_14px_44px_-16px_rgba(16,40,32,0.28)]',
        className,
      )}
    >
      <div className="absolute right-3 top-3 z-10">
        <FavoriteButton listingId={data.id} />
      </div>

      <Link
        href={`/listings/${data.id}`}
        className="block rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
          {img ? (
            <Image
              src={img}
              alt={data.title}
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
              className="object-cover transition-transform duration-500 ease-out group-hover:scale-105"
              priority={priority}
              unoptimized={shouldBypassOptimizer(img)}
            />
          ) : (
            <div className="grid h-full place-items-center text-muted-foreground">
              <MapPin className="size-8" />
            </div>
          )}

          <div className="absolute left-3 top-3 flex gap-1.5">
            <span className="rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold text-foreground shadow-sm backdrop-blur">
              {purpose}
            </span>
            {data.is_boosted && (
              <span className="rounded-full bg-gold px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
                Featured
              </span>
            )}
            {!data.is_boosted && data.listing_tier === 'premium' && (
              <span className="rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold text-gold shadow-sm backdrop-blur">
                Premium
              </span>
            )}
          </div>
        </div>

        <div className="p-4">
          <p className="text-xl font-bold tracking-tight text-foreground">{formatETB(data.price)}</p>
          <h3 className="mt-1 line-clamp-1 text-sm font-medium text-foreground/90">{data.title}</h3>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" />
            <span className="line-clamp-1">{data.sub_city?.name}</span>
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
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
