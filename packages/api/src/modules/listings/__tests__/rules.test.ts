import { describe, expect, it } from 'vitest';

import {
  assessMaterialChange,
  EDITABLE_STATUSES,
  expiryFrom,
  formatRejection,
  isLive,
  isTerminal,
  LISTING_STATUSES,
  missingForSubmit,
  outcomeFor,
  parseRejection,
  REJECTION_REASONS,
  TERMINAL_STATUSES,
} from '../rules';

const live = {
  title: 'Two bedroom apartment in Bole',
  description: 'x'.repeat(100),
  price: '100000.00',
  property_type: 'apartment',
  purpose: 'rent',
  sub_city_id: '00000000-0000-0000-0000-000000000001',
  neighborhood: 'Bole Medhanialem',
  lat: '9.0000000',
  lng: '38.7500000',
};

describe('assessMaterialChange (spec §1: "Edits to a live listing")', () => {
  it('a price change of exactly 30 % is minor and one cent over is material', () => {
    expect(assessMaterialChange(live, { price: 130000 }).reasons).toEqual([]);
    expect(assessMaterialChange(live, { price: 70000 }).reasons).toEqual([]);
    expect(assessMaterialChange(live, { price: 130001 }).reasons).toEqual(['price_change']);
    expect(assessMaterialChange(live, { price: 69999 }).reasons).toEqual(['price_change']);
  });

  it('purpose, type and sub-city are material only when they actually change', () => {
    expect(assessMaterialChange(live, { purpose: 'rent', property_type: 'apartment', sub_city_id: live.sub_city_id }).reasons).toEqual([]);
    expect(assessMaterialChange(live, { purpose: 'sale' }).reasons).toEqual(['purpose']);
    expect(assessMaterialChange(live, { property_type: 'house' }).reasons).toEqual(['property_type']);
    expect(assessMaterialChange(live, { sub_city_id: '00000000-0000-0000-0000-000000000002' })).toEqual({
      reasons: ['location'],
      fields: ['sub_city_id'],
    });
  });

  it('a pin that moves more than about 550 m is a location change, a small nudge is not', () => {
    expect(assessMaterialChange(live, { lat: 9.004, lng: 38.7505 }).reasons).toEqual([]);
    const moved = assessMaterialChange(live, { lat: 9.02 });
    expect(moved.reasons).toEqual(['location']);
    expect(moved.fields).toEqual(['lat', 'lng']); // a pin is one change: both coordinates wait together
  });

  it('adding a first pin or a first neighbourhood only adds detail', () => {
    const bare = { ...live, lat: null, lng: null, neighborhood: null };
    expect(assessMaterialChange(bare, { lat: 9.1, lng: 38.9, neighborhood: 'Bole' }).reasons).toEqual([]);
    expect(assessMaterialChange(live, { neighborhood: 'Megenagna' }).reasons).toEqual(['location']);
  });

  it('wording, amenities and availability are never material', () => {
    const r = assessMaterialChange(live, { title: 'Renamed', description: 'new words', is_negotiable: true, construction_status: 'ready_to_move' });
    expect(r).toEqual({ reasons: [], fields: [] });
  });

  it('more than half of the photos replaced is material (fed by the media service, S3.5)', () => {
    expect(assessMaterialChange(live, {}, { photosReplacedRatio: 0.5 }).reasons).toEqual([]);
    expect(assessMaterialChange(live, {}, { photosReplacedRatio: 0.51 }).reasons).toEqual(['photos']);
  });

  it('reasons accumulate in the order found, once each', () => {
    const r = assessMaterialChange(live, { price: 200000, purpose: 'sale', property_type: 'house' });
    expect(r.reasons).toEqual(['price_change', 'purpose', 'property_type']);
    expect(r.fields).toEqual(['price', 'purpose', 'property_type']);
  });
});

describe('missingForSubmit (the required-fields rule of spec §2)', () => {
  const ok = { title: 'A title long enough', price: '5000', description: 'd'.repeat(80), photoCount: 3 };
  it('accepts a listing at the limits', () => expect(missingForSubmit(ok)).toEqual([]));
  it.each([
    [{ title: 'short' }, ['title']],
    [{ price: '0' }, ['price']],
    [{ description: 'd'.repeat(79) }, ['description']],
    [{ description: null }, ['description']],
    [{ photoCount: 2 }, ['photos']],
    [{ title: '', price: '-1', description: '', photoCount: 0 }, ['title', 'price', 'description', 'photos']],
  ])('%j is missing %j', (patch, missing) => expect(missingForSubmit({ ...ok, ...patch })).toEqual(missing));
});

describe('status sets', () => {
  it('the four terminal statuses are exactly rented, sold, removed, archived, and none is editable', () => {
    expect([...TERMINAL_STATUSES].sort()).toEqual(['archived', 'removed', 'rented', 'sold']);
    for (const s of TERMINAL_STATUSES) expect(EDITABLE_STATUSES).not.toContain(s);
  });
  it('every status is classified; only active and under_offer are live', () => {
    expect(LISTING_STATUSES).toHaveLength(12);
    expect(LISTING_STATUSES.filter(isLive)).toEqual(['active', 'under_offer']);
    expect(LISTING_STATUSES.filter(isTerminal)).toHaveLength(4);
  });
  it('pending_payment is not editable: an open order was priced for the listing as submitted', () => {
    expect(EDITABLE_STATUSES).not.toContain('pending_payment');
  });
});

describe('closing, rejecting, expiry', () => {
  it('a rent listing closes as rented and a sale as sold', () => {
    expect(outcomeFor('rent')).toBe('rented');
    expect(outcomeFor('sale')).toBe('sold');
  });
  it('a rejection round-trips through the text column', () => {
    expect(parseRejection(formatRejection('poor_photos'))).toEqual({ code: 'poor_photos', note: null });
    expect(parseRejection(formatRejection('other', '  Photos are of another house.  '))).toEqual({ code: 'other', note: 'Photos are of another house.' });
    expect(parseRejection(null)).toBeNull();
    expect(REJECTION_REASONS).toContain('suspected_fraud');
  });
  it('a slot of N days expires N days after it goes live', () => {
    expect(expiryFrom(new Date('2026-12-01T00:00:00Z'), 30).toISOString()).toBe('2026-12-31T00:00:00.000Z');
  });
});
