/**
 * Structured data for a listing page and a landing page (S6.6, plan stage 6 §S6.6).
 *
 * A listing is described as three linked nodes in one `@graph`: the page (`RealEstateListing`), the thing offered (a `Residence`, or a
 * plain `Place` for land and commercial space, which are not residences) and the `Offer` for it. Only what the page already shows is in
 * it. There is no phone number, email or surname (the lister's number is in no listing read, S5.4), and the coordinates appear only when
 * the listing's pin is public (`show_map`); an obfuscated pin is never written into a document a crawler stores.
 *
 * The availability follows the page: a live listing is in stock, a rented or sold one is sold out, an expired one is out of stock (and
 * those two pages are noindex; the markup is still true to what a visitor sees).
 */
import type { PublicListingDetail } from '@Gezalink/api/public/listing-detail';
import type { LandingKey } from '@Gezalink/core-sdk/seo';
import { landingPath } from '@Gezalink/core-sdk/seo';

import { SITE_URL } from '@/lib/seo';

type ListingLdInput = Pick<
  PublicListingDetail,
  | 'id' | 'reference_number' | 'title' | 'description' | 'price' | 'property_type' | 'purpose' | 'status' | 'sub_city' | 'city_name' | 'lat' | 'lng' | 'show_map'
  | 'property_metadata' | 'activated_at' | 'expires_at' | 'closed'
>;

const AVAILABILITY = {
  in_stock: 'https://schema.org/InStock',
  limited: 'https://schema.org/LimitedAvailability',
  sold_out: 'https://schema.org/SoldOut',
  out_of_stock: 'https://schema.org/OutOfStock',
} as const;

/** The schema.org availability of a listing page. */
export function listingAvailability(l: Pick<ListingLdInput, 'status' | 'closed'>): string {
  if (l.closed) return l.closed.outcome === 'expired' ? AVAILABILITY.out_of_stock : AVAILABILITY.sold_out;
  return l.status === 'under_offer' ? AVAILABILITY.limited : AVAILABILITY.in_stock;
}

/** Residential types are `Residence` (an apartment or a condominium also an `Apartment`, a house also a `House`); land and commercial are a `Place`. */
export function residenceTypes(propertyType: string): string[] {
  switch (propertyType) {
    case 'apartment':
    case 'condo':
      return ['Residence', 'Apartment'];
    case 'house':
      return ['Residence', 'House'];
    default:
      return ['Place'];
  }
}

const AMENITIES: [keyof NonNullable<ListingLdInput['property_metadata']>, string][] = [
  ['has_parking', 'Parking'],
  ['has_generator', 'Generator'],
  ['has_water_tank', 'Water tank'],
  ['has_elevator', 'Elevator'],
  ['has_security_guard', 'Security guard'],
  ['has_balcony_terrace', 'Balcony or terrace'],
  ['is_furnished', 'Furnished'],
];

const abs = (url: string): string => (url.startsWith('http') ? url : `${SITE_URL}/${url.replace(/^\/+/, '')}`);

function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}

export function listingJsonLd(l: ListingLdInput, locale: string, images: string[]): Record<string, unknown> {
  const url = `${SITE_URL}/${locale}/listings/${l.id}`;
  const meta = l.property_metadata;
  const residential = residenceTypes(l.property_type).includes('Residence');
  const rent = l.purpose === 'rent';
  const live = !l.closed;

  const amenityFeature = meta
    ? AMENITIES.filter(([k]) => meta[k] === true).map(([, name]) => ({ '@type': 'LocationFeatureSpecification', name, value: true }))
    : [];

  const residence = stripUndefined({
    '@type': residenceTypes(l.property_type),
    '@id': `${url}#residence`,
    name: l.title,
    description: l.description ?? undefined,
    image: images.length ? images.map(abs) : undefined,
    address: {
      '@type': 'PostalAddress',
      addressLocality: l.sub_city.name,
      addressRegion: l.city_name,
      addressCountry: 'ET',
    },
    geo: l.show_map && l.lat != null && l.lng != null ? { '@type': 'GeoCoordinates', latitude: l.lat, longitude: l.lng } : undefined,
    floorSize: meta?.area_sqm ? { '@type': 'QuantitativeValue', value: Number(meta.area_sqm), unitCode: 'MTK' } : undefined,
    numberOfBedrooms: residential && meta ? meta.bedrooms : undefined,
    numberOfBathroomsTotal: residential && meta ? meta.bathrooms : undefined,
    numberOfRooms: residential && meta ? meta.bedrooms : undefined,
    amenityFeature: amenityFeature.length ? amenityFeature : undefined,
  });

  const offer = stripUndefined({
    '@type': 'Offer',
    '@id': `${url}#offer`,
    url,
    itemOffered: { '@id': `${url}#residence` },
    businessFunction: rent ? 'http://purl.org/goodrelations/v1#LeaseOut' : 'http://purl.org/goodrelations/v1#Sell',
    price: l.price,
    priceCurrency: 'ETB',
    // A rent is a price per month; a sale is the one price.
    priceSpecification: rent
      ? { '@type': 'UnitPriceSpecification', price: l.price, priceCurrency: 'ETB', unitCode: 'MON', referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'MON' } }
      : undefined,
    availability: listingAvailability(l),
    priceValidUntil: live && l.expires_at ? l.expires_at.slice(0, 10) : undefined,
  });

  const page = stripUndefined({
    '@type': 'RealEstateListing',
    '@id': `${url}#listing`,
    url,
    name: l.title,
    identifier: l.reference_number,
    description: l.description ?? undefined,
    datePosted: l.activated_at ?? undefined,
    image: images.length ? images.map(abs) : undefined,
    mainEntity: { '@id': `${url}#residence` },
    about: { '@id': `${url}#offer` },
  });

  return { '@context': 'https://schema.org', '@graph': [page, residence, offer] };
}

export interface LandingLdItem {
  id: string;
  title: string;
}

/** A landing page: a `CollectionPage` whose main entity is the ordered list of the first page of listings. */
export function landingJsonLd(input: {
  locale: string;
  cityName: string;
  citySlug: string;
  key: LandingKey;
  name: string;
  items: LandingLdItem[];
}): Record<string, unknown> {
  const url = `${SITE_URL}/${input.locale}${landingPath(input.citySlug, input.key)}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': url,
    url,
    name: input.name,
    about: { '@type': 'City', name: input.cityName, containedInPlace: { '@type': 'Country', name: 'Ethiopia' } },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: input.items.length,
      itemListElement: input.items.map((it, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${SITE_URL}/${input.locale}/listings/${it.id}`,
        name: it.title,
      })),
    },
  };
}
