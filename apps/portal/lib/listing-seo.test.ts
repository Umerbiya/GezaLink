import { describe, expect, it } from 'vitest';

import { landingJsonLd, listingAvailability, listingJsonLd, residenceTypes } from './listing-seo';

const base = {
  id: '0c0f6f0e-3c1a-4f55-9d3c-0d9a6f1c2b11', reference_number: 'GZ-2026-000125',
  title: 'Two bedroom apartment in Bole',
  description: 'Bright flat near the road.',
  price: '45000',
  property_type: 'apartment',
  purpose: 'rent',
  status: 'active',
  sub_city: { id: 's1', name: 'Bole' },
  city_name: 'Addis Ababa',
  lat: 9.01,
  lng: 38.76,
  show_map: false,
  property_metadata: {
    bedrooms: 2, bathrooms: 1, kitchens: 1, area_sqm: '85', floor_count: 3, is_furnished: true, woreda: '03', karta_id: null,
    nearby_schools: [], nearby_hospitals: [], nearby_markets: [],
    has_parking: true, has_generator: false, has_water_tank: false, has_elevator: true, has_security_guard: false, has_balcony_terrace: false,
  },
  activated_at: '2026-11-20T08:00:00.000Z',
  expires_at: '2026-12-31T21:00:00.000Z',
  closed: null,
};

type Node = Record<string, unknown>;
const graph = (ld: Record<string, unknown>) => ld['@graph'] as Node[];
const nodeOf = (ld: Record<string, unknown>, type: string) => graph(ld).find((n) => [n['@type']].flat().includes(type)) as Node;

describe('listingJsonLd', () => {
  it('identifies the page by the property reference', () => {
    expect(nodeOf(listingJsonLd(base, 'en', []), 'RealEstateListing').identifier).toBe('GZ-2026-000125');
  });
  const ld = listingJsonLd(base, 'en', ['https://cdn.example/a.jpg', 'listings/b.jpg']);

  it('links the page, the residence and the offer', () => {
    expect(graph(ld).map((n) => n['@type'])).toEqual(['RealEstateListing', ['Residence', 'Apartment'], 'Offer']);
    const page = nodeOf(ld, 'RealEstateListing');
    expect(page.mainEntity).toEqual({ '@id': `${page.url}#residence` });
    expect(nodeOf(ld, 'Offer').itemOffered).toEqual({ '@id': `${page.url}#residence` });
    expect(String(page.url)).toBe(`https://gezalink.et/en/listings/${base.id}`);
  });

  it('describes the residence from the page’s facts', () => {
    expect(nodeOf(ld, 'Residence')).toMatchObject({
      address: { addressLocality: 'Bole', addressRegion: 'Addis Ababa', addressCountry: 'ET' },
      floorSize: { value: 85, unitCode: 'MTK' },
      numberOfBedrooms: 2,
      numberOfBathroomsTotal: 1,
      amenityFeature: [expect.objectContaining({ name: 'Parking' }), expect.objectContaining({ name: 'Elevator' }), expect.objectContaining({ name: 'Furnished' })],
    });
    // Relative image keys become absolute URLs.
    expect(nodeOf(ld, 'Residence').image).toEqual(['https://cdn.example/a.jpg', 'https://gezalink.et/listings/b.jpg']);
  });

  it('never writes the coordinates of a pin the page does not show', () => {
    expect(nodeOf(ld, 'Residence')).not.toHaveProperty('geo');
    const exact = nodeOf(listingJsonLd({ ...base, show_map: true }, 'en', []), 'Residence');
    expect(exact.geo).toEqual({ '@type': 'GeoCoordinates', latitude: 9.01, longitude: 38.76 });
  });

  it('prices a rent per month and a sale once, in birr', () => {
    expect(nodeOf(ld, 'Offer')).toMatchObject({
      price: '45000', priceCurrency: 'ETB', businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut',
      priceSpecification: { unitCode: 'MON', price: '45000' }, availability: 'https://schema.org/InStock', priceValidUntil: '2026-12-31',
    });
    const sale = nodeOf(listingJsonLd({ ...base, purpose: 'sale' }, 'en', []), 'Offer');
    expect(sale).toMatchObject({ businessFunction: 'http://purl.org/goodrelations/v1#Sell' });
    expect(sale).not.toHaveProperty('priceSpecification');
  });

  it('follows the page: under offer is limited, rented or sold is sold out, expired is out of stock, and a closed page has no validity date', () => {
    expect(listingAvailability({ status: 'under_offer', closed: null })).toBe('https://schema.org/LimitedAvailability');
    expect(listingAvailability({ status: 'rented', closed: { closed_at: null, days_left: 3, outcome: 'rented' } })).toBe('https://schema.org/SoldOut');
    expect(listingAvailability({ status: 'expired', closed: { closed_at: null, days_left: 3, outcome: 'expired' } })).toBe('https://schema.org/OutOfStock');
    const closed = nodeOf(listingJsonLd({ ...base, status: 'sold', closed: { closed_at: null, days_left: 3, outcome: 'sold' } }, 'en', []), 'Offer');
    expect(closed).not.toHaveProperty('priceValidUntil');
  });

  it('describes land and commercial space as a place, with no bedrooms', () => {
    expect(residenceTypes('land')).toEqual(['Place']);
    expect(residenceTypes('house')).toEqual(['Residence', 'House']);
    const land = nodeOf(listingJsonLd({ ...base, property_type: 'land' }, 'en', []), 'Place');
    expect(land).not.toHaveProperty('numberOfBedrooms');
  });

  it('carries no contact detail and no lister name', () => {
    const json = JSON.stringify(ld);
    expect(json).not.toMatch(/telephone|email|phone|seller|author/i);
  });
});

describe('landingJsonLd', () => {
  it('lists the first page in order, under the page’s own address', () => {
    const ld = landingJsonLd({
      locale: 'am', cityName: 'Addis Ababa', citySlug: 'addis-ababa', key: { type: 'apartment', purpose: 'rent' }, name: 'Apartments for rent in Addis Ababa',
      items: [{ id: 'a', title: 'One' }, { id: 'b', title: 'Two' }],
    });
    expect(ld).toMatchObject({
      '@type': 'CollectionPage',
      url: 'https://gezalink.et/am/addis-ababa/apartments-for-rent',
      mainEntity: { numberOfItems: 2, itemListElement: [{ position: 1, url: 'https://gezalink.et/am/listings/a' }, { position: 2, name: 'Two' }] },
    });
  });
});
