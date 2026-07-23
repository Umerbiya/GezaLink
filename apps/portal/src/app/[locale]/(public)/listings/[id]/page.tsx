import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { BedDouble, Bath, Maximize, MapPin, ShieldCheck, ChevronRight, Check } from 'lucide-react';
import { getListingDetail, getSimilarListings } from '@Gezalink/api/public/listing-detail';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { Badge } from '@/components/ui/badge';
import { formatETB } from '@/lib/utils';
import { JsonLd } from '@/components/marketplace/json-ld';
import { ListingGallery } from '@/components/marketplace/listing-gallery';

// ISR: cache the public (guest) view of a listing; personalised contact reveal
// is client-side. Revalidated on a 5-min window and via cache tags on edits.
export const revalidate = 300;

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://gezalink.com';
import { ContactCard } from '@/components/marketplace/contact-card';
import { FavoriteButton } from '@/components/marketplace/favorite-button';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { RecordView } from '@/components/marketplace/record-view';
import { RecentlyViewedRail } from '@/components/marketplace/recently-viewed-rail';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const listing = await getListingDetail(id, { skipSession: true });
  if (!listing) return { title: 'Listing not found · Gezalink' };

  const title = `${listing.title} · Gezalink`;
  const description =
    listing.description?.slice(0, 160) ??
    `${listing.property_type} ${listing.purpose === 'sale' ? 'for sale' : 'for rent'} in ${listing.sub_city.name}, ${listing.city_name}.`;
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
    openGraph: {
      title,
      description,
      type: 'website',
      images: ogImage ? [{ url: ogImage }] : [],
    },
  };
}

function amenityList(meta: NonNullable<Awaited<ReturnType<typeof getListingDetail>>>['property_metadata']) {
  if (!meta) return [];
  return [
    meta.has_parking && 'Parking',
    meta.has_generator && 'Generator',
    meta.has_water_tank && 'Water tank',
    meta.has_elevator && 'Elevator',
    meta.has_security_guard && 'Security guard',
    meta.has_balcony_terrace && 'Balcony / terrace',
  ].filter(Boolean) as string[];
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
  const amenities = amenityList(meta);
  const images = [...listing.media]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
    .map((m) => resolveMediaUrl(m.watermarked_url))
    .filter((u): u is string => Boolean(u));

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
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
            availability: 'https://schema.org/InStock',
          },
        }}
      />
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

      {/* Breadcrumb */}
      <nav className="mb-4 flex items-center gap-1 text-sm text-muted-foreground" aria-label="Breadcrumb">
        <Link href="/" className="hover:text-foreground">Home</Link>
        <ChevronRight className="size-3.5" />
        <Link href="/listings" className="hover:text-foreground">Listings</Link>
        <ChevronRight className="size-3.5" />
        <span className="line-clamp-1 text-foreground">{listing.title}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-3">
        {/* Left: gallery + details */}
        <div className="space-y-6 lg:col-span-2">
          <ListingGallery images={images} alt={listing.title} />

          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  <Badge variant="secondary">{listing.purpose === 'sale' ? 'For Sale' : 'For Rent'}</Badge>
                  {listing.listing_tier === 'premium' && <Badge variant="outline">Premium</Badge>}
                  {meta?.karta_id && (
                    <Badge className="gap-1 bg-emerald-600 text-white hover:bg-emerald-600">
                      <ShieldCheck className="size-3" /> Karta Verified
                    </Badge>
                  )}
                </div>
                <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{listing.title}</h1>
                <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
                  <MapPin className="size-4" />
                  {[listing.sub_city.name, listing.city_name].filter(Boolean).join(', ')}
                  {meta?.woreda ? ` · Woreda ${meta.woreda}` : ''}
                </p>
              </div>
              <FavoriteButton listingId={listing.id} size={20} className="shrink-0" />
            </div>

            {/* Key facts */}
            <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 border-y border-border py-4 text-sm">
              {meta && meta.bedrooms > 0 && (
                <span className="flex items-center gap-1.5"><BedDouble className="size-4 text-muted-foreground" /> {meta.bedrooms} bed</span>
              )}
              {meta && meta.bathrooms > 0 && (
                <span className="flex items-center gap-1.5"><Bath className="size-4 text-muted-foreground" /> {meta.bathrooms} bath</span>
              )}
              {meta?.area_sqm && (
                <span className="flex items-center gap-1.5"><Maximize className="size-4 text-muted-foreground" /> {meta.area_sqm} m²</span>
              )}
              {meta?.is_furnished && <span className="text-muted-foreground">Furnished</span>}
            </div>
          </div>

          {listing.description && (
            <section>
              <h2 className="mb-2 text-lg font-semibold">About this property</h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
                {listing.description}
              </p>
            </section>
          )}

          {amenities.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-semibold">Amenities</h2>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {amenities.map((a) => (
                  <li key={a} className="flex items-center gap-2 text-sm">
                    <Check className="size-4 text-primary" /> {a}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* Right: sticky contact */}
        <div className="lg:col-span-1">
          <div className="lg:sticky lg:top-20">
            <ContactCard
              listingId={listing.id}
              price={listing.price}
              purpose={listing.purpose}
              showDirectContact={listing.show_direct_contact}
              whatsappLink={listing.whatsapp_link}
              telegramLink={listing.telegram_link}
            />
          </div>
        </div>
      </div>

      {/* Similar */}
      {similar.length > 0 && (
        <section className="mt-14">
          <h2 className="mb-5 text-xl font-bold tracking-tight">Similar listings</h2>
          <PropertyGrid items={similar} priorityCount={0} />
        </section>
      )}

      <RecentlyViewedRail excludeId={id} />
    </div>
  );
}
