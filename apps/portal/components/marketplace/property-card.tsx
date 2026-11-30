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
import { Badge } from '@/components/ui/badge';
import { FavoriteButton } from '@/components/marketplace/favorite-button';
import { CardImageCarousel } from '@/components/marketplace/card-image-carousel';
import { DiscountCountdown } from '@/components/marketplace/discount-countdown';
import { SafeImage } from '@/components/marketplace/safe-image';
import { isDiscountActive, discountPercent } from '@/lib/discount';
import { isNewListing } from '@/lib/listing-age';
import type { PropertyCardData } from '@/lib/marketplace-types';

/**
 * `sizes` per layout, so the browser picks an image for the column the card is really in
 * (audit C-21): the default grid is 1 / 2 / 3 / 4 columns and stops growing at the 1280 px
 * container; the map pane is 46 % / 40 % of the viewport; the rail is five columns.
 */
export const CARD_SIZES = {
  grid: '(max-width: 639px) 100vw, (max-width: 1023px) 50vw, (max-width: 1279px) 33vw, 320px',
  'map-pane': '(max-width: 639px) 100vw, (max-width: 1023px) 50vw, (max-width: 1279px) 46vw, 20vw',
  rail: '(max-width: 419px) 100vw, (max-width: 767px) 50vw, (max-width: 1023px) 33vw, 256px',
} as const;
export type CardSizes = keyof typeof CARD_SIZES;

// Property-type glyph + i18n label key. Web listing types are lowercase.
const TYPE_META: Record<string, { labelKey: string; icon: LucideIcon }> = {
  house: { labelKey: 'typeHouse', icon: House },
  apartment: { labelKey: 'typeApartment', icon: Building2 },
  condo: { labelKey: 'typeCondo', icon: Building },
  commercial: { labelKey: 'typeCommercial', icon: Store },
  land: { labelKey: 'typeLand', icon: Trees },
};

/** The image carries at most this many state pills, so it never crowds the favourite button. */
const MAX_IMAGE_BADGES = 2;

/**
 * Listing card (SEO-friendly). Four tiers, nothing else: price · title · location · specs, with
 * the property type leading the specs row (a plot of land has no bedrooms to lead with). Price is
 * the dominant element. The image is a swipeable carousel when a listing has several photos.
 *
 * Image pills, in priority order and capped at two: sold/rented or a live discount, then
 * featured/premium, then "New" (first seven days). Verification is a compact mark beside the
 * price. Spec icons carry screen-reader labels, since "3 · 2" is meaningless when read aloud.
 */
export function PropertyCard({
  data,
  priority = false,
  className,
  density = 'default',
  sizes = 'grid',
  headingLevel = 'h3',
}: {
  data: PropertyCardData;
  priority?: boolean;
  className?: string;
  /** `compact` for narrow rails (recently viewed). */
  density?: 'default' | 'compact';
  /** Which layout the card sits in; picks the image `sizes`. */
  sizes?: CardSizes;
  /** `h2` where the card is a direct child of the page's `h1` (the results list); `h3` under a section heading. */
  headingLevel?: 'h2' | 'h3';
}) {
  const t = useTranslations('card');
  const Heading = headingLevel;
  const href = `/listings/${data.id}`;
  const cover = resolveMediaUrl(data.primary_image_url);
  const gallery = (data.image_urls ?? [])
    .map((u) => resolveMediaUrl(u))
    .filter((u): u is string => Boolean(u));
  const images = gallery.length ? gallery : cover ? [cover] : [];
  const imageSizes = CARD_SIZES[sizes];
  const type = TYPE_META[data.property_type];

  // Read-time deal evaluation (G9): a pure function of (deal_price, deal_expires_at).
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

  const pills: React.ReactNode[] = [];
  if (statusLabel) {
    pills.push(<Badge key="status" variant="muted" size="lg">{statusLabel}</Badge>);
  } else if (dealActive && dealPct != null) {
    pills.push(
      <Badge key="deal" variant="deal" size="lg">
        <Percent aria-hidden /> {t('percentOff', { pct: dealPct })}
      </Badge>,
    );
  }
  if (data.is_boosted) {
    pills.push(<Badge key="tier" variant="warning" size="lg">{t('featured')}</Badge>);
  } else if (data.listing_tier === 'premium') {
    pills.push(<Badge key="tier" variant="warning" size="lg">{t('premium')}</Badge>);
  }
  if (!statusLabel && isNewListing(data.activated_at)) {
    pills.push(<Badge key="new" variant="success" size="lg">{t('new')}</Badge>);
  }

  return (
    <article
      className={cn(
        // A ring only for *keyboard* focus: `focus-within` also matched the pointer focus a tap on
        // the heart leaves behind (audit C-20).
        'group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-[0_1px_2px_rgba(16,40,32,0.04)] transition-[transform,box-shadow,border-color] duration-300 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-background has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ring has-[button:focus-visible]:ring-offset-2 has-[button:focus-visible]:ring-offset-background hover:-translate-y-0.5 hover:border-foreground/10 hover:shadow-[0_14px_40px_-18px_rgba(16,40,32,0.35)] motion-reduce:hover:translate-y-0',
        className,
      )}
    >
      <div className="absolute right-3 top-3 z-20">
        <FavoriteButton listingId={data.id} />
      </div>

      <div className="relative">
        {images.length > 1 ? (
          <CardImageCarousel images={images} alt={data.title} href={href} priority={priority} sizes={imageSizes} />
        ) : (
          <Link href={href} className="block outline-none" tabIndex={-1} aria-hidden>
            <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
              <SafeImage
                src={images[0] ?? ''}
                alt=""
                sizes={imageSizes}
                className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04] motion-reduce:group-hover:scale-100"
                priority={priority}
                unoptimized={shouldBypassOptimizer(images[0])}
              />
            </div>
          </Link>
        )}

        {pills.length > 0 && (
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-4.5rem)] flex-wrap gap-1.5">
            {pills.slice(0, MAX_IMAGE_BADGES)}
          </div>
        )}
      </div>

      <Link href={href} className="flex flex-1 flex-col outline-none">
        <div className={cn('flex flex-1 flex-col', compact ? 'p-3.5' : 'p-4')}>
          <div className="flex items-start justify-between gap-2">
            {dealActive && data.deal_price ? (
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p className={cn('font-bold tracking-tight text-danger-text', compact ? 'text-lg' : 'text-xl')}>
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
              <Badge variant="success" className="mt-0.5" title={t('verified')}>
                <BadgeCheck aria-hidden />
                <span className={cn(compact && 'sr-only')}>{t('verified')}</span>
              </Badge>
            )}
          </div>
          {dealActive && data.deal_expires_at && (
            <div className="mt-1">
              <DiscountCountdown expiresAt={data.deal_expires_at} />
            </div>
          )}

          <Heading className="mt-1.5 line-clamp-1 text-[0.9375rem] font-semibold text-foreground">{data.title}</Heading>
          <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-1">{location}</span>
          </p>

          {(type || specs.length > 0) && (
            <div className="mt-auto pt-3">
              <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-sm text-muted-foreground">
                {type && (
                  <li className="inline-flex items-center gap-1 font-medium text-foreground/80">
                    <type.icon className="size-4" aria-hidden /> {t(type.labelKey)}
                  </li>
                )}
                {specs.map((s) => (
                  <li key={s.label} className="inline-flex items-center gap-1">
                    <s.icon className="size-4" aria-hidden />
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
