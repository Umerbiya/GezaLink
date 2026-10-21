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
  ImageOff,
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
 * photos, falling back to a single static cover otherwise.
 *
 * Badge hierarchy: the photo carries at most two state pills (sold/rented or a
 * live discount, then featured) so it never crowds the favourite button; type,
 * purpose and verification are body metadata. Spec icons carry screen-reader
 * labels, since "3 · 2" is meaningless when read aloud.
 */
export function PropertyCard({
  data,
  priority = false,
  className,
  density = 'default',
}: {
  data: PropertyCardData;
  priority?: boolean;
  className?: string;
  /** `compact` for narrow rails (recently viewed). */
  density?: 'default' | 'compact';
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
  const area = data.area_sqm ? Number(data.area_sqm) : 0;
  const compact = density === 'compact';

  const specs = [
    data.bedrooms > 0 ? { icon: BedDouble, value: data.bedrooms, label: t('specBeds', { count: data.bedrooms }) } : null,
    data.bathrooms > 0 ? { icon: Bath, value: data.bathrooms, label: t('specBaths', { count: data.bathrooms }) } : null,
    !compact && data.kitchens != null && data.kitchens > 0
      ? { icon: CookingPot, value: data.kitchens, label: t('specKitchens', { count: data.kitchens }) }
      : null,
    area > 0 ? { icon: Maximize, value: `${area} m²`, label: t('specArea', { area }) } : null,
  ].filter(Boolean) as { icon: LucideIcon; value: number | string; label: string }[];

  return (
    <article
      className={cn(
        'group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-[0_1px_2px_rgba(16,40,32,0.04)] transition-[transform,box-shadow,border-color] duration-300 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background hover:-translate-y-0.5 hover:border-foreground/10 hover:shadow-[0_14px_40px_-18px_rgba(16,40,32,0.35)] motion-reduce:hover:translate-y-0',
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
          <Link href={href} className="block outline-none" tabIndex={-1} aria-hidden>
            <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
              {images[0] ? (
                <Image
                  src={images[0]}
                  alt=""
                  fill
                  sizes={CARD_SIZES}
                  className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04] motion-reduce:group-hover:scale-100"
                  priority={priority}
                  unoptimized={shouldBypassOptimizer(images[0])}
                />
              ) : (
                <div className="grid h-full place-items-center text-muted-foreground/70">
                  <ImageOff className="size-8" />
                </div>
              )}
            </div>
          </Link>
        )}

        <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-4rem)] flex-wrap gap-1.5">
          {statusLabel ? (
            <span className="rounded-full bg-foreground/85 px-2.5 py-1 text-xs font-semibold text-background shadow-sm backdrop-blur">
              {statusLabel}
            </span>
          ) : dealActive && dealPct != null ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-danger-solid px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
              <Percent className="size-3" aria-hidden /> {t('percentOff', { pct: dealPct })}
            </span>
          ) : null}
          {data.is_boosted ? (
            <span className="rounded-full bg-gold-solid px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
              {t('featured')}
            </span>
          ) : data.listing_tier === 'premium' ? (
            <span className="rounded-full bg-card/95 px-2.5 py-1 text-xs font-semibold text-gold shadow-sm backdrop-blur">
              {t('premium')}
            </span>
          ) : null}
        </div>
      </div>

      <Link href={href} className="flex flex-1 flex-col outline-none">
        <div className={cn('flex flex-1 flex-col', compact ? 'p-3.5' : 'p-4')}>
          <div className="flex items-start justify-between gap-2">
            {dealActive && data.deal_price ? (
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p className={cn('font-bold tracking-tight text-danger', compact ? 'text-lg' : 'text-xl')}>
                  {formatEtbCompact(data.deal_price, unit)}
                </p>
                <p className="text-sm font-medium text-muted-foreground line-through">
                  {formatEtbCompact(data.price, unit)}
                </p>
              </div>
            ) : (
              <p className={cn('font-bold tracking-tight text-foreground', compact ? 'text-lg' : 'text-xl')}>
                {formatEtbCompact(data.price, unit)}
              </p>
            )}
            {verified && (
              <span
                className="mt-1 inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand"
                title={t('verified')}
              >
                <BadgeCheck className="size-4" aria-hidden />
                <span className={cn(compact && 'sr-only')}>{t('verified')}</span>
              </span>
            )}
          </div>
          {dealActive && data.deal_expires_at && (
            <div className="mt-1">
              <DiscountCountdown expiresAt={data.deal_expires_at} />
            </div>
          )}

          <h3 className="mt-1.5 line-clamp-1 text-[0.9375rem] font-semibold text-foreground">{data.title}</h3>
          <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-1">{location}</span>
          </p>

          <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-xs font-medium text-muted-foreground">
            {type && (
              <span className="inline-flex items-center gap-1">
                <type.icon className="size-3.5" aria-hidden /> {t(type.labelKey)}
              </span>
            )}
            {type && <span aria-hidden>·</span>}
            <span>{data.purpose === 'sale' ? t('forSale') : t('forRent')}</span>
            {data.is_furnished && (
              <>
                <span aria-hidden>·</span>
                <span>{t('furnished')}</span>
              </>
            )}
          </p>

          {specs.length > 0 && (
            <div className="mt-auto pt-3">
              <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
                {specs.map((s) => (
                  <li key={s.label} className="inline-flex items-center gap-1">
                    <s.icon className="size-3.5" aria-hidden />
                    <span aria-hidden>{s.value}</span>
                    <span className="sr-only">{s.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Link>
    </article>
  );
}
