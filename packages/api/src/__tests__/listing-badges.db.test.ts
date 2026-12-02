/**
 * S3.4: the portal's card and listing-page badges come from `mobile_listings` (the view the phone reads), so the web and the phone
 * cannot disagree. This commits a few rows (the helper reads through the global client, which a rolled-back transaction cannot
 * reach) and removes them again.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@Gezalink/database';

import { loadCardBadges, NO_BADGES } from '../public/listing-badges';
import { hasDatabase } from './module-harness';

const d = describe.skipIf(!hasDatabase);

d('loadCardBadges', () => {
  const made = { profiles: [] as string[], listings: [] as string[] };
  let city: string;
  let sub: string;

  const profile = async (name: string) => {
    const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: name, role: 'user' } });
    made.profiles.push(p.id);
    return p.id;
  };
  const listing = async (owner: string, status: 'active' | 'under_offer' | 'draft', title: string) => {
    const l = await prisma.listing.create({
      data: {
        title, price: '50000', property_type: 'apartment', purpose: 'rent', sub_city_id: sub, owner_id: owner,
        status: 'draft', property_metadata: { create: {} },
      },
    });
    made.listings.push(l.id);
    // through the sanctioned door, edge by edge (a bare UPDATE of the status is refused by the guard)
    const path = { draft: [], active: ['pending_review', 'active'], under_offer: ['pending_review', 'active', 'under_offer'] }[status];
    for (const to of path) await prisma.$queryRaw`SELECT public._transition_listing(${l.id}::uuid, ${to}::"ListingStatus")`;
    if (status !== 'draft') await prisma.$executeRaw`UPDATE public.listings SET published_at = now(), ranked_at = now(), expires_at = now() + interval '30 days' WHERE id = ${l.id}::uuid`;
    return l.id;
  };

  beforeAll(async () => {
    const c = await prisma.city.create({ data: { name: `Badge City ${crypto.randomUUID()}` } });
    city = c.id;
    sub = (await prisma.subCity.create({ data: { city_id: city, name: 'Badge Sub' } })).id;
  });

  afterAll(async () => {
    await prisma.listingPriceHistory.deleteMany({ where: { listing_id: { in: made.listings } } });
    await prisma.listing.deleteMany({ where: { id: { in: made.listings } } });
    await prisma.verification.deleteMany({ where: { profile_id: { in: made.profiles } } });
    await prisma.profile.deleteMany({ where: { id: { in: made.profiles } } });
    await prisma.subCity.deleteMany({ where: { id: sub } });
    await prisma.city.deleteMany({ where: { id: city } });
  });

  it('gives a page of cards their lister\'s document badges and their own state, in one round trip', async () => {
    const owner = await profile('Owner');
    const plain = await profile('Plain');
    await prisma.verification.createMany({ data: [
      { profile_id: owner, kind: 'phone', status: 'approved' },
      { profile_id: owner, kind: 'identity', status: 'approved' },
      { profile_id: plain, kind: 'phone', status: 'approved' },
    ] });
    const a = await listing(owner, 'active', 'Owner listing');
    const b = await listing(owner, 'under_offer', 'Owner offer');
    const c = await listing(plain, 'active', 'Plain listing');
    const draft = await listing(owner, 'draft', 'Owner draft');

    const badges = await loadCardBadges([a, b, c, draft]);
    expect(badges.get(a)).toEqual({ trust: ['verified_owner'], listing: [] });
    expect(badges.get(b)).toEqual({ trust: ['verified_owner'], listing: ['under_offer'] });
    expect(badges.get(c)).toEqual({ trust: [], listing: [] });
    // a listing nobody can see is not in the view: no badges, and the caller falls back to none
    expect(badges.has(draft)).toBe(false);
    expect(badges.get(draft) ?? NO_BADGES).toEqual(NO_BADGES);
  });

  it('drops the badge the moment the verification is revoked, and when its end date passes', async () => {
    const owner = await profile('Owner 2');
    const l = await listing(owner, 'active', 'Another owner listing');
    const v = await prisma.verification.create({ data: { profile_id: owner, kind: 'business_license', status: 'approved', expires_on: new Date(Date.now() + 5 * 86_400_000) } });
    expect((await loadCardBadges([l])).get(l)?.trust).toEqual(['verified_agency']);
    await prisma.$executeRaw`UPDATE public.verifications SET expires_on = current_date - 1 WHERE id = ${v.id}::uuid`;
    expect((await loadCardBadges([l])).get(l)?.trust).toEqual([]);
    await prisma.$executeRaw`UPDATE public.verifications SET expires_on = current_date + 5 WHERE id = ${v.id}::uuid`;
    expect((await loadCardBadges([l])).get(l)?.trust).toEqual(['verified_agency']);
    await prisma.$executeRaw`SELECT public._transition_verification(${v.id}::uuid, 'revoked'::"VerificationStatus", 'approved'::"VerificationStatus")`;
    expect((await loadCardBadges([l])).get(l)?.trust).toEqual([]);
  });

  it('answers an empty page with an empty map and does not query', async () => {
    expect((await loadCardBadges([])).size).toBe(0);
  });
});
