import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import {
  BedDouble,
  Bath,
  Maximize,
  Building2,
  MapPin,
  ShieldCheck,
  ChevronRight,
  CalendarClock,
  Hash,
  CookingPot,
  Tag,
  GraduationCap,
  Hospital,
  Store,
  type LucideIcon,
} from 'lucide-react';
import { getListingDetail, getSimilarListings } from '@Gezalink/api/public/listing-detail';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { formatEtb, formatFloor, priceUnitForPurpose } from '@/lib/utils';
import { isDiscountActive, discountPercent } from '@/lib/discount';
import { JsonLd } from '@/components/marketplace/json-ld';
import { ListingGallery } from '@/components/marketplace/listing-gallery';
import { ListingContact } from '@/components/marketplace/listing-contact';
import { ListingDescription } from '@/components/marketplace/listing-description';
import { AmenitiesGrid } from '@/components/marketplace/amenities-grid';
import { LocationMap } from '@/components/marketplace/location-map';
import { ReportListing } from '@/components/marketplace/report-listing';
import { ShareButton } from '@/components/marketplace/share-button';
import { FavoriteButton } from '@/components/marketplace/favorite-button';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { RecordView } from '@/components/marketplace/record-view';
import { RecentlyViewedRail } from '@/components/marketplace/recently-viewed-rail';
import { NegotiationSignal } from '@/components/marketplace/negotiation-signal';
import { Reveal } from '@/components/marketplace/reveal';
import { PageContainer } from '@/components/marketplace/page-shell';
import { SITE_URL, localeAlternates } from '@/lib/seo';

// ISR: cache the public (guest) view; personalised contact reveal is client-side.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const listing = await getListingDetail(id, { skipSession: true });
  if (!listing) {
    const tErr = await getTranslations({ locale, namespace: 'errors' });
    return { title: tErr('listingNotFoundMeta') };
  }

  const t = await getTranslations({ locale, namespace: 'listingDetail' });
  const where = [listing.sub_city.name, listing.city_name].filter(Boolean).join(', ');
  const title = `${listing.title} — ${formatEtb(listing.price, priceUnitForPurpose(listing.purpose))} · Gezalink`;
  const description =
    listing.description?.slice(0, 160) ??
    t('metaDescriptionFallback', { type: cap(listing.property_type), purpose: listing.purpose, where });
  const ogImage = resolveMediaUrl(
    listing.media.find((m) => m.is_primary)?.watermarked_url ?? listing.media[0]?.watermarked_url,
  );

  return {
    title,
    description,
    alternates: localeAlternates(locale, `/listings/${id}`),
    openGraph: { title, description, type: 'website', images: ogImage ? [{ url: ogImage }] : [] },
  };
}

function cap(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : s;
}

type DetailT = Awaited<ReturnType<typeof getTranslations<'listingDetail'>>>;

// Construction readiness labels → i18n keys (mobile `messages.ts:270-272`).
const CONSTRUCTION_KEYS: Record<string, 'constructionReady' | 'constructionUnder' | 'constructionOffPlan'> = {
  ready_to_move: 'constructionReady',
  under_construction: 'constructionUnder',
  off_plan: 'constructionOffPlan',
};

function postedLabel(activatedAt: string | null, t: DetailT): string | null {
  if (!activatedAt) return null;
  const days = Math.floor((Date.now() - new Date(activatedAt).getTime()) / 86_400_000);
  if (Number.isNaN(days)) return null;
  if (days <= 0) return t('postedToday');
  if (days === 1) return t('postedYesterday');
  if (days < 30) return t('postedDays', { count: days });
  const months = Math.floor(days / 30);
  return t('postedMonths', { count: months });
}

export default async function ListingDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('listingDetail');
  const tCommon = await getTranslations('common');

  const listing = await getListingDetail(id, { skipSession: true });
  if (!listing) notFound();

  // Managed-listing channels are revealed by `recordContactInquiry` at unlock
  // time inside ListingContact; nothing to prefetch here (audit A4).
  const similar = await getSimilarListings(id);
  const meta = listing.property_metadata;
  const images = [...listing.media]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
    .map((m) => resolveMediaUrl(m.watermarked_url))
    .filter((u): u is string => Boolean(u));

  // Freshness is driven by the renewal clock, never activation/creation age (G7).
  const posted = postedLabel(listing.last_renewed_at, t);
  const shortId = listing.id.slice(0, 8).toUpperCase();
  const areaNum = meta?.area_sqm ? Number(meta.area_sqm) : 0;
  const pricePerSqm = areaNum > 0 ? Number(listing.price) / areaNum : null;

  // Active price drop (G9): a pure function of (deal_price, deal_expires_at) vs now.
  const deal = { price: listing.price, dealPrice: listing.deal_price, dealExpiresAt: listing.deal_expires_at };
  const dealActive = isDiscountActive(deal);
  const dealPct = discountPercent(deal);

  const isLand = listing.property_type === 'land';
  const verified = listing.ownership_verification_status === 'verified';
  const isReserved = listing.status === 'rented' || listing.status === 'sold';

  const notSpecified = t('notSpecified');
  const constructionKey = CONSTRUCTION_KEYS[listing.construction_status];

  const specs = [
    meta && meta.bedrooms > 0 ? { icon: BedDouble, label: t('specBeds', { count: meta.bedrooms }) } : null,
    meta && meta.bathrooms > 0 ? { icon: Bath, label: t('specBaths', { count: meta.bathrooms }) } : null,
    meta && meta.kitchens && meta.kitchens > 0 ? { icon: CookingPot, label: t('specKitchens', { count: meta.kitchens }) } : null,
    meta?.area_sqm ? { icon: Maximize, label: `${meta.area_sqm} m²` } : null,
    { icon: Building2, label: cap(listing.property_type) },
  ].filter(Boolean) as { icon: LucideIcon; label: string }[];

  const details: { label: string; value: string }[] = [
    { label: t('labelPropertyType'), value: cap(listing.property_type) },
    { label: t('labelListingType'), value: listing.purpose === 'sale' ? t('valueForSale') : t('valueForRent') },
    { label: t('labelBedrooms'), value: meta && meta.bedrooms > 0 ? String(meta.bedrooms) : notSpecified },
    { label: t('labelBathrooms'), value: meta && meta.bathrooms > 0 ? String(meta.bathrooms) : notSpecified },
    ...(meta && meta.kitchens && meta.kitchens > 0 ? [{ label: t('labelKitchens'), value: String(meta.kitchens) }] : []),
    { label: t('labelArea'), value: meta?.area_sqm ? `${meta.area_sqm} m²` : notSpecified },
    // Floor is meaningless for land; otherwise B/G formatting (mobile parity).
    ...(!isLand && meta ? [{ label: t('labelFloor'), value: formatFloor(meta.floor_count) }] : []),
    { label: t('labelConstruction'), value: constructionKey ? t(constructionKey) : cap(listing.construction_status) },
    ...(meta?.woreda ? [{ label: t('labelWoreda'), value: meta.woreda }] : []),
    { label: t('labelFurnishing'), value: meta?.is_furnished ? t('furnished') : t('unfurnished') },
    { label: t('labelParking'), value: meta?.has_parking ? t('available') : notSpecified },
    ...(listing.is_negotiable ? [{ label: t('labelNegotiable'), value: t('openToOffers') }] : []),
    // Web-only enhancement (not shown on mobile) — kept as a useful buyer signal.
    { label: t('labelPricePerSqm'), value: pricePerSqm ? formatEtb(pricePerSqm) : notSpecified },
  ];

  // Neighborhood facility names — a category shows only when it carries names.
  const neighborhood = [
    meta?.nearby_schools?.length ? { icon: GraduationCap, label: t('schoolsNearby'), names: meta.nearby_schools } : null,
    meta?.nearby_hospitals?.length ? { icon: Hospital, label: t('hospitalsNearby'), names: meta.nearby_hospitals } : null,
    meta?.nearby_markets?.length ? { icon: Store, label: t('marketsNearby'), names: meta.nearby_markets } : null,
  ].filter(Boolean) as { icon: LucideIcon; label: string; names: string[] }[];

  return (
    <>
    <PageContainer className="pb-28 pt-6 lg:pb-12">
      <RecordView listingId={id} />

      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': ['Product', 'RealEstateListing'],
          name: listing.title,
          ...(listing.description ? { description: listing.description } : {}),
          image: images,
          url: `${SITE_URL}/${locale}/listings/${id}`,
          category: listing.property_type,
          ...(meta ? { numberOfRooms: meta.bedrooms } : {}),
          ...(meta?.area_sqm
            ? { floorSize: { '@type': 'QuantitativeValue', value: meta.area_sqm, unitCode: 'MTK' } }
            : {}),
          address: {
            '@type': 'PostalAddress',
            addressLocality: listing.sub_city.name,
            addressRegion: listing.city_name,
            addressCountry: 'ET',
          },
          offers: {
            '@type': 'Offer',
            price: listing.price,
            priceCurrency: 'ETB',
            availability: isReserved ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock',
          },
        }}
      />
      {listing.video_url && (
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'VideoObject',
            name: t('videoTourName', { title: listing.title }),
            description:
              listing.description?.slice(0, 200) ??
              t('videoTourDescription', {
                type: cap(listing.property_type),
                where: [listing.sub_city.name, listing.city_name].filter(Boolean).join(', '),
              }),
            ...(images.length ? { thumbnailUrl: images } : {}),
            uploadDate: listing.video_uploaded_at ?? listing.activated_at ?? undefined,
            contentUrl: listing.video_url,
          }}
        />
      )}
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: t('breadcrumbHome'), item: `${SITE_URL}/${locale}` },
            { '@type': 'ListItem', position: 2, name: t('breadcrumbListings'), item: `${SITE_URL}/${locale}/listings` },
            { '@type': 'ListItem', position: 3, name: listing.title },
          ],
        }}
      />

      {/* Breadcrumb (truncates on small screens) */}
      <nav aria-label={tCommon('breadcrumb')} className="mb-5">
        <ol className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
          <li className="shrink-0">
            <Link href="/" className="rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t('breadcrumbHome')}
            </Link>
          </li>
          <li aria-hidden><ChevronRight className="size-3.5 shrink-0" /></li>
          <li className="shrink-0">
            <Link href="/listings" className="rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t('breadcrumbListings')}
            </Link>
          </li>
          <li aria-hidden><ChevronRight className="size-3.5 shrink-0" /></li>
          <li className="min-w-0 truncate text-foreground" aria-current="page">{listing.title}</li>
        </ol>
      </nav>

      <div className="grid gap-8 lg:grid-cols-3">
        {/* Left column */}
        <div className="space-y-10 lg:col-span-2">
          <ListingGallery images={images} alt={listing.title} video={listing.video_url} />

          {/* Title / meta */}
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary">{listing.purpose === 'sale' ? t('forSale') : t('forRent')}</Badge>
                  {isReserved && (
                    <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
                      {listing.status === 'sold' ? t('sold') : t('rented')}
                    </span>
                  )}
                  {dealActive && dealPct != null && (
                    <span className="rounded-full bg-danger-solid px-2.5 py-0.5 text-xs font-semibold text-white">
                      -{dealPct}%
                    </span>
                  )}
                  {verified && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
                      <ShieldCheck className="size-3" /> {t('verified')}
                    </span>
                  )}
                  {listing.is_negotiable && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-gold-bg px-2.5 py-0.5 text-xs font-semibold text-gold">
                      <Tag className="size-3" /> {t('openToOffers')}
                    </span>
                  )}
                  {listing.listing_tier === 'premium' && (
                    <span className="rounded-full bg-gold-bg px-2.5 py-0.5 text-xs font-semibold text-gold">{t('premium')}</span>
                  )}
                </div>
                <h1 className="text-2xl font-bold tracking-[-0.02em] sm:text-3xl">{listing.title}</h1>
                <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                  <MapPin className="size-4 shrink-0 text-brand" />
                  {[listing.sub_city.name, listing.city_name].filter(Boolean).join(', ')}
                  {meta?.woreda ? ` · ${t('woreda')} ${meta.woreda}` : ''}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><Hash className="size-3.5" /> {t('listingId')}: {shortId}</span>
                  {posted && <span className="inline-flex items-center gap-1"><CalendarClock className="size-3.5" /> {posted}</span>}
                </div>
                {listing.is_negotiable && <NegotiationSignal listingId={listing.id} />}
              </div>
              <FavoriteButton listingId={listing.id} size={20} className="shrink-0" />
            </div>

            {/* Demotion notice (§5.3) — still available, just less prominent. */}
            {listing.is_demoted && (
              <div className="mt-4 rounded-lg bg-brand-light px-3 py-2.5 text-sm text-muted-foreground">
                {t('demotionNotice')}
              </div>
            )}

            {/* Spec chips */}
            <div className="mt-5 flex flex-wrap gap-2 border-y border-border py-4">
              {specs.map((s) => (
                <span
                  key={s.label}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-muted px-3 py-1.5 text-sm font-medium"
                >
                  <s.icon className="size-4 text-brand" /> {s.label}
                </span>
              ))}
              {meta?.is_furnished && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-muted px-3 py-1.5 text-sm font-medium">
                  {t('furnished')}
                </span>
              )}
            </div>

            {/* Actions row */}
            <div className="mt-3 flex items-center gap-3">
              <ShareButton title={listing.title} />
              <ReportListing listingId={listing.id} />
            </div>
          </div>

          {/* Verification strip */}
          {meta?.karta_id && (
            <div className="flex items-start gap-3 rounded-2xl border border-brand/20 bg-brand-light px-4 py-3.5">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand" />
              <p className="text-sm text-foreground/80">
                <span className="font-semibold text-foreground">{t('kartaVerifiedTitle')}</span>{' '}
                {t('kartaVerifiedBody', { suffix: posted ? ` (${posted.toLowerCase()})` : '' })}
              </p>
            </div>
          )}

          {listing.description && (
            <section>
              <h2 className="mb-3 text-xl font-semibold tracking-[-0.01em]">{t('aboutTitle')}</h2>
              <ListingDescription text={listing.description} />
            </section>
          )}

          <Reveal>
            <section>
              <h2 className="mb-4 text-xl font-semibold tracking-[-0.01em]">{t('detailsTitle')}</h2>
              <dl className="grid grid-cols-1 gap-x-8 gap-y-0 sm:grid-cols-2">
                {details.map((d) => (
                  <div key={d.label} className="flex items-center justify-between border-b border-border py-3 text-sm">
                    <dt className="text-muted-foreground">{d.label}</dt>
                    <dd className="font-medium">{d.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </Reveal>

          {meta && (
            <Reveal>
              <AmenitiesGrid flags={meta} />
            </Reveal>
          )}

          {/* Neighborhood — facility names, shown per-category only when present. */}
          {neighborhood.length > 0 && (
            <Reveal>
              <section>
                <h2 className="mb-4 text-xl font-semibold tracking-[-0.01em]">{t('neighborhoodTitle')}</h2>
                <div className="space-y-4">
                  {neighborhood.map((n) => (
                    <div key={n.label} className="flex items-start gap-3">
                      <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-brand">
                        <n.icon className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{n.label}</p>
                        <p className="text-sm text-muted-foreground">{n.names.join(' · ')}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </Reveal>
          )}

          {/* Location */}
          <Reveal>
            <section>
              <h2 className="mb-4 text-xl font-semibold tracking-[-0.01em]">{t('locationTitle')}</h2>
              {listing.lat != null && listing.lng != null ? (
                <div className="h-64 w-full overflow-hidden rounded-2xl border border-border">
                  <LocationMap lat={listing.lat} lng={listing.lng} showMap={listing.show_map} />
                </div>
              ) : (
                <div className="grid h-40 place-items-center rounded-2xl border border-dashed border-border text-sm text-muted-foreground">
                  {t('locationUnavailable')}
                </div>
              )}
              <p className="mt-3 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">
                  {listing.sub_city.name}
                  {meta?.woreda ? `, ${t('woreda')} ${meta.woreda}` : ''}, {listing.city_name}
                </span>{' '}
                {listing.show_map ? t('mapExact') : t('mapApprox')}
              </p>
            </section>
          </Reveal>
        </div>

        {/* Right column — sticky contact (desktop) + mobile bottom bar */}
        <div className="lg:col-span-1">
          <div className="lg:sticky lg:top-20">
            <ListingContact
              listingId={listing.id}
              title={listing.title}
              price={listing.price}
              dealPrice={listing.deal_price}
              dealExpiresAt={listing.deal_expires_at}
              purpose={listing.purpose}
              showDirectContact={listing.show_direct_contact}
              whatsappLink={listing.whatsapp_link}
              telegramLink={listing.telegram_link}
              directPhone={listing.direct_phone}
            />
          </div>
        </div>
      </div>

      {similar.length > 0 && (
        <Reveal>
          <section aria-labelledby="similar-title" className="mt-16 border-t border-border pt-12">
            <h2 id="similar-title" className="mb-6 text-2xl font-bold tracking-[-0.02em]">{t('similarTitle')}</h2>
            <PropertyGrid items={similar} priorityCount={0} />
          </section>
        </Reveal>
      )}
    </PageContainer>
    <RecentlyViewedRail excludeId={id} />
    </>
  );
}
