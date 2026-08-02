import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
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
} from 'lucide-react';
import { getListingDetail, getSimilarListings } from '@Gezalink/api/public/listing-detail';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { Badge } from '@/components/ui/badge';
import { formatETB } from '@/lib/utils';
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
import { Reveal } from '@/components/marketplace/reveal';

// ISR: cache the public (guest) view; personalised contact reveal is client-side.
export const revalidate = 300;

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://gezalink.com';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const listing = await getListingDetail(id, { skipSession: true });
  if (!listing) return { title: 'Listing not found · Gezalink' };

  const where = `${listing.sub_city.name}, ${listing.city_name}`;
  const title = `${listing.title} — ${formatETB(listing.price)} · Gezalink`;
  const description =
    listing.description?.slice(0, 160) ??
    `${cap(listing.property_type)} ${listing.purpose === 'sale' ? 'for sale' : 'for rent'} in ${where}. Karta-verified on GezaLink.`;
  const ogImage = resolveMediaUrl(
    listing.media.find((m) => m.is_primary)?.watermarked_url ?? listing.media[0]?.watermarked_url,
  );

  return {
    title,
    description,
    alternates: {
      canonical: `/${locale}/listings/${id}`,
      languages: Object.fromEntries(routing.locales.map((l) => [l, `/${l}/listings/${id}`])),
    },
    openGraph: { title, description, type: 'website', images: ogImage ? [{ url: ogImage }] : [] },
  };
}

function cap(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : s;
}

function postedLabel(activatedAt: string | null): string | null {
  if (!activatedAt) return null;
  const days = Math.floor((Date.now() - new Date(activatedAt).getTime()) / 86_400_000);
  if (Number.isNaN(days)) return null;
  if (days <= 0) return 'Posted today';
  if (days === 1) return 'Posted yesterday';
  if (days < 30) return `Posted ${days} days ago`;
  const months = Math.floor(days / 30);
  return `Posted ${months} month${months > 1 ? 's' : ''} ago`;
}

export default async function ListingDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);

  const listing = await getListingDetail(id, { skipSession: true });
  if (!listing) notFound();

  const similar = await getSimilarListings(id);
  const meta = listing.property_metadata;
  const images = [...listing.media]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
    .map((m) => resolveMediaUrl(m.watermarked_url))
    .filter((u): u is string => Boolean(u));

  const posted = postedLabel(listing.activated_at);
  const shortId = listing.id.slice(0, 8).toUpperCase();
  const areaNum = meta?.area_sqm ? Number(meta.area_sqm) : 0;
  const pricePerSqm = areaNum > 0 ? Number(listing.price) / areaNum : null;

  const specs = [
    meta && meta.bedrooms > 0 ? { icon: BedDouble, label: `${meta.bedrooms} Bed${meta.bedrooms > 1 ? 's' : ''}` } : null,
    meta && meta.bathrooms > 0 ? { icon: Bath, label: `${meta.bathrooms} Bath${meta.bathrooms > 1 ? 's' : ''}` } : null,
    meta?.area_sqm ? { icon: Maximize, label: `${meta.area_sqm} m²` } : null,
    { icon: Building2, label: cap(listing.property_type) },
  ].filter(Boolean) as { icon: typeof BedDouble; label: string }[];

  const details: { label: string; value: string }[] = [
    { label: 'Property type', value: cap(listing.property_type) },
    { label: 'Listing type', value: listing.purpose === 'sale' ? 'For sale' : 'For rent' },
    { label: 'Bedrooms', value: meta && meta.bedrooms > 0 ? String(meta.bedrooms) : 'Not specified' },
    { label: 'Bathrooms', value: meta && meta.bathrooms > 0 ? String(meta.bathrooms) : 'Not specified' },
    { label: 'Area', value: meta?.area_sqm ? `${meta.area_sqm} m²` : 'Not specified' },
    { label: 'Floor', value: meta?.floor_count ? String(meta.floor_count) : 'Not specified' },
    { label: 'Furnishing', value: meta?.is_furnished ? 'Furnished' : 'Unfurnished' },
    { label: 'Parking', value: meta?.has_parking ? 'Available' : 'Not specified' },
    { label: 'Price per m²', value: pricePerSqm ? formatETB(pricePerSqm) : 'Not specified' },
    { label: 'Year built', value: 'Not specified' }, // NOTE: not in the data model.
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-12">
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
          offers: { '@type': 'Offer', price: listing.price, priceCurrency: 'ETB', availability: 'https://schema.org/InStock' },
        }}
      />
      {listing.video_url && (
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'VideoObject',
            name: `${listing.title} — video tour`,
            description:
              listing.description?.slice(0, 200) ??
              `Video tour of this ${cap(listing.property_type)} in ${listing.sub_city.name}, ${listing.city_name}.`,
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
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/${locale}` },
            { '@type': 'ListItem', position: 2, name: 'Listings', item: `${SITE_URL}/${locale}/listings` },
            { '@type': 'ListItem', position: 3, name: listing.title },
          ],
        }}
      />

      {/* Breadcrumb (truncates on small screens) */}
      <nav className="mb-4 flex min-w-0 items-center gap-1 text-sm text-muted-foreground" aria-label="Breadcrumb">
        <Link href="/" className="shrink-0 hover:text-foreground">Home</Link>
        <ChevronRight className="size-3.5 shrink-0" />
        <Link href="/listings" className="shrink-0 hover:text-foreground">Listings</Link>
        <ChevronRight className="size-3.5 shrink-0" />
        <span className="truncate text-foreground">{listing.title}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-3">
        {/* Left column */}
        <div className="space-y-8 lg:col-span-2">
          <ListingGallery images={images} alt={listing.title} video={listing.video_url} />

          {/* Title / meta */}
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary">{listing.purpose === 'sale' ? 'For Sale' : 'For Rent'}</Badge>
                  {meta?.karta_id && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
                      <ShieldCheck className="size-3" /> Karta Verified
                    </span>
                  )}
                  {listing.listing_tier === 'premium' && (
                    <span className="rounded-full bg-gold-bg px-2.5 py-0.5 text-xs font-semibold text-gold">Premium</span>
                  )}
                </div>
                <h1 className="text-2xl font-bold tracking-[-0.02em] sm:text-3xl">{listing.title}</h1>
                <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                  <MapPin className="size-4 shrink-0 text-brand" />
                  {[listing.sub_city.name, listing.city_name].filter(Boolean).join(', ')}
                  {meta?.woreda ? ` · Woreda ${meta.woreda}` : ''}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><Hash className="size-3.5" /> Listing ID: {shortId}</span>
                  {posted && <span className="inline-flex items-center gap-1"><CalendarClock className="size-3.5" /> {posted}</span>}
                </div>
              </div>
              <FavoriteButton listingId={listing.id} size={20} className="shrink-0" />
            </div>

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
                  Furnished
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
                <span className="font-semibold text-foreground">This listing is Karta-verified.</span>{' '}
                Ownership documents were checked by our team before it went live{posted ? ` (${posted.toLowerCase()})` : ''}.
              </p>
            </div>
          )}

          {listing.description && (
            <section>
              <h2 className="mb-2 text-lg font-semibold">About this property</h2>
              <ListingDescription text={listing.description} />
            </section>
          )}

          <Reveal>
            <section>
              <h2 className="mb-4 text-lg font-semibold">Property details</h2>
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

          {/* Location */}
          <Reveal>
            <section>
              <h2 className="mb-4 text-lg font-semibold">Location</h2>
              {listing.lat != null && listing.lng != null ? (
                <div className="h-64 w-full overflow-hidden rounded-2xl border border-border">
                  <LocationMap lat={listing.lat} lng={listing.lng} />
                </div>
              ) : (
                <div className="grid h-40 place-items-center rounded-2xl border border-dashed border-border text-sm text-muted-foreground">
                  Approximate location available on request
                </div>
              )}
              <p className="mt-3 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">
                  {listing.sub_city.name}
                  {meta?.woreda ? `, Woreda ${meta.woreda}` : ''}, {listing.city_name}
                </span>
                . The map shows an approximate area — exact address is shared after you connect with the agent, to protect
                everyone’s privacy.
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
              purpose={listing.purpose}
              showDirectContact={listing.show_direct_contact}
              whatsappLink={listing.whatsapp_link}
              telegramLink={listing.telegram_link}
            />
          </div>
        </div>
      </div>

      {similar.length > 0 && (
        <Reveal>
          <section className="mt-16">
            <h2 className="mb-6 text-2xl font-bold tracking-[-0.02em]">Similar listings</h2>
            <PropertyGrid items={similar} priorityCount={0} />
          </section>
        </Reveal>
      )}

      <RecentlyViewedRail excludeId={id} />
    </div>
  );
}
