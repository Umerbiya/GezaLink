import { describe, expect, it } from 'vitest';

import { agencyJsonLd, personJsonLd } from './lister-seo';

const agency = {
  business_name: 'Habesha Homes', slug: 'habesha-homes', logo_key: null, cover_key: null, about_en: 'We list homes.', about_am: 'ቤቶችን እንዘረዝራለን።',
  office_address: 'Bole Road', sub_city_name: 'Bole', city_name: 'Addis Ababa', office_phone: '+251911223344',
  website: 'https://habesha.example', languages: ['en', 'am'], license_number: null,
};

describe('agencyJsonLd', () => {
  it('is a RealEstateAgent with the page’s facts', () => {
    const ld = agencyJsonLd(agency, 'en');
    expect(ld).toMatchObject({
      '@type': 'RealEstateAgent', name: 'Habesha Homes', description: 'We list homes.', telephone: '+251911223344',
      sameAs: ['https://habesha.example'], knowsLanguage: ['English', 'Amharic'],
      address: { '@type': 'PostalAddress', streetAddress: 'Bole Road', addressLocality: 'Bole', addressRegion: 'Addis Ababa', addressCountry: 'ET' },
    });
    expect(String(ld.url)).toMatch(/\/en\/agencies\/habesha-homes$/);
  });

  it('describes in the reader’s language, and leaves out what the page does not have', () => {
    expect(agencyJsonLd(agency, 'am').description).toBe('ቤቶችን እንዘረዝራለን።');
    const bare = agencyJsonLd({ ...agency, about_en: null, about_am: null, office_address: null, sub_city_name: null, city_name: null, office_phone: null, website: null, languages: [] }, 'en');
    for (const k of ['description', 'address', 'telephone', 'sameAs', 'knowsLanguage', 'identifier', 'logo']) expect(bare, k).not.toHaveProperty(k);
  });

  it('carries the licence number only when the page was given it', () => {
    expect(agencyJsonLd(agency, 'en')).not.toHaveProperty('identifier');
    expect(agencyJsonLd({ ...agency, license_number: 'TL-123' }, 'en')).toMatchObject({ identifier: { value: 'TL-123' } });
  });
});

describe('personJsonLd', () => {
  it('has a name and a url and nothing private', () => {
    const ld = personJsonLd({ profile_id: 'abc', display_name: 'Abebe K.', avatar_key: null }, 'en');
    expect(ld).toMatchObject({ '@type': 'Person', name: 'Abebe K.' });
    expect(Object.keys(ld).sort()).toEqual(['@context', '@id', '@type', 'name', 'url']);
  });
});
