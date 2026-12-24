/**
 * The smart search against a real database (migration 20261226100000_v2_smart_search), every test rolled back.
 *
 * Proved here: a listing a visitor cannot see (draft, paused, pending, rejected, removed, soft-deleted) is never returned by the search,
 * the count, the map or the suggestions, and its text never becomes a correction or a suggested neighborhood; the map's coordinates are
 * the view's blurred ones; typos, Amharic names, aliases, the Ethiopic fold and natural language find what they should; "verified only"
 * is the cards' own trust-badge derivation; the Premium strip matches every filter and is left out of the organic pages; paging shows
 * every listing once; price sorts ignore the score; the triggers keep the document current; `anon` can run the reads and cannot read the
 * tables; SQL `_search_normalize` equals the TypeScript normalizer on the shared fixture.
 *
 * Every search is scoped to the test's own city, so rows other suites committed cannot change an answer.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { normalizeSearchText, savedFiltersToQuery } from '@Gezalink/core-sdk/search';
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { jitterCoord } from '../../../geo-obfuscation';
import { decodeSmartCursor, smartCount, smartMap, smartSearchPage, suggest } from '../index';

const d = describe.skipIf(!hasDatabase);

const fixture = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../core-sdk/src/__fixtures__/search-query.json'), 'utf8'),
) as { normalize: { input: string; output: string }[] };

type Place = { cityId: string; bole: string; kirkos: string };

/** A city of our own with two sub-cities named as in Addis Ababa, with their Amharic names and aliases. */
async function places(w: World): Promise<Place> {
  await w.asService();
  const c = await w.one<{ id: string }>(
    `INSERT INTO cities (name, name_am) VALUES ('Search City ' || gen_random_uuid(), 'ሙከራ ከተማ') RETURNING id`);
  const bole = await w.one<{ id: string }>(
    `INSERT INTO sub_cities (city_id, name, name_am, aliases) VALUES ($1::uuid, 'Bole', 'ቦሌ', ARRAY['Bolé']) RETURNING id`, c.id);
  const kirkos = await w.one<{ id: string }>(
    `INSERT INTO sub_cities (city_id, name, name_am, aliases) VALUES ($1::uuid, 'Kirkos', 'ቂርቆስ', ARRAY['Kazanchis']) RETURNING id`, c.id);
  return { cityId: c.id, bole: bole.id, kirkos: kirkos.id };
}

type Make = {
  sub: string; title: string; status?: string; price?: number; purpose?: 'rent' | 'sale'; type?: string; beds?: number; baths?: number;
  hood?: string | null; woreda?: string | null; description?: string; lat?: number; lng?: number; showMap?: boolean; rankedMinutesAgo?: number;
};

async function make(w: World, owner: string, m: Make): Promise<string> {
  await w.asService();
  const id = await w.listing(owner, {
    status: m.status ?? 'active', title: m.title, price: m.price ?? 20000, purpose: m.purpose ?? 'rent', type: m.type ?? 'apartment',
    description: m.description ?? 'A clean, bright home close to shops and transport. '.repeat(3),
  });
  await w.rows(
    `UPDATE listings SET sub_city_id = $2::uuid, neighborhood = $3, lat = $4, lng = $5, show_map = $6,
            ranked_at = now() - make_interval(mins => $7)
      WHERE id = $1::uuid`,
    id, m.sub, m.hood ?? null, m.lat ?? 9.0, m.lng ?? 38.75, m.showMap ?? true, m.rankedMinutesAgo ?? 10);
  await w.rows(`UPDATE property_metadata SET bedrooms = $2, bathrooms = $3, woreda = $4 WHERE id = $1::uuid`,
    id, m.beds ?? 1, m.baths ?? 1, m.woreda ?? null);
  return id;
}

/** As a guest: the role the portal's public pages and the app's signed-out reads use. */
async function asAnon(w: World): Promise<void> {
  await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
  await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
}

async function allIds(w: World, q: Parameters<typeof smartSearchPage>[1]): Promise<string[]> {
  const out: string[] = [];
  let page = await smartSearchPage(w.tx, q);
  out.push(...page.premiumIds, ...page.ids);
  while (page.nextCursor) {
    page = await smartSearchPage(w.tx, q, { cursor: page.nextCursor });
    out.push(...page.ids);
  }
  return out;
}

d('visibility', () => {
  it('a typed property reference finds exactly that listing, from the search, the count and the map, and never a hidden one', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const live = await make(w, owner, { sub: p.bole, title: 'Referenced flat' });
      await make(w, owner, { sub: p.bole, title: 'Another flat' });
      const draft = await make(w, owner, { sub: p.bole, title: 'Draft flat', status: 'draft' });
      const refOf = async (id: string) => (await w.one<{ r: string }>(`SELECT reference_number AS r FROM listings WHERE id = $1::uuid`, id)).r;
      const [liveRef, draftRef] = [await refOf(live), await refOf(draft)];

      await asAnon(w);
      const typed = liveRef.toLowerCase().replace(/-/g, ' ');
      expect((await smartSearchPage(w.tx, { q: typed, purpose: 'sale' })).ids).toEqual([live]);
      expect(await smartCount(w.tx, { q: typed })).toBe(1);
      expect((await smartMap(w.tx, { q: typed }, { sw: { lat: 8, lng: 38 }, ne: { lat: 10, lng: 39 } })).pins.map((x) => x.id)).toEqual([live]);
      expect((await smartSearchPage(w.tx, { q: draftRef })).total).toBe(0);
      expect(await smartCount(w.tx, { q: draftRef })).toBe(0);
    }));

  it('returns only discoverable listings, from the search, the count, the map and the suggestions', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const live = await make(w, owner, { sub: p.bole, title: 'Sunny flat near Edna Mall', hood: 'Edna Mall' });
      const live2 = await make(w, owner, { sub: p.bole, title: 'Quiet flat by Edna Mall', hood: 'Edna Mall' });
      const offer = await make(w, owner, { sub: p.bole, title: 'Flat under offer', status: 'under_offer' });
      const hidden: string[] = [];
      for (const status of ['draft', 'paused', 'pending_review', 'rejected', 'removed']) {
        hidden.push(await make(w, owner, { sub: p.bole, title: `Zanzibarish secret ${status}`, status, hood: 'Hidden Garden Hood' }));
      }
      const deleted = await make(w, owner, { sub: p.bole, title: 'Zanzibarish deleted', hood: 'Hidden Garden Hood' });
      await w.rows(`UPDATE listings SET deleted_at = now() WHERE id = $1::uuid`, deleted);
      hidden.push(deleted);

      await asAnon(w);
      const ids = await allIds(w, { city_id: p.cityId });
      expect(ids.sort()).toEqual([live, live2, offer].sort());
      expect(await smartCount(w.tx, { city_id: p.cityId })).toBe(3);
      expect(await smartCount(w.tx, { city_id: p.cityId, q: 'zanzibarish' })).toBe(0);

      const map = await smartMap(w.tx, { city_id: p.cityId }, { sw: { lat: 8, lng: 38 }, ne: { lat: 10, lng: 39 } });
      expect(map.pins.map((x) => x.id).sort()).toEqual([live, live2, offer].sort());

      // A hidden listing's words are not a correction, and its neighborhood is never offered.
      const words = await w.rows<{ term: string }>(`SELECT term FROM _search_rewrite('zanzibarish')`);
      expect(words[0]!.term).toBe('zanzibarish');
      const hood = await suggest(w.tx, 'hidden garden');
      expect(hood.suggestions.filter((s) => s.kind === 'place' && s.place === 'neighborhood')).toEqual([]);
      const listings = await suggest(w.tx, 'zanzibarish');
      expect(listings.suggestions.filter((s) => s.kind === 'listing')).toEqual([]);

      // Two live listings naming it make a neighborhood worth offering.
      const edna = await suggest(w.tx, 'edna');
      const row = edna.suggestions.find((s) => s.kind === 'place' && s.place === 'neighborhood');
      expect(row).toMatchObject({ label: 'Edna Mall', parent: 'Bole', listings: 2, query: { sub_city_id: p.bole, neighborhood: 'Edna Mall' } });
    }));

  it('lets a guest run the reads but not read the search tables', () =>
    inWorld(async (w) => {
      await asAnon(w);
      await expect(w.rows(`SELECT count(*) FROM _listing_search('{}'::jsonb, 1, 0)`)).resolves.toBeDefined();
      expect(await w.refusal(() => w.rows(`SELECT * FROM listing_search_documents LIMIT 1`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`SELECT * FROM search_vocabulary LIMIT 1`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`SELECT * FROM _listing_search_rows('{}'::jsonb)`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`SELECT _search_refresh_documents(ARRAY[]::uuid[])`))).toMatch(/permission denied/);
    }));
});

d('the map keeps the blur', () => {
  it('draws a hidden pin at the view’s blurred point, and the viewport is tested against that point', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const shown = await make(w, owner, { sub: p.bole, title: 'Shown pin', lat: 9.01, lng: 38.76, showMap: true });
      const blurred = await make(w, owner, { sub: p.bole, title: 'Blurred pin', lat: 9.02, lng: 38.77, showMap: false });
      await asAnon(w);
      const map = await smartMap(w.tx, { city_id: p.cityId }, { sw: { lat: 8.9, lng: 38.6 }, ne: { lat: 9.1, lng: 38.9 } });
      const view = await w.rows<{ id: string; lat: number; lng: number }>(
        `SELECT id::text AS id, lat, lng FROM mobile_listings WHERE id = ANY($1::uuid[])`, [shown, blurred]);
      for (const v of view) {
        const pin = map.pins.find((x) => x.id === v.id)!;
        expect([pin.lat, pin.lng]).toEqual([Number(v.lat), Number(v.lng)]);
      }
      const b = map.pins.find((x) => x.id === blurred)!;
      expect(b.show_map).toBe(false);
      expect(b.lat === 9.02 && b.lng === 38.77).toBe(false);
      // ... and it is the very point the legacy map and the listing page draw (`jitterCoord`), so two reads cannot be compared to narrow it.
      const legacy = jitterCoord(blurred, 9.02, 38.77);
      expect(b.lat).toBeCloseTo(legacy.lat, 9);
      expect(b.lng).toBeCloseTo(legacy.lng, 9);
      // A box drawn tight round the TRUE point, which the blurred point lies outside, does not reveal it.
      const v = view.find((x) => x.id === blurred)!;
      const tight = { sw: { lat: 9.02 - 1e-6, lng: 38.77 - 1e-6 }, ne: { lat: 9.02 + 1e-6, lng: 38.77 + 1e-6 } };
      const inside = Number(v.lat) >= tight.sw.lat && Number(v.lat) <= tight.ne.lat && Number(v.lng) >= tight.sw.lng && Number(v.lng) <= tight.ne.lng;
      const res = await smartMap(w.tx, { city_id: p.cityId }, tight);
      expect(res.ids.includes(blurred)).toBe(inside);
    }));
});

d('matching', () => {
  it('finds through typos, Amharic names, aliases and the Ethiopic fold', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const bole = await make(w, owner, { sub: p.bole, title: 'Modern apartment with a view' });
      const kirkos = await make(w, owner, { sub: p.kirkos, title: 'Office space on the main road', type: 'commercial' });
      const hayat = await make(w, owner, { sub: p.kirkos, title: 'ሐያት አካባቢ የሚከራይ ቤት', type: 'house' });
      await asAnon(w);
      const search = async (q: string) => (await smartSearchPage(w.tx, { city_id: p.cityId, q })).ids;

      expect(await search('bole')).toEqual([bole]);
      expect(await search('boel')).toEqual([bole]);
      expect(await search('ቦሌ')).toEqual([bole]);
      expect(await search('Bolé')).toEqual([bole]);
      expect(await search('kazanchis')).toEqual(expect.arrayContaining([kirkos, hayat]));
      expect(await search('apartmnt')).toEqual([bole]);
      expect(await search('ሀያት')).toEqual([hayat]);
      // A type word in either language finds the type, whatever the title says.
      expect(await search('villa')).toEqual([hayat]);
      expect(await search('ሱቅ')).toEqual([kirkos]);

      const page = await smartSearchPage(w.tx, { city_id: p.cityId, q: 'boel' });
      expect(page.interpretation.words).toEqual([{ input: 'boel', term: 'bole' }]);
    }));

  it('reads natural language into filters, and relaxes to any word when every word finds nothing', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const match = await make(w, owner, { sub: p.bole, title: 'Two bedroom flat', beds: 2, price: 25000 });
      await make(w, owner, { sub: p.bole, title: 'Three bedroom flat', beds: 3, price: 25000 });
      await make(w, owner, { sub: p.bole, title: 'Pricey two bedroom', beds: 2, price: 45000 });
      await make(w, owner, { sub: p.bole, title: 'Two bedroom for sale', beds: 2, price: 25000, purpose: 'sale' });
      await make(w, owner, { sub: p.kirkos, title: 'Two bedroom elsewhere', beds: 2, price: 25000 });
      await asAnon(w);

      const page = await smartSearchPage(w.tx, { city_id: p.cityId, q: '2 bed apartment for rent in Bole under 30k' });
      expect(page.ids).toEqual([match]);
      expect(page.interpretation.query).toMatchObject({ bedrooms: 2, max_price: 30000, purpose: 'rent', property_type: ['apartment'], q: 'bole' });
      expect(page.interpretation.relaxed).toBe(false);

      // `literal` searches the words as written.
      const literal = await smartSearchPage(w.tx, { city_id: p.cityId, q: '2 bed under 30k', literal: true });
      expect(literal.interpretation.terms).toEqual([]);

      // "bole kirkos": no listing is in both, so either one does, and the answer says so.
      const relaxed = await smartSearchPage(w.tx, { city_id: p.cityId, q: 'bole kirkos' });
      expect(relaxed.interpretation.relaxed).toBe(true);
      expect(relaxed.ids).toHaveLength(5);
      expect(await smartCount(w.tx, { city_id: p.cityId, q: 'bole kirkos' })).toBe(5);
    }));

  it('ranks a place match and a title match above a body match', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const body = await make(w, owner, { sub: p.kirkos, title: 'Flat', description: 'Ten minutes from Bole by taxi, very quiet street. '.repeat(2), rankedMinutesAgo: 1 });
      const place = await make(w, owner, { sub: p.bole, title: 'Flat', rankedMinutesAgo: 50 });
      await asAnon(w);
      expect((await smartSearchPage(w.tx, { city_id: p.cityId, q: 'bole' })).ids).toEqual([place, body]);
      // Without text the order is the organic one (the rank clock).
      expect((await smartSearchPage(w.tx, { city_id: p.cityId })).ids).toEqual([body, place]);
    }));
});

d('filters, sorts and pages', () => {
  it('"verified only" is the cards’ own trust badges (a verified phone is not enough)', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const plain = await w.lister();
      const verified = await w.lister();
      await w.rows(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1::uuid, 'identity', 'approved')`, verified);
      await make(w, plain, { sub: p.bole, title: 'Plain lister flat' });
      const v = await make(w, verified, { sub: p.bole, title: 'Verified owner flat' });
      await asAnon(w);
      expect((await smartSearchPage(w.tx, { city_id: p.cityId, verified_only: true })).ids).toEqual([v]);
    }));

  it('bedrooms 4 means 4+, min_bedrooms is at least, and the amenities narrow', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const b2 = await make(w, owner, { sub: p.bole, title: 'b2', beds: 2 });
      const b4 = await make(w, owner, { sub: p.bole, title: 'b4', beds: 4 });
      const b6 = await make(w, owner, { sub: p.bole, title: 'b6', beds: 6 });
      await w.rows(`UPDATE property_metadata SET has_generator = true WHERE id = $1::uuid`, b6);
      await asAnon(w);
      const ids = async (q: object) => (await smartSearchPage(w.tx, { city_id: p.cityId, ...q })).ids.sort();
      expect(await ids({ bedrooms: 2 })).toEqual([b2]);
      expect(await ids({ bedrooms: 4 })).toEqual([b4, b6].sort());
      expect(await ids({ min_bedrooms: 2 })).toEqual([b2, b4, b6].sort());
      expect(await ids({ has_generator: true })).toEqual([b6]);
      expect(await ids({ sub_city_id: p.kirkos })).toEqual([]);
    }));

  it('pages show every listing once, and price sorts ignore the score', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const made: string[] = [];
      for (let i = 0; i < 30; i++) {
        made.push(await make(w, owner, { sub: i % 2 ? p.bole : p.kirkos, title: `Flat ${i}`, price: 10000 + i * 1000, rankedMinutesAgo: i }));
      }
      await asAnon(w);
      const ids = await allIds(w, { city_id: p.cityId });
      expect(ids).toHaveLength(30);
      expect(new Set(ids).size).toBe(30);
      const first = await smartSearchPage(w.tx, { city_id: p.cityId });
      expect(first.total).toBe(30);
      expect(decodeSmartCursor(first.nextCursor!)).toEqual({ offset: 24, exclude: [], relaxed: false });

      const asc = await smartSearchPage(w.tx, { city_id: p.cityId, q: 'bole', sort: 'price_asc' });
      const prices = await w.rows<{ id: string; price: string }>(`SELECT id::text AS id, price::text FROM mobile_listings WHERE id = ANY($1::uuid[])`, asc.ids);
      const byId = new Map(prices.map((r) => [r.id, Number(r.price)]));
      const seq = asc.ids.map((id) => byId.get(id)!);
      expect(seq).toEqual([...seq].sort((a, b) => a - b));
      // A cursor that is not ours is the end, never an error.
      expect((await smartSearchPage(w.tx, { city_id: p.cityId }, { cursor: 'nonsense' })).ids).toEqual([]);
    }));

  it('the Premium strip matches every filter and is left out of the organic pages', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const premiumBole = await make(w, owner, { sub: p.bole, title: 'Premium in Bole' });
      const premiumKirkos = await make(w, owner, { sub: p.kirkos, title: 'Premium in Kirkos' });
      const organic = await make(w, owner, { sub: p.bole, title: 'Organic in Bole' });
      for (const id of [premiumBole, premiumKirkos]) {
        const ent = await w.one<{ id: string }>(
          `INSERT INTO entitlements (user_id, kind, duration_days, source, status) VALUES ($1::uuid, 'boost_premium', 7, 'grant', 'consumed') RETURNING id`, owner);
        await w.rows(
          `INSERT INTO listing_boosts (listing_id, kind, entitlement_id, duration_days, starts_at, ends_at, status)
           VALUES ($1::uuid, 'premium', $2::uuid, 7, now() - interval '1 hour', now() + interval '6 days', 'active')`, id, ent.id);
      }
      await asAnon(w);
      const page = await smartSearchPage(w.tx, { city_id: p.cityId, sub_city_id: p.bole });
      expect(page.premiumIds).toEqual([premiumBole]);
      expect(page.ids).toEqual([organic]);
      expect(page.total).toBe(2);
      const text = await smartSearchPage(w.tx, { city_id: p.cityId, q: 'kirkos' });
      expect(text.premiumIds).toEqual([premiumKirkos]);
      expect(text.ids).toEqual([]);
    }));
});

d('saved-search alerts', () => {
  it('count only what went live since the last alert, read an app-saved filter set, and never relax', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const old = await make(w, owner, { sub: p.bole, title: 'Old flat', beds: 2, price: 20000 });
      const fresh = await make(w, owner, { sub: p.bole, title: 'Fresh flat', beds: 2, price: 20000 });
      await make(w, owner, { sub: p.bole, title: 'Fresh but dear', beds: 2, price: 90000 });
      await w.rows(`UPDATE listings SET activated_at = now() - interval '3 days' WHERE id = $1::uuid`, old);
      await w.rows(`UPDATE listings SET activated_at = now() WHERE id <> $1::uuid AND sub_city_id = $2::uuid`, old, p.bole);
      void fresh;
      // The app's own stored shape (camelCase, a type name, the sub-city by name): `buildWhere` cannot read any of it.
      const stored = { text: 'flat', types: ['Apartment'], priceMax: 30000, minBeds: 2, subcity: 'Bole', cityId: p.cityId, notify: true };
      const since = new Date(Date.now() - 86_400_000);
      expect(await smartCount(w.tx, savedFiltersToQuery(stored), { activatedAfter: since, strict: true })).toBe(1);
      expect(await smartCount(w.tx, savedFiltersToQuery(stored), { strict: true })).toBe(2);
      // Two words no listing has together: the search relaxes, an alert does not.
      expect(await smartCount(w.tx, { city_id: p.cityId, q: 'fresh kirkos' })).toBeGreaterThan(0);
      expect(await smartCount(w.tx, { city_id: p.cityId, q: 'fresh kirkos' }, { strict: true })).toBe(0);
    }));
});

d('the documents stay current', () => {
  it('a title, a woreda, a move and a sub-city alias each rebuild the document', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      const id = await make(w, owner, { sub: p.bole, title: 'Plain flat' });
      const find = async (q: string) => {
        await asAnon(w);
        const r = (await smartSearchPage(w.tx, { city_id: p.cityId, q })).ids;
        await w.asService();
        return r;
      };
      expect(await find('terrazzo')).toEqual([]);
      await w.rows(`UPDATE listings SET title = 'Terrazzo flat' WHERE id = $1::uuid`, id);
      expect(await find('terrazzo')).toEqual([id]);
      await w.rows(`UPDATE property_metadata SET woreda = 'Woreda 03' WHERE id = $1::uuid`, id);
      expect(await find('woreda 03')).toEqual([id]);
      await w.rows(`UPDATE listings SET sub_city_id = $2::uuid WHERE id = $1::uuid`, id, p.kirkos);
      expect(await find('bole')).toEqual([]);
      expect(await find('kirkos')).toEqual([id]);
      await w.rows(`UPDATE sub_cities SET aliases = ARRAY['Kazanchis', 'Wello Sefer'] WHERE id = $1::uuid`, p.kirkos);
      expect(await find('wello sefer')).toEqual([id]);
      // ... and the new alias is a correction target at once.
      const fixed = await w.rows<{ term: string }>(`SELECT term FROM _search_rewrite('sefre')`);
      expect(fixed[0]!.term).toBe('sefer');
    }));
});

d('suggestions', () => {
  it('offers the sub-city in either language with its count, and the whole search the text reads as', () =>
    inWorld(async (w) => {
      const p = await places(w);
      const owner = await w.lister();
      await make(w, owner, { sub: p.bole, title: 'Two bed apartment', beds: 2 });
      await make(w, owner, { sub: p.bole, title: 'One bed apartment', beds: 1 });
      await asAnon(w);
      for (const text of ['bol', 'ቦሌ']) {
        const r = await suggest(w.tx, text);
        const bole = r.suggestions.find((s) => s.kind === 'place' && s.id === p.bole);
        expect(bole).toMatchObject({ place: 'sub_city', label: 'Bole', label_am: 'ቦሌ', listings: 2, query: { sub_city_id: p.bole } });
      }
      const smart = await suggest(w.tx, '2 bed apartment in bole');
      const first = smart.suggestions[0]!;
      expect(first.kind).toBe('search');
      if (first.kind !== 'search') return;
      expect(first.listings).toBeGreaterThanOrEqual(1);
      expect(first.query).toMatchObject({ bedrooms: 2, property_type: ['apartment'] });
      // Too short to be worth a round trip.
      expect((await suggest(w.tx, 'b')).suggestions).toEqual([]);
    }));
});

d('one normalizer', () => {
  it('SQL `_search_normalize` equals the TypeScript normalizer on the shared fixture', () =>
    inWorld(async (w) => {
      for (const c of fixture.normalize) {
        const r = await w.one<{ n: string }>(`SELECT _search_normalize($1) AS n`, c.input);
        expect({ input: c.input, out: r.n }).toEqual({ input: c.input, out: c.output });
        expect(normalizeSearchText(c.input)).toBe(c.output);
      }
    }));
});
