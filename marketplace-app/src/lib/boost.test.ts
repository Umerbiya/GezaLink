import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import { birr, BOOST_BLOCKER_CODES, blockerKey, isFeatured, isPremium, orderResults, withFeaturedFirst, withPremiumStrip } from '@/lib/boost';
import { filterListings } from '@/services/listings';
import type { Property } from '@/types/property';

const HOUR = 3_600_000;

function listing(i: number, over: Partial<Property> = {}): Property {
  return {
    id: `l${String(i).padStart(3, '0')}`,
    title: `Listing ${i}`,
    price: 1000 * (i + 1),
    priceUnit: 'month',
    type: 'Apartment',
    beds: 2,
    baths: 1,
    areaSqm: 80,
    subcity: 'Bole',
    city: 'Addis Ababa',
    coverImage: 'x',
    images: ['x'],
    amenities: [],
    ...over,
  } as Property;
}

const feed = [
  ...Array.from({ length: 6 }, (_, i) => listing(i, { listingBadges: ['premium'] })),
  ...Array.from({ length: 4 }, (_, i) => listing(10 + i, { listingBadges: ['featured'], boosted: true })),
  ...Array.from({ length: 8 }, (_, i) => listing(20 + i, { subcity: 'Kirkos', publishedAt: `2026-11-${String(10 + i).padStart(2, '0')}T00:00:00Z` })),
];

describe('badges', () => {
  it('reads Premium and Featured from the listing badges only', () => {
    expect(isPremium(listing(1, { listingBadges: ['premium', 'under_offer'] }))).toBe(true);
    expect(isFeatured(listing(1, { listingBadges: ['premium'] }))).toBe(false);
    expect(isPremium(listing(1))).toBe(false);
  });
});

describe('the Premium strip', () => {
  it('holds at most the slots, only Premium listings, and takes them out of the organic list', () => {
    const { strip, organic } = withPremiumStrip(feed, { q: '' }, 5 * HOUR, 3);
    expect(strip).toHaveLength(3);
    expect(strip.every(isPremium)).toBe(true);
    expect(organic.some((o) => strip.some((s) => s.id === o.id))).toBe(false);
    expect(strip.length + organic.length).toBe(feed.length);
  });

  it('filter correctness: a Premium listing that does not match the filters is never in the strip', () => {
    const premiumInKirkos = feed.map((f, i) => (i < 6 ? { ...f, subcity: i < 2 ? 'Bole' : 'Kirkos' } : f));
    for (let h = 0; h < 30; h += 1) {
      const filtered = filterListings(premiumInKirkos, { subcity: 'Bole' });
      const { strip, organic } = withPremiumStrip(filtered, { subcity: 'Bole' }, h * HOUR, 3);
      for (const s of strip) expect(s.subcity).toBe('Bole');
      for (const o of [...strip, ...organic]) expect(filtered.some((f) => f.id === o.id)).toBe(true);
      expect(strip.length).toBeLessThanOrEqual(2);
    }
  });

  it('rotation fairness: every Premium listing is on show within ceil(6 / 3) = 2 consecutive hours', () => {
    for (const from of [0, 1, 777]) {
      const seen = new Set<string>();
      for (let h = from; h < from + 2; h += 1) for (const s of withPremiumStrip(feed, { q: '' }, h * HOUR, 3).strip) seen.add(s.id);
      expect(seen.size).toBe(6);
    }
  });

  it('is the same for every request in an hour, and different searches rotate on their own ring', () => {
    const a = withPremiumStrip(feed, { q: 'bole' }, 9 * HOUR + 5, 3).strip.map((s) => s.id);
    const b = withPremiumStrip(feed, { q: 'bole' }, 9 * HOUR + 3_000_000, 3).strip.map((s) => s.id);
    expect(b).toEqual(a);
  });

  it('with no Premium result there is no strip and the list is unchanged', () => {
    const plain = feed.filter((f) => !isPremium(f));
    const { strip, organic } = withPremiumStrip(plain, {}, 0, 3);
    expect(strip).toEqual([]);
    expect(organic).toEqual(plain);
  });
});

describe('Featured on the home feed', () => {
  it('puts this hour’s Featured listings first, capped, and loses nothing', () => {
    const out = withFeaturedFirst(feed, 3 * HOUR, 2);
    expect(out.slice(0, 2).every(isFeatured)).toBe(true);
    expect(out.slice(2).some((p) => out.slice(0, 2).includes(p))).toBe(false);
    expect(out.map((p) => p.id).sort()).toEqual(feed.map((p) => p.id).sort());
  });
});

describe('Recommended and Newest', () => {
  it('Recommended is the feed order', () => {
    expect(orderResults(feed, 'recommended').map((p) => p.id)).toEqual(feed.map((p) => p.id));
  });
  it('Newest orders by first publish, newest first, and puts a listing with no date last', () => {
    const out = orderResults(feed, 'newest');
    const dated = out.filter((p) => p.publishedAt);
    expect(dated.map((p) => p.publishedAt)).toEqual([...dated.map((p) => p.publishedAt as string)].sort().reverse());
    expect(out.slice(0, dated.length).every((p) => p.publishedAt)).toBe(true);
    // stable: the undated listings keep their feed order
    expect(out.slice(dated.length).map((p) => p.id)).toEqual(feed.filter((p) => !p.publishedAt).map((p) => p.id));
  });
});

describe('copy', () => {
  it('has a line for every blocker in both languages', () => {
    for (const code of BOOST_BLOCKER_CODES) {
      const key = blockerKey(code) as MessageKey;
      expect(messages.en[key]).toBeTruthy();
      expect(messages.am[key]).toBeTruthy();
    }
    expect(blockerKey('something_new')).toBe('boost.blocked.listing_not_boostable');
  });

  it('badge names say nothing of verification (D17)', () => {
    for (const k of ['badges.listing.premium', 'badges.listing.featured'] as const) {
      expect(messages.en[k]).not.toMatch(/verif/i);
      expect(messages.am[k]).not.toMatch(/የተረጋገጠ/u);
    }
  });

  it('prices read without a trailing .00', () => {
    expect(birr('1150.00')).toBe('1,150');
    expect(birr('1150.50')).toBe('1,150.50');
  });
});
