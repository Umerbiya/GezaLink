import { getTranslations } from 'next-intl/server';
import { MapPin, ShieldCheck, CalendarClock, Hash, Tag } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { ListingActions } from '@/components/marketplace/listing-actions';
import { DiscountCountdown } from '@/components/marketplace/discount-countdown';
import { NegotiationSignal } from '@/components/marketplace/negotiation-signal';
import { formatEtb, type PriceUnit } from '@/lib/utils';

/** The image of a listing at a glance never needs more than this many state badges. */
const MAX_BADGES = 3;

/**
 * Title block of the listing page: state badges (at most three), the action cluster, the title and
 * location, and the price. The price is part of the page's own flow at every width (audit A-03),
 * not only in the rail or the mobile bar, so it is on screen with the title.
 *
 * Badge priority: state (sold / rented, else for sale / for rent), a live price drop, verified,
 * premium. "Open to offers" is deliberately not a badge: it is a quiet line under the location.
 */
export async function ListingHeader({
  id,
  title,
  purpose,
  status,
  tier,
  verified,
  dealPct,
  price,
  dealPrice,
  dealExpiresAt,
  dealActive,
  unit,
  pricePerSqm,
  where,
  posted,
  shortId,
  negotiable,
  demoted,
}: {
  id: string;
  title: string;
  purpose: string;
  status: string;
  tier: string;
  verified: boolean;
  dealPct: number | null;
  price: string;
  dealPrice: string | null;
  dealExpiresAt: string | null;
  dealActive: boolean;
  unit: PriceUnit;
  pricePerSqm: number | null;
  where: string;
  posted: string | null;
  shortId: string;
  negotiable: boolean;
  demoted: boolean;
}) {
  const t = await getTranslations('listingDetail');
  const reserved = status === 'rented' || status === 'sold';

  const badges = [
    reserved
      ? { key: 'state', variant: 'muted' as const, label: status === 'sold' ? t('sold') : t('rented') }
      : { key: 'state', variant: 'secondary' as const, label: purpose === 'sale' ? t('forSale') : t('forRent') },
    dealActive && dealPct != null ? { key: 'deal', variant: 'deal' as const, label: `-${dealPct}%` } : null,
    verified ? { key: 'verified', variant: 'success' as const, label: t('verified'), icon: true } : null,
    tier === 'premium' ? { key: 'premium', variant: 'warning' as const, label: t('premium') } : null,
  ]
    .filter((b): b is NonNullable<typeof b> => b !== null)
    .slice(0, MAX_BADGES);

  return (
    <header>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1">
          {badges.map((b) => (
            <Badge key={b.key} variant={b.variant} size="lg">
              {'icon' in b && b.icon ? <ShieldCheck aria-hidden /> : null}
              {b.label}
            </Badge>
          ))}
        </div>
        <ListingActions listingId={id} title={title} />
      </div>

      <h1 className="mt-3 text-2xl font-bold heading-1 sm:text-3xl">{title}</h1>
      <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
        <MapPin className="size-4 shrink-0 text-brand-text" aria-hidden />
        {where}
      </p>

      {/* Price: the number people came for, with its unit; a live drop leads with the new price. */}
      <div className="mt-4">
        {dealActive && dealPrice ? (
          <>
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-3xl font-bold tabular-nums text-danger-text sm:text-4xl">{formatEtb(dealPrice, unit)}</span>
              <span className="text-base font-medium tabular-nums text-muted-foreground line-through">{formatEtb(price, unit)}</span>
              {dealExpiresAt && <DiscountCountdown expiresAt={dealExpiresAt} className="text-sm" />}
            </p>
          </>
        ) : (
          <p className="text-3xl font-bold tabular-nums sm:text-4xl">{formatEtb(price, unit)}</p>
        )}
        {pricePerSqm != null && (
          <p className="mt-1 text-sm tabular-nums text-muted-foreground">{t('pricePerSqm', { price: formatEtb(pricePerSqm) })}</p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Hash className="size-3.5" aria-hidden /> {t('listingId')}: {shortId}
        </span>
        {posted && (
          <span className="inline-flex items-center gap-1">
            <CalendarClock className="size-3.5" aria-hidden /> {posted}
          </span>
        )}
        {negotiable && (
          <span className="inline-flex items-center gap-1 font-medium text-gold-text">
            <Tag className="size-3.5" aria-hidden /> {t('openToOffers')}
          </span>
        )}
      </div>
      {negotiable && <NegotiationSignal listingId={id} />}

      {/* Demotion notice (§5.3) — still available, just less prominent. */}
      {demoted && (
        <Alert role="note" className="mt-4 border-0 bg-brand-light">
          <AlertDescription>{t('demotionNotice')}</AlertDescription>
        </Alert>
      )}
    </header>
  );
}
