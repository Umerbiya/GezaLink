import { describe, expect, it } from '@jest/globals';

import { AGENCY_LANGUAGES, isValidSlug, slugify, toAgencyForm, validateAgencyDraft, type AgencyDraft } from '@/lib/agency';

const DRAFT: AgencyDraft = {
  businessName: 'Bole Homes',
  slug: 'bole-homes',
  aboutEn: '',
  aboutAm: '  ',
  address: '',
  phone: '',
  website: '',
  languages: ['en', 'am'],
};

describe('agency rules (the portal copy, apps/portal/lib/agency.ts)', () => {
  it('slugifies a business name', () => {
    expect(slugify('Bole Homes & Co.')).toBe('bole-homes-and-co');
    expect(slugify('  Café   Tomoca  ')).toBe('cafe-tomoca');
    expect(slugify('ቤት')).toBe('');
    expect(slugify('a'.repeat(80)).length).toBe(60);
  });

  it('accepts a slug of 3 to 60 letters, digits and single dashes', () => {
    for (const ok of ['abc', 'bole-homes', 'a1-b2-c3']) expect([ok, isValidSlug(ok)]).toEqual([ok, true]);
    for (const bad of ['ab', 'Bole', 'bole--homes', '-bole', 'bole-', 'bole homes', 'a'.repeat(61)]) expect([bad, isValidSlug(bad)]).toEqual([bad, false]);
  });

  it('keeps the six languages the service accepts', () => {
    expect([...AGENCY_LANGUAGES]).toEqual(['en', 'am', 'om', 'ti', 'so', 'aa']);
  });
});

describe('validateAgencyDraft', () => {
  it('passes a complete draft', () => {
    expect(validateAgencyDraft(DRAFT, true)).toEqual([]);
  });

  it('points at the fields the door would refuse', () => {
    expect(validateAgencyDraft({ ...DRAFT, businessName: ' ' }, true)).toEqual(['businessName']);
    expect(validateAgencyDraft({ ...DRAFT, businessName: 'x'.repeat(161) }, true)).toEqual(['businessName']);
    expect(validateAgencyDraft({ ...DRAFT, slug: 'No Good' }, true)).toEqual(['slug']);
    expect(validateAgencyDraft({ ...DRAFT, slug: 'No Good' }, false)).toEqual([]); // an existing agency keeps its address
    expect(validateAgencyDraft({ ...DRAFT, website: 'bole.example' }, true)).toEqual(['website']);
    expect(validateAgencyDraft({ ...DRAFT, website: 'https://bole.example' }, true)).toEqual([]);
    expect(validateAgencyDraft({ ...DRAFT, languages: [] }, true)).toEqual(['languages']);
    expect(validateAgencyDraft({ ...DRAFT, languages: ['xx'] }, true)).toEqual(['languages']);
  });
});

describe('toAgencyForm', () => {
  it('trims, and sends null for an empty optional field', () => {
    expect(toAgencyForm({ ...DRAFT, businessName: '  Bole Homes ', address: ' Bole Rwanda ' })).toEqual({
      business_name: 'Bole Homes',
      about_en: null,
      about_am: null,
      office_address: 'Bole Rwanda',
      office_phone: null,
      website: null,
      languages: ['en', 'am'],
    });
  });
});
