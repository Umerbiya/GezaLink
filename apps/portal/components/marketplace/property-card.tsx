import Image from 'next/image';
import {
  BedDouble,
  Bath,
  CookingPot,
  Maximize,
  MapPin,
  BadgeCheck,
  Percent,
  House,
  Building2,
  Building,
  Store,
  Trees,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { shouldBypassOptimizer } from '@/lib/image-opt';
import { Link } from '@/i18n/navigation';
import { cn, formatEtbCompact, priceUnitForPurpose } from '@/lib/utils';
import { FavoriteButton } from '@/components/marketplace/favorite-button';
import { CardImageCarousel } from '@/components/marketplace/card-image-carousel';
import { DiscountCountdown } from '@/components/marketplace/discount-countdown';
import { isDiscountActive, discountPercent } from '@/lib/discount';
import type { PropertyCardData } from '@/lib/marketplace-types';

const CARD_SIZES = '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw';

// Property-type glyph + i18n label key, mirroring the mobile card's leading type
// badge (`property-card.tsx:31-37`). Web listing types are lowercase.
const TYPE_META: Record<string, { labelKey: string; icon: LucideIcon }> = {
  house: { labelKey: 'typeHouse', icon: House },
  apartment: { labelKey: 'typeApartment', icon: Building2 },
  condo: { labelKey: 'typeCondo', icon: Building },
  commercial: { labelKey: 'typeCommercial', icon: Store },
  land: { labelKey: 'typeLand', icon: Trees },
};

/**
 * Listing card (SEO-friendly). Price is the dominant element; hover lifts the
 * card. The image area is a swipeable carousel (L3) when a listing has several
 * photos, falling back to a single static cover otherwise. Badge/body set
 * mirrors the mobile feed card (type · discount · boosted · verified;
 * struck+discounted price with countdown; subcity, city; beds/baths/kitchens/area).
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
  const t = useTranslations('card');
  const href = `/listings/${data.id}`;
  const cover = resolveMediaUrl(data.primary_image_url);
  const gallery = (data.image_urls ?? [])
    .map((u) => resolveMediaUrl(u))
    .filter((u): u is string => Boolean(u));
  const images = gallery.length ? gallery : cover ? [cover] : [];
  const type = TYPE_META[data.property_type];

  // Read-time deal evaluation (G9) — pure function of (deal_price, deal_expires_at).
  const deal = { price: data.price, dealPrice: data.deal_price ?? null, dealExpiresAt: data.deal_expires_at ?? null };
  const dealActive = isDiscountActive(deal);
  const dealPct = discountPercent(deal);

  const unit = priceUnitForPurpose(data.purpose);
  const verified = data.ownership_verification_status === 'verified';
  const statusLabel = data.status === 'sold' ? t('sold') : data.status === 'rented' ? t('rented') : undefined;
  const location = data.city_name ? `${data.sub_city?.name}, ${data.city_name}` : data.sub_city?.name;

  return (
    <article
      className={cn(
        'group relative overflow-hidden rounded-2xl border border-border bg-card transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_14px_44px_-16px_rgba(16,40,32,0.28)]',
        className,
      )}
    >
      <div className="absolute right-3 top-3 z-20">
        <FavoriteButton listingId={data.id} />
      </div>

      <div className="relative">
        {images.length > 1 ? (
          <CardImageCarousel images={images} alt={data.title} href={href} priority={priority} sizes={CARD_SIZES} />
        ) : (
          <Link href={href} className="block outline-none">
            <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
              {images[0] ? (
                <Image
                  src={images[0]}
                  alt={data.title}
                  fill
                  sizes={CARD_SIZES}
                  className="object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                  priority={priority}
                  unoptimized={shouldBypassOptimizer(images[0])}
                />
              ) : (
                <div className="grid h-full place-items-center text-muted-foreground">
                  <MapPin className="size-8" />
                </div>
              )}
            </div>
          </Link>
        )}

        <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap gap-1.5">
          {statusLabel ? (
            <span className="rounded-full bg-foreground/85 px-2.5 py-1 text-xs font-semibold text-background shadow-sm backdrop-blur">
              {statusLabel}
            </span>
          ) : null}
          {type && (
            <span className="flex items-center gap-1 rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold text-foreground shadow-sm backdrop-blur">
              <type.icon className="size-3.5" /> {t(type.labelKey)}
            </span>
          )}
          <span className="rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold text-foreground shadow-sm backdrop-blur">
            {data.purpose === 'sale' ? t('forSale') : t('forRent')}
          </span>
          {dealActive && dealPct != null && (
            <span className="flex items-center gap-1 rounded-full bg-[var(--danger)] px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
              <Percent className="size-3" /> {t('percentOff', { pct: dealPct })}
            </span>
          )}
          {data.is_boosted && (
            <span className="rounded-full bg-gold px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
              {t('featured')}
            </span>
          )}
          {!data.is_boosted && data.listing_tier === 'premium' && (
            <span className="rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold text-gold shadow-sm backdrop-blur">
              {t('premium')}
            </span>
          )}
          {verified && (
            <span className="flex items-center gap-1 rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold text-brand shadow-sm backdrop-blur">
              <BadgeCheck className="size-3.5" /> {t('verified')}
            </span>
          )}
        </div>
      </div>

      <Link href={href} className="block outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
        <div className="p-4">
          {dealActive && data.deal_price ? (
            <div className="flex flex-wrap items-baseline gap-2">
              <p className="text-xl font-bold tracking-tight text-[var(--danger)]">{formatEtbCompact(data.deal_price, unit)}</p>
              <p className="text-sm font-medium text-muted-foreground line-through">{formatEtbCompact(data.price, unit)}</p>
              {data.deal_expires_at && <DiscountCountdown expiresAt={data.deal_expires_at} />}
            </div>
          ) : (
            <p className="text-xl font-bold tracking-tight text-foreground">{formatEtbCompact(data.price, unit)}</p>
          )}
          <h3 className="mt-1 line-clamp-1 text-sm font-medium text-foreground/90">{data.title}</h3>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" />
            <span className="line-clamp-1">{location}</span>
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
            {data.kitchens != null && data.kitchens > 0 && (
              <span className="flex items-center gap-1">
                <CookingPot className="size-3.5" /> {data.kitchens}
              </span>
            )}
            {data.area_sqm && (
              <span className="flex items-center gap-1">
                <Maximize className="size-3.5" /> {data.area_sqm} m²
              </span>
            )}
            {data.is_furnished && <span className="text-foreground/70">· {t('furnished')}</span>}
          </div>
        </div>
      </Link>
    </article>
  );
}
