/**
 * S6.6: the closed-listing clock, the landing pages and the sitemap reads, against a real database, every test rolled back.
 *
 * Proved here: `closed_at` is stamped by the trigger on every way into rented, sold, expired, removed or archived, kept when one closed
 * status turns into another (the 30 days run from when the listing stopped being available), and cleared when the listing leaves the set
 * (a renewal); a landing page holds exactly the discoverable listings of its city, purpose and type (never another city, the other
 * purpose, a paused, rented or draft listing), its Featured strip holds only live Featured listings that match the page, the all-types
 * page counts every type, the area counts add up, an address that is not one is `null`; the sitemap's index lists only pages with
 * something on them and counts what the pages show; the agency list holds agencies with a live listing only.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: <T>(fn: T) => fn }));
vi.mock('@sentry/nextjs', () => ({ startSpan: (_o: unknown, f: () => unknown) => f(), captureException: () => undefined }));
vi.mock('../rate-limit', () => ({ checkRateLimit: async () => undefined, getSearchApiLimit: () => ({}) }));

import { hasDatabase, inWorld, type World } from '../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

type Landing = typeof import('../landing');
type Lister = typeof import('../lister-profile');
let landing: Landing;
let lister: Lister;
beforeAll(async () => {
  landing = await import('../landing');
  lister = await import('../lister-profile');
});

/** A status change the way a door makes it: the guard needs the transaction-local flag. */
async function move(w: World, listingId: string, to: string): Promise<void> {
  await w.asService();
  await w.rows(`SELECT set_config('gezalink.transition', 'listing', true)`);
  await w.rows(`UPDATE listings SET status = $2::"ListingStatus" WHERE id = $1::uuid`, listingId, to);
  await w.rows(`SELECT set_config('gezalink.transition', '', true)`);
}

const closedAt = async (w: World, id: string) =>
  (await w.one<{ closed_at: Date | null }>(`SELECT closed_at FROM listings WHERE id = $1::uuid`, id)).closed_at;

d('listings.closed_at', () => {
  it('is stamped on the way into each closed status, and is null while the listing is live', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      for (const to of ['rented', 'sold', 'expired', 'removed', 'archived']) {
        const id = await w.listing(owner, { status: 'active' });
        expect(await closedAt(w, id), `${to}: before`).toBeNull();
        await move(w, id, to);
        const at = await closedAt(w, id);
        expect(at, to).not.toBeNull();
        expect(Math.abs(at!.getTime() - Date.now()), `${to}: stamped now`).toBeLessThan(60_000);
      }
      // a pause is not a close
      const paused = await w.listing(owner, { status: 'active' });
      await move(w, paused, 'paused');
      expect(await closedAt(w, paused)).toBeNull();
    }));

  it('keeps the first date when one closed status turns into another, and clears it when the listing is renewed', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const id = await w.listing(owner, { status: 'active' });
      await move(w, id, 'expired');
      await w.rows(`UPDATE listings SET closed_at = now() - interval '10 days' WHERE id = $1::uuid`, id);
      const first = await closedAt(w, id);
      await move(w, id, 'removed'); // a take-down of an expired listing
      expect((await closedAt(w, id))!.getTime()).toBe(first!.getTime());

      const renewed = await w.listing(owner, { status: 'active' });
      await move(w, renewed, 'expired');
      expect(await closedAt(w, renewed)).not.toBeNull();
      await move(w, renewed, 'pending_review'); // renewListing
      expect(await closedAt(w, renewed)).toBeNull();
    }));

  it('is not written by an update that does not change the status', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const id = await w.listing(owner, { status: 'active' });
      await w.rows(`UPDATE listings SET title = 'Another title for the same listing' WHERE id = $1::uuid`, id);
      expect(await closedAt(w, id)).toBeNull();
    }));
});

/** A Featured boost written as the service role (the doors are proved in `boosts.db.test.ts`; this is the fixture). */
async function featured(w: World, listingId: string): Promise<void> {
  await w.asService();
  const l = await w.one<{ owner_id: string; city_id: string }>(
    `SELECT l.owner_id, sc.city_id FROM listings l JOIN sub_cities sc ON sc.id = l.sub_city_id WHERE l.id = $1::uuid`, listingId);
  const ent = await w.one<{ id: string }>(
    `INSERT INTO entitlements (user_id, kind, duration_days, source, status) VALUES ($1::uuid, 'boost_featured', 7, 'grant', 'consumed') RETURNING id`, l.owner_id);
  await w.rows(
    `INSERT INTO listing_boosts (listing_id, kind, entitlement_id, city_id, duration_days, starts_at, ends_at, status)
     VALUES ($1::uuid, 'featured', $2::uuid, $3::uuid, 7, now() - interval '1 hour', now() + interval '7 days', 'active')`,
    listingId, ent.id, l.city_id);
}

async function city(w: World, name: string) {
  const c = await w.one<{ id: string }>(`INSERT INTO cities (name) VALUES ($1) RETURNING id`, name);
  const mk = async (n: string) => (await w.one<{ id: string }>(`INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, $2) RETURNING id`, c.id, n)).id;
  return { id: c.id, a: await mk('Bole'), b: await mk('Yeka') };
}

async function place(w: World, owner: string, sub: string, o: { status?: string; type?: string; purpose?: string } = {}): Promise<string> {
  const id = await w.listing(owner, { status: o.status ?? 'active', type: o.type, purpose: o.purpose, photos: 1 });
  await w.rows(`UPDATE listings SET sub_city_id = $2::uuid WHERE id = $1::uuid`, id, sub);
  return id;
}

const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id).sort();
const unique = () => `Landing ${crypto.randomUUID().slice(0, 8)}`;

d('a landing page', () => {
  it('holds exactly the discoverable listings of its city, purpose and type', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const name = unique();
      const x = await city(w, name);
      const other = await city(w, unique());
      const slug = (await landing.listLandingCities(w.tx)).find((c) => c.id === x.id)!.slug;

      const aptRent = [await place(w, owner, x.a), await place(w, owner, x.a), await place(w, owner, x.b)];
      const underOffer = await place(w, owner, x.b, { status: 'under_offer' });
      const house = await place(w, owner, x.a, { type: 'house' });
      const aptSale = await place(w, owner, x.a, { purpose: 'sale' });
      await place(w, owner, x.a, { status: 'paused' });
      await place(w, owner, x.a, { status: 'rented' });
      await place(w, owner, x.a, { status: 'draft' });
      await place(w, owner, other.a); // another city, same type and purpose

      const apts = (await landing.getLandingPage({ citySlug: slug, segment: 'apartments-for-rent' }, w.tx))!;
      expect(ids(apts.items)).toEqual([...aptRent, underOffer].sort());
      expect(apts.total).toBe(4);
      expect(apts.city).toMatchObject({ id: x.id, name, slug });
      expect(apts.areas).toEqual([{ id: x.b, name: 'Yeka', count: 2 }, { id: x.a, name: 'Bole', count: 2 }].sort((p, q) => q.count - p.count || p.name.localeCompare(q.name)));

      const all = (await landing.getLandingPage({ citySlug: slug, segment: 'properties-for-rent' }, w.tx))!;
      expect(ids(all.items)).toEqual([...aptRent, underOffer, house].sort());
      const sale = (await landing.getLandingPage({ citySlug: slug, segment: 'properties-for-sale' }, w.tx))!;
      expect(ids(sale.items)).toEqual([aptSale]);
      const land = (await landing.getLandingPage({ citySlug: slug, segment: 'land-for-sale' }, w.tx))!;
      expect(land.total).toBe(0);
      expect(land.items).toEqual([]);
    }));

  it('shows Featured listings that are live in the city and match the page, and nothing else', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const x = await city(w, unique());
      const elsewhere = await city(w, unique());
      const slug = (await landing.listLandingCities(w.tx)).find((c) => c.id === x.id)!.slug;
      const apt = await place(w, owner, x.a);
      const house = await place(w, owner, x.a, { type: 'house' });
      const plain = await place(w, owner, x.a);
      const far = await place(w, owner, elsewhere.a);
      for (const id of [apt, house, far]) await featured(w, id);

      const page = async (segment: string) => (await landing.getLandingPage({ citySlug: slug, segment }, w.tx))!;
      expect(ids((await page('apartments-for-rent')).featured)).toEqual([apt]);
      expect(ids((await page('houses-for-rent')).featured)).toEqual([house]);
      expect(ids((await page('properties-for-rent')).featured)).toEqual([apt, house].sort());
      expect(ids((await page('apartments-for-sale')).featured)).toEqual([]);
      // the unboosted listing is organic only
      expect(ids((await page('apartments-for-rent')).items)).toContain(plain);
      expect((await page('apartments-for-rent')).featured.map((f) => f.id)).not.toContain(plain);
    }));

  it('is null for an address that is not one: an unknown city, a segment the page would not have written', () =>
    inWorld(async (w) => {
      const x = await city(w, unique());
      const slug = (await landing.listLandingCities(w.tx)).find((c) => c.id === x.id)!.slug;
      expect(await landing.getLandingPage({ citySlug: 'nowhere-at-all', segment: 'apartments-for-rent' }, w.tx)).toBeNull();
      expect(await landing.getLandingPage({ citySlug: slug, segment: 'Apartments-for-rent' }, w.tx)).toBeNull();
      expect(await landing.getLandingPage({ citySlug: slug, segment: 'flats-for-rent' }, w.tx)).toBeNull();
    }));

  it('leaves out an inactive city', () =>
    inWorld(async (w) => {
      const x = await city(w, unique());
      await w.rows(`UPDATE cities SET is_active = false WHERE id = $1::uuid`, x.id);
      expect((await landing.listLandingCities(w.tx)).some((c) => c.id === x.id)).toBe(false);
    }));
});

d('the sitemap reads', () => {
  it('lists a landing page only when it has a listing, and counts what the page shows', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const x = await city(w, unique());
      await place(w, owner, x.a);
      await place(w, owner, x.b);
      await place(w, owner, x.a, { type: 'house' });
      await place(w, owner, x.a, { purpose: 'sale', type: 'land' });
      await place(w, owner, x.a, { status: 'paused' });
      await place(w, owner, x.a, { status: 'sold', type: 'condo' });

      const mine = (await landing.computeLandingIndex(w.tx)).filter((e) => e.city_id === x.id);
      const key = (e: { type: string | null; purpose: string }) => `${e.purpose}:${e.type ?? 'all'}`;
      expect(Object.fromEntries(mine.map((e) => [key(e), e.count]))).toEqual({
        'rent:all': 3, 'rent:apartment': 2, 'rent:house': 1, 'sale:all': 1, 'sale:land': 1,
      });
      for (const e of mine) expect(new Date(e.last_modified).getTime()).toBeGreaterThan(Date.now() - 3_600_000);

      // each indexed page really has that many listings
      for (const e of mine) {
        const p = (await landing.getLandingPage({ citySlug: e.city_slug, segment: `${e.type ? { apartment: 'apartments', house: 'houses', land: 'land' }[e.type] : 'properties'}-for-${e.purpose}` }, w.tx))!;
        expect(p.total + p.premium.length, key(e)).toBe(e.count);
      }
    }));

  it('lists agencies that have a live listing, and no other', () =>
    inWorld(async (w) => {
      const mk = async (name: string, slug: string, status: string | null) => {
        const owner = await w.profile('user', { name });
        await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, owner);
        await w.rows(`INSERT INTO agency_profiles (profile_id, business_name, slug, sub_city_id) VALUES ($1::uuid, $2, $3, $4::uuid)`, owner, name, slug, await w.subCity());
        if (status) await w.listing(owner, { status, photos: 1 });
      };
      const tag = crypto.randomUUID().slice(0, 8);
      await mk('Live Agency', `live-${tag}`, 'active');
      await mk('Paused Agency', `paused-${tag}`, 'paused');
      await mk('Empty Agency', `empty-${tag}`, null);
      const slugs = (await lister.listAgencySlugsForSitemap(w.tx)).map((a) => a.slug);
      expect(slugs).toContain(`live-${tag}`);
      expect(slugs).not.toContain(`paused-${tag}`);
      expect(slugs).not.toContain(`empty-${tag}`);
    }));
});
