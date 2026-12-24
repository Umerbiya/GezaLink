import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { FileText, GraduationCap, Hospital, Store, Info, type LucideIcon } from 'lucide-react';
import { getListingDetail, getSimilarListings } from '@Gezalink/api/public/listing-detail';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { formatEtb, formatFloor, priceUnitForPurpose } from '@/lib/utils';
import { humanize, propertyTypeLabel } from '@/lib/property-type';
import { JsonLd } from '@/components/marketplace/json-ld';
import { ListingGallery } from '@/components/marketplace/listing-gallery';
import { ListingHeader } from '@/components/marketplace/listing-header';
import { ListingFacts } from '@/components/marketplace/listing-facts';
import { ListingSectionNav, type SectionNavItem } from '@/components/marketplace/listing-section-nav';
import { ListingContact } from '@/components/marketplace/listing-contact';
import { ListerCard } from '@/components/marketplace/lister-card';
import { ReportLink } from '@/components/marketplace/report-link';
import { MessageLister } from '@/components/marketplace/message-lister';
import { OfferComposer } from '@/components/offers/offer-composer';
import { ViewingComposer } from '@/components/viewings/viewing-composer';
import { ListingDescription } from '@/components/marketplace/listing-description';
import { AmenitiesGrid } from '@/components/marketplace/amenities-grid';
import { LocationCard } from '@/components/marketplace/location-card';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { RecordView } from '@/components/marketplace/record-view';
import { ListingViewBeacon } from '@/components/marketplace/listing-events';
import { RecentlyViewedRail } from '@/components/marketplace/recently-viewed-rail';
import { PageContainer } from '@/components/marketplace/page-shell';
import { SITE_URL } from '@/lib/seo';
import { CLOSED_LISTING_WINDOW_DAYS } from '@Gezalink/core-sdk/seo';
import { localeAlternates } from '@/lib/seo';
import { listingJsonLd } from '@/lib/listing-seo';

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
  const tCard = await getTranslations({ locale, namespace: 'card' });
  const where = [listing.sub_city.name, listing.city_name].filter(Boolean).join(', ');
  const title = `${listing.title} — ${formatEtb(listing.price, priceUnitForPurpose(listing.purpose))} · Gezalink`;
  const description =
    listing.description?.slice(0, 160) ??
    t('metaDescriptionFallback', { type: propertyTypeLabel(tCard, listing.property_type), purpose: listing.purpose, where });
  const ogImage = resolveMediaUrl(
    listing.media.find((m) => m.is_primary)?.watermarked_url ?? listing.media[0]?.watermarked_url,
  );

  // S6.6: a rented, sold or expired listing keeps its address for 30 days so a saved link still lands somewhere, but it is out of the
  // sitemap and out of the index: its canonical stays its own (the en and am pages still consolidate), `noindex, follow` lets a crawler
  // follow the similar listings, and after the window the address answers 410.
  const closed = listing.closed !== null;
  return {
    title: closed ? `${t('closedTitle')} · ${listing.title} · Gezalink` : title,
    description: `${description} · ${listing.reference_number}`,
    alternates: localeAlternates(locale, `/listings/${id}`),
    ...(closed ? { robots: { index: false, follow: true } } : {}),
    openGraph: { title, description: `${description} · ${listing.reference_number}`, type: 'website', images: ogImage ? [{ url: ogImage }] : [] },
  };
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
  const tCard = await getTranslations('card');
  const tNav = await getTranslations('nav');
  const tCommon = await getTranslations('common');

  const listing = await getListingDetail(id, { skipSession: true });
  if (!listing) notFound();

  // Managed-listing channels are revealed by `getContactChannels` at unlock
  // time inside ListingContact; nothing to prefetch here (audit A4).
  const similar = await getSimilarListings(id);
  const meta = listing.property_metadata;
  const images = [...listing.media]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
    .map((m) => resolveMediaUrl(m.watermarked_url))
    .filter((u): u is string => Boolean(u));

  // Freshness is driven by the renewal clock, never activation/creation age (G7).
  const posted = postedLabel(listing.last_renewed_at, t);
  const areaNum = meta?.area_sqm ? Number(meta.area_sqm) : 0;
  const pricePerSqm = areaNum > 0 ? Number(listing.price) / areaNum : null;

  const unit = priceUnitForPurpose(listing.purpose);
  const isLand = listing.property_type === 'land';
  const closed = listing.closed;
  const constructionKey = CONSTRUCTION_KEYS[listing.construction_status];
  const where = [listing.sub_city.name, listing.city_name].filter(Boolean).join(', ');
  const whereWithWoreda = `${where}${meta?.woreda ? ` · ${t('woreda')} ${meta.woreda}` : ''}`;

  // Details holds what the header does not already say: bedrooms, bathrooms, area and type are the
  // key-facts chips; purpose is the badge and the price unit; furnished and parking are amenities;
  // "open to offers" is the header line; price per m² sits under the price (audit X-03).
  const details: { label: string; value: string }[] = [
    ...(meta && meta.kitchens && meta.kitchens > 0 ? [{ label: t('labelKitchens'), value: String(meta.kitchens) }] : []),
    // Floor is meaningless for land; otherwise B/G formatting (mobile parity).
    ...(!isLand && meta ? [{ label: t('labelFloor'), value: formatFloor(meta.floor_count) }] : []),
    { label: t('labelConstruction'), value: constructionKey ? t(constructionKey) : humanize(listing.construction_status) },
    ...(meta?.woreda ? [{ label: t('labelWoreda'), value: meta.woreda }] : []),
  ];

  // Neighborhood facility names — a category shows only when it carries names.
  const neighborhood = [
    meta?.nearby_schools?.length ? { icon: GraduationCap, label: t('schoolsNearby'), names: meta.nearby_schools } : null,
    meta?.nearby_hospitals?.length ? { icon: Hospital, label: t('hospitalsNearby'), names: meta.nearby_hospitals } : null,
    meta?.nearby_markets?.length ? { icon: Store, label: t('marketsNearby'), names: meta.nearby_markets } : null,
  ].filter(Boolean) as { icon: LucideIcon; label: string; names: string[] }[];

  const hasAmenities =
    !!meta &&
    (meta.has_parking ||
      meta.has_generator ||
      meta.has_water_tank ||
      meta.has_elevator ||
      meta.has_security_guard ||
      meta.has_balcony_terrace ||
      meta.is_furnished);

  const sections: SectionNavItem[] = [
    listing.description ? { id: 'overview', label: t('navOverview') } : null,
    { id: 'details', label: t('navDetails') },
    hasAmenities ? { id: 'amenities', label: t('navAmenities') } : null,
    { id: 'location', label: t('navLocation') },
    similar.length > 0 ? { id: 'similar', label: t('navSimilar') } : null,
  ].filter((x): x is SectionNavItem => x !== null);

  // Breadcrumb: Home › Buy/Rent › Area › title. The middle crumbs keep the filters that led here.
  const purposeLabel = listing.purpose === 'sale' ? tNav('buy') : tNav('rent');
  const purposeHref = `/listings?purpose=${listing.purpose}`;
  const closedBody = closed ? t(closed.outcome === 'rented' ? 'closedRented' : closed.outcome === 'sold' ? 'closedSold' : 'closedExpired') : null;
  const closedUntil =
    closed?.closed_at != null
      ? new Intl.DateTimeFormat(locale === 'am' ? 'am-ET' : 'en-GB', { dateStyle: 'long', timeZone: 'Africa/Addis_Ababa' }).format(
          new Date(new Date(closed.closed_at).getTime() + CLOSED_LISTING_WINDOW_DAYS * 86_400_000),
        )
      : null;
  const areaHref = `${purposeHref}&sub_city_id=${encodeURIComponent(listing.sub_city.id)}`;

  return (
    <>
    <PageContainer className="pb-24 pt-4 sm:pt-6 lg:pb-12">
      {/* A closed listing is not a view worth counting, and the recently-viewed rail should not collect it. */}
      {!closed && <RecordView listingId={id} />}
      {!closed && <ListingViewBeacon listingId={id} />}

      <JsonLd data={listingJsonLd(listing, locale, images)} />
      {listing.video_url && (
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'VideoObject',
            name: t('videoTourName', { title: listing.title }),
            description:
              listing.description?.slice(0, 200) ??
              t('videoTourDescription', {
                type: propertyTypeLabel(tCard, listing.property_type),
                where,
              }),
            // the poster the app uploaded beside the video, else the listing's photos (a thumbnail the crawler can fetch)
            ...(listing.video_poster_url || images.length ? { thumbnailUrl: listing.video_poster_url ? [listing.video_poster_url, ...images] : images } : {}),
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
            { '@type': 'ListItem', position: 2, name: purposeLabel, item: `${SITE_URL}/${locale}${purposeHref}` },
            { '@type': 'ListItem', position: 3, name: listing.sub_city.name, item: `${SITE_URL}/${locale}${areaHref}` },
            { '@type': 'ListItem', position: 4, name: listing.title },
          ],
        }}
      />

      {/* Breadcrumb: the area crumb drops out below `sm` so the title keeps room. */}
      <Breadcrumb aria-label={tCommon('breadcrumb')} className="mb-4 sm:mb-5">
        <BreadcrumbList className="flex-nowrap gap-1">
          <BreadcrumbItem className="shrink-0">
            <BreadcrumbLink render={<Link href="/" />} className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              {t('breadcrumbHome')}
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem className="shrink-0">
            <BreadcrumbLink render={<Link href={purposeHref} />} className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              {purposeLabel}
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator className="hidden sm:flex" />
          <BreadcrumbItem className="hidden shrink-0 sm:inline-flex">
            <BreadcrumbLink render={<Link href={areaHref} />} className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              {listing.sub_city.name}
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem className="min-w-0">
            <BreadcrumbPage className="truncate">{listing.title}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      {closed && (
        <Alert role="status" className="mb-6" data-testid="closed-notice">
          <Info aria-hidden />
          <AlertTitle>{t('closedTitle')}</AlertTitle>
          <AlertDescription>
            <p>{closedBody}</p>
            {closedUntil && <p>{t('closedUntil', { date: closedUntil })}</p>}
            <p className="mt-2 flex flex-wrap gap-2">
              {similar.length > 0 ? (
                <a href="#similar" className={buttonVariants({ size: 'sm', shape: 'pill' })}>{t('closedSeeSimilar')}</a>
              ) : null}
              <Link href={purposeHref} className={buttonVariants({ variant: 'outline', size: 'sm', shape: 'pill' })}>
                {t('closedSearchMore', { purpose: purposeLabel })}
              </Link>
            </p>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-8 lg:grid-cols-3">
        {/* Left column */}
        <div className={closed ? 'space-y-8 lg:col-span-3' : 'space-y-8 lg:col-span-2'}>
          <ListingGallery images={images} alt={listing.title} video={listing.video_url} videoPoster={listing.video_poster_url} />

          <div className="space-y-5">
            <ListingHeader
              id={listing.id}
              title={listing.title}
              purpose={listing.purpose}
              status={listing.status}
              trustBadges={listing.trust_badges}
              priceReduced={listing.listing_badges.includes('price_reduced')}
              price={listing.price}
              unit={unit}
              pricePerSqm={pricePerSqm}
              where={whereWithWoreda}
              posted={posted}
              reference={listing.reference_number}
              negotiable={listing.is_negotiable}
            />
            <ListingFacts
              propertyType={listing.property_type}
              bedrooms={meta?.bedrooms}
              bathrooms={meta?.bathrooms}
              areaSqm={meta?.area_sqm}
            />
          </div>

          <ListingSectionNav items={sections} label={t('sectionNavAria')} />

          {listing.description && (
            <section id="overview" aria-labelledby="overview-title" className="scroll-mt-32">
              <h2 id="overview-title" className="mb-3 text-xl font-semibold heading-2">{t('aboutTitle')}</h2>
              <ListingDescription text={listing.description} />
            </section>
          )}

          <section id="details" aria-labelledby="details-title" className="scroll-mt-32">
            <h2 id="details-title" className="mb-4 text-xl font-semibold heading-2">{t('detailsTitle')}</h2>
            <dl className="grid grid-cols-1 gap-x-8 gap-y-0 sm:grid-cols-2">
              {details.map((d) => (
                <div key={d.label} className="flex items-center justify-between border-b border-border py-3 text-sm">
                  <dt className="text-muted-foreground">{d.label}</dt>
                  <dd className="font-medium">{d.value}</dd>
                </div>
              ))}
            </dl>
            {/* A Karta (title) number the owner gave is shown masked and is NOT checked by Gezalink (D17: only a trust badge says "verified"). */}
            {meta?.karta_id && (
              <p className="mt-4 flex items-start gap-2.5 text-sm text-muted-foreground">
                <FileText className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  <span className="font-semibold text-foreground">{t('kartaGivenTitle')}</span> {t('kartaGivenBody')}
                </span>
              </p>
            )}
          </section>

          {meta && hasAmenities && (
            <div id="amenities" className="scroll-mt-32">
              <AmenitiesGrid flags={meta} />
            </div>
          )}

          {/* Neighborhood — facility names as chips, shown per-category only when present. */}
          {neighborhood.length > 0 && (
            <section aria-labelledby="neighborhood-title">
              <h2 id="neighborhood-title" className="mb-4 text-xl font-semibold heading-2">{t('neighborhoodTitle')}</h2>
              <div className="space-y-4">
                {neighborhood.map((n) => (
                  <div key={n.label} className="flex items-start gap-3">
                    <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-brand-text">
                      <n.icon className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{n.label}</p>
                      <ul aria-label={n.label} className="mt-1.5 flex flex-wrap gap-1.5">
                        {n.names.map((name) => (
                          <li key={name}>
                            <Badge variant="muted" size="lg">{name}</Badge>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Location */}
          <section id="location" aria-labelledby="location-title" className="scroll-mt-32">
            <h2 id="location-title" className="mb-4 text-xl font-semibold heading-2">{t('locationTitle')}</h2>
            {listing.lat != null && listing.lng != null ? (
              <LocationCard lat={listing.lat} lng={listing.lng} showMap={listing.show_map} areaLabel={whereWithWoreda} />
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

          {/* Below `lg` the right column lands after everything, so the lister card sits here instead: who you would be talking to comes before the page's end. */}
          {listing.lister && <ListerCard lister={listing.lister} className="lg:hidden" />}

          {!closed && <ReportLink listingId={listing.id} />}
        </div>

        {/* Right column — sticky contact (desktop) + mobile bottom bar */}
        {!closed && (
        <div className="lg:col-span-1">
          {/* Outside the sticky block: the contact controls are what should stay in view while the page scrolls. */}
          {listing.lister && <ListerCard lister={listing.lister} className="mb-3 hidden lg:block" />}
          <div className="lg:sticky lg:top-[calc(var(--header-h)+1rem)]">
            <ListingContact
              listingId={listing.id}
              title={listing.title}
              reference={listing.reference_number}
              price={listing.price}
              purpose={listing.purpose}
              channels={listing.contact_channels}
            />
            {/* On a phone the same button sits in the bottom bar (ListingContact), so the in-flow one is for the desktop column. */}
            <div className="hidden lg:block">
              <MessageLister listingId={listing.id} />
            </div>
            <OfferComposer
              className="mt-3"
              listingId={listing.id}
              price={String(listing.price)}
              purpose={listing.purpose === 'sale' ? 'sale' : 'rent'}
              status={listing.status}
            />
            <ViewingComposer className="mt-3" listingId={listing.id} status={listing.status} />
          </div>
        </div>
        )}
      </div>

      {similar.length > 0 && (
        <section id="similar" aria-labelledby="similar-title" className="mt-16 scroll-mt-32 border-t border-border pt-12">
          <h2 id="similar-title" className="mb-6 text-2xl font-bold heading-1">{t('similarTitle')}</h2>
          <PropertyGrid items={similar} priorityCount={0} />
        </section>
      )}
    </PageContainer>
    <RecentlyViewedRail excludeId={id} />
    </>
  );
}
