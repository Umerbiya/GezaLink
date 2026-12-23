/** S6.6: what the sitemap offers a crawler: landing pages, agencies and listings, each with both languages, and each source failing alone. */
import { describe, expect, it, vi } from 'vitest';

const listings = vi.fn();
const agencies = vi.fn();
const landing = vi.fn();
const flags = vi.fn(async () => ({ v2_billing: true, v2_subscriptions: true }) as Record<string, boolean>);
vi.mock('@Gezalink/api/modules/admin', () => ({ evaluateFlags: () => flags() }));
vi.mock('@Gezalink/api/public/listing-detail', () => ({ getAllActiveListingIds: () => listings() }));
vi.mock('@Gezalink/api/public/lister-profile', () => ({ listAgencySlugsForSitemap: () => agencies() }));
vi.mock('@Gezalink/api/public/landing', () => ({ getLandingIndex: () => landing() }));

import sitemap from './sitemap';

const L1 = '0c0f6f0e-3c1a-4f55-9d3c-0d9a6f1c2b11';
const entry = (city_slug: string, type: string | null, purpose: string, count = 3) => ({
  city_id: 'c', city_name: 'X', city_slug, type, purpose, count, last_modified: '2026-12-01T00:00:00.000Z',
});

describe('sitemap', () => {
  it('lists the static pages, the landing pages, the agencies and the listings, each with an alternate per language', async () => {
    listings.mockResolvedValue([{ id: L1, updated_at: new Date('2026-12-02') }]);
    agencies.mockResolvedValue([{ slug: 'habesha-homes', updated_at: new Date('2026-12-03') }]);
    landing.mockResolvedValue([entry('addis-ababa', 'apartment', 'rent'), entry('addis-ababa', null, 'sale')]);
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://gezalink.et/en');
    expect(urls).toContain('https://gezalink.et/en/addis-ababa/apartments-for-rent');
    expect(urls).toContain('https://gezalink.et/en/addis-ababa/properties-for-sale');
    expect(urls).toContain('https://gezalink.et/en/agencies/habesha-homes');
    expect(urls).toContain(`https://gezalink.et/en/listings/${L1}`);
    const apt = (await sitemap()).find((e) => e.url.endsWith('/apartments-for-rent'))!;
    expect(apt.alternates?.languages).toEqual({
      en: 'https://gezalink.et/en/addis-ababa/apartments-for-rent',
      am: 'https://gezalink.et/am/addis-ababa/apartments-for-rent',
    });
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('offers /pricing only while plans are on sale (dec-23 ACC-04)', async () => {
    listings.mockResolvedValue([]);
    agencies.mockResolvedValue([]);
    landing.mockResolvedValue([]);
    const pricing = async () => (await sitemap()).some((e) => e.url.endsWith('/pricing'));
    flags.mockResolvedValueOnce({ v2_billing: true, v2_subscriptions: false });
    expect(await pricing()).toBe(false);
    flags.mockRejectedValueOnce(new Error('db down'));
    expect(await pricing()).toBe(false);
    expect(await pricing()).toBe(true);
  });

  it('puts the landing pages before the listings, all-types first in priority', async () => {
    listings.mockResolvedValue([{ id: L1, updated_at: new Date() }]);
    agencies.mockResolvedValue([]);
    landing.mockResolvedValue([entry('addis-ababa', 'apartment', 'rent'), entry('addis-ababa', null, 'rent')]);
    const map = await sitemap();
    const at = (s: string) => map.findIndex((e) => e.url.endsWith(s));
    expect(at('/apartments-for-rent')).toBeLessThan(at(`/listings/${L1}`));
    expect(map[at('/properties-for-rent')]!.priority).toBeGreaterThan(map[at('/apartments-for-rent')]!.priority!);
  });

  it('keeps going when one source fails: the static pages and the others still ship', async () => {
    listings.mockRejectedValue(new Error('db down'));
    agencies.mockResolvedValue([{ slug: 'a', updated_at: new Date() }]);
    landing.mockRejectedValue(new Error('db down'));
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://gezalink.et/en/pricing');
    expect(urls).toContain('https://gezalink.et/en/agencies/a');
    expect(urls.some((u) => u.includes('/listings/'))).toBe(false);
  });
});
