import { describe, expect, it } from '@jest/globals';

import { formatBbox, fromSearchParams, searchKey, toSearchParams } from './search-query';

describe('toSearchParams', () => {
  it('turns the app filters into the web search URL', () => {
    expect(
      toSearchParams({
        text: ' 2 bed near Edna ',
        types: ['Apartment', 'Condo'],
        purpose: 'rent',
        priceMax: 30000,
        minBeds: 2,
        subcity: 'Bole',
        subCityId: '6F0C1D2E-1111-4222-8333-944455556666',
        amenities: ['has_parking', 'is_furnished'],
        verifiedOnly: true,
      }, 'price_asc'),
    ).toEqual({
      q: '2 bed near Edna',
      property_type: 'apartment,condo',
      purpose: 'rent',
      max_price: '30000',
      min_bedrooms: '2',
      sub_city_id: '6f0c1d2e-1111-4222-8333-944455556666',
      has_parking: '1',
      is_furnished: '1',
      verified_only: '1',
      sort: 'price_asc',
    });
  });

  it('a sub-city known only by name is matched as a place', () => {
    expect(toSearchParams({ subcity: 'Bole' })).toEqual({ neighborhood: 'Bole' });
  });

  it('leaves out the defaults, and the key ignores key order', () => {
    expect(toSearchParams({ text: '', types: [] })).toEqual({});
    expect(searchKey({ purpose: 'sale', minBeds: 3 })).toBe(searchKey({ minBeds: 3, purpose: 'sale' }));
    expect(searchKey({ purpose: 'sale' }, 'newest')).not.toBe(searchKey({ purpose: 'sale' }));
  });

  it('formats a viewport the way the server reads it', () => {
    expect(formatBbox({ south: 8.9, west: 38.7, north: 9.1234567, east: 38.9 })).toBe('8.9,38.7,9.12346,38.9');
  });
});

describe('fromSearchParams', () => {
  it('applies a suggestion as the app filters, and round-trips', () => {
    const params = {
      q: 'garden', property_type: 'apartment', purpose: 'rent', max_price: '30000', bedrooms: '2',
      sub_city_id: '6f0c1d2e-1111-4222-8333-944455556666', has_parking: '1', verified_only: '1',
    };
    const f = fromSearchParams(params, 'Bole');
    expect(f).toEqual({
      text: 'garden', types: ['Apartment'], purpose: 'rent', priceMax: 30000, minBeds: 2,
      subCityId: '6f0c1d2e-1111-4222-8333-944455556666', subcity: 'Bole', amenities: ['has_parking'], verifiedOnly: true,
    });
    const { bedrooms: _exact, ...rest } = params;
    // The exact "2 bed" comes back as the app's "2+".
    expect(toSearchParams({ ...f, types: f.types ?? [] })).toEqual({ ...rest, min_bedrooms: '2' });
  });

  it('a neighborhood keeps its sub-city and its own name', () => {
    expect(fromSearchParams({ sub_city_id: '6f0c1d2e-1111-4222-8333-944455556666', neighborhood: 'Edna Mall' }, 'Edna Mall')).toEqual({
      text: '', subCityId: '6f0c1d2e-1111-4222-8333-944455556666', neighborhood: 'Edna Mall',
    });
  });
});
