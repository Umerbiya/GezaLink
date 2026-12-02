import { describe, expect, it } from 'vitest';

import {
  AMENITIES, dropBefore, emptyValues, firstIncompleteStep, fromDetail, moveId, photoHint, toPayload, validateStep, WIZARD_STEPS,
  type WizardValues,
} from './listing-wizard';

const complete = (over: Partial<WizardValues> = {}): WizardValues => ({
  ...emptyValues(), purpose: 'rent', property_type: 'apartment', sub_city_id: 'sc-1', title: 'Two bedroom apartment in Bole',
  description: 'd'.repeat(90), bedrooms: '2', bathrooms: '1', floor_count: '3', price: '55,000', ...over,
});

describe('validateStep', () => {
  it('has seven steps, review last', () => {
    expect(WIZARD_STEPS).toHaveLength(7);
    expect(WIZARD_STEPS[6]).toBe('review');
  });

  it('asks for purpose and type, then a sub-city', () => {
    expect(validateStep('purpose', emptyValues())).toEqual({ purpose: 'required', property_type: 'required' });
    expect(validateStep('purpose', complete())).toEqual({});
    expect(validateStep('location', emptyValues())).toEqual({ sub_city_id: 'required' });
    expect(validateStep('location', complete({ lat: 9, lng: null }))).toEqual({ lat: 'coordinates' });
    expect(validateStep('location', complete({ lat: 9, lng: 38 }))).toEqual({});
  });

  it('holds the title and the description to the service limits', () => {
    expect(validateStep('details', complete({ title: 'Short' })).title).toBe('titleShort');
    expect(validateStep('details', complete({ title: '' })).title).toBe('required');
    expect(validateStep('details', complete({ title: 'x'.repeat(201) })).title).toBe('titleLong');
    expect(validateStep('details', complete({ description: 'too short' })).description).toBe('descriptionShort');
    expect(validateStep('details', complete({ description: 'x'.repeat(5001) })).description).toBe('descriptionLong');
    expect(validateStep('details', complete())).toEqual({});
  });

  it('wants rooms except for land, and whole numbers', () => {
    expect(validateStep('details', complete({ bedrooms: '' })).bedrooms).toBe('required');
    expect(validateStep('details', complete({ bedrooms: '2.5' })).bedrooms).toBe('number');
    expect(validateStep('details', complete({ bedrooms: '-1' })).bedrooms).toBe('number');
    expect(validateStep('details', complete({ property_type: 'land', bedrooms: '', bathrooms: '' }))).toEqual({});
    expect(validateStep('details', complete({ area_sqm: '0' })).area_sqm).toBe('number');
    expect(validateStep('details', complete({ area_sqm: '85.5' }))).toEqual({});
  });

  it('needs three photos and a positive price', () => {
    expect(validateStep('photos', complete(), { photoCount: 2 })).toEqual({ photos: 'photosFew' });
    expect(validateStep('photos', complete(), { photoCount: 3 })).toEqual({});
    expect(validateStep('price', complete({ price: '' })).price).toBe('required');
    expect(validateStep('price', complete({ price: '0' })).price).toBe('pricePositive');
    expect(validateStep('price', complete({ price: 'abc' })).price).toBe('pricePositive');
    expect(validateStep('price', complete())).toEqual({});
  });

  it('finds the first step a lister must go back to', () => {
    expect(firstIncompleteStep(complete(), 3)).toBeNull();
    expect(firstIncompleteStep(complete(), 1)).toBe('photos');
    expect(firstIncompleteStep(complete({ title: 'x' }), 3)).toBe('details');
    expect(firstIncompleteStep(emptyValues(), 0)).toBe('purpose');
  });
});

describe('toPayload', () => {
  it('sends only the fields of the step, so a save never overwrites another step', () => {
    expect(toPayload(complete(), 'purpose')).toEqual({ purpose: 'rent', property_type: 'apartment' });
    expect(toPayload(complete({ neighborhood: '  Bole  ', lat: 9.01, lng: 38.7 }), 'location')).toEqual({
      sub_city_id: 'sc-1', neighborhood: 'Bole', lat: 9.01, lng: 38.7,
    });
    expect(toPayload(complete(), 'price')).toEqual({ price: 55000, is_negotiable: false, available_from: null });
    expect(toPayload(complete({ available_from: '2027-01-15' }), 'price').available_from).toBe('2027-01-15');
    expect(toPayload(complete(), 'photos')).toEqual({});
  });

  it('turns text into numbers and blank into null, and writes every amenity', () => {
    const d = toPayload(complete({ area_sqm: ' 85.5 ', description: '  ' }), 'details');
    expect(d).toMatchObject({ bedrooms: 2, bathrooms: 1, floor_count: 3, area_sqm: 85.5, description: null, construction_status: 'ready_to_move' });
    const a = toPayload(complete({ amenities: ['has_parking'] }), 'amenities');
    expect(Object.keys(a).sort()).toEqual([...AMENITIES].sort());
    expect(a).toMatchObject({ has_parking: true, has_generator: false });
  });

  it('with no step it is every field (Save changes on a live listing)', () => {
    const all = toPayload(complete({ lat: 9, lng: 38 }));
    for (const k of ['purpose', 'sub_city_id', 'title', 'has_parking', 'price', 'lat']) expect(all, k).toHaveProperty(k);
  });
});

describe('fromDetail', () => {
  it('reads a draft back into the form', () => {
    const v = fromDetail({
      title: 'T', description: null, price: '0.00', property_type: 'house', purpose: 'sale', sub_city_id: 's', neighborhood: null,
      lat: '9.01', lng: '38.7', is_negotiable: true, construction_status: 'off_plan',
      metadata: { bedrooms: 3, bathrooms: 2, area_sqm: '85.50', floor_count: 2, is_furnished: true, has_parking: true, has_generator: false,
        has_water_tank: false, has_elevator: false, has_security_guard: true, has_balcony_terrace: false },
    });
    expect(v).toMatchObject({ price: '', description: '', lat: 9.01, area_sqm: '85.5', bedrooms: '3', construction_status: 'off_plan', is_negotiable: true });
    expect(v.amenities.sort()).toEqual(['has_parking', 'has_security_guard']);
  });
});

describe('photos', () => {
  it('hints at a small or a tall photo and never blocks', () => {
    expect(photoHint(640, 480)).toBe('small');
    expect(photoHint(1200, 500)).toBe('small');
    expect(photoHint(900, 1600)).toBe('portrait');
    expect(photoHint(1600, 1200)).toBeNull();
  });

  it('reorders', () => {
    expect(moveId(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveId(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moveId(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
    expect(dropBefore(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(dropBefore(['a', 'b', 'c'], 'a', 'a')).toEqual(['a', 'b', 'c']);
  });
});
