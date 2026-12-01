/**
 * Oct-19 plan P5.6 (audit A3): the SQL functions `listing_is_discoverable` and
 * `listing_accepts_offers` (`(status, deleted_at)` since S2.3, v2 semantics from migration 20261201140000, S2.4) agree with
 * `listing-visibility.ts` for every `ListingStatus` value, and the `mobile_listings` view is exactly the discoverable set. A status
 * added to the enum but not to both sides fails here. S2.4 adds the view's own columns: the trust and listing badges, the agency
 * columns, and the absence of the tier and boost columns. Needs a database; every write is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeRolledBackTx, hasDatabase, listing, one, openRolledBackTx, profile, id, type Tx } from './db-harness';
import { isListingDiscoverable, listingAcceptsOffers } from '../listing-visibility';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('P5.6 listing visibility, SQL against TypeScript (needs DATABASE_URL)', () => {
  let tx: Tx;
  let statuses: string[];

  beforeAll(async () => {
    tx = await openRolledBackTx();
    const { rows } = await tx.query<{ s: string }>(`SELECT unnest(enum_range(NULL::"ListingStatus"))::text AS s`);
    statuses = rows.map((r) => r.s);
  });
  afterAll(() => closeRolledBackTx(tx));

  it('the functions match the TypeScript predicates for every status, flag and deletion state', async () => {
    expect(statuses.length).toBe(12);
    for (const status of statuses) {
      for (const deleted of [false, true]) {
        const row = await one<{ d: boolean; o: boolean }>(
          tx,
          `SELECT listing_is_discoverable($1::"ListingStatus", $2::timestamptz) AS d,
                  listing_accepts_offers($1::"ListingStatus", $2::timestamptz) AS o`,
          [status, deleted ? '2026-01-01T00:00:00Z' : null],
        );
        const facts = { status, deleted_at: deleted ? new Date('2026-01-01') : null };
        expect(row.d, `discoverable ${JSON.stringify(facts)}`).toBe(isListingDiscoverable(facts));
        expect(row.o, `accepts_offers ${JSON.stringify(facts)}`).toBe(listingAcceptsOffers(facts));
      }
    }
  });

  it('mobile_listings contains a listing exactly when it is discoverable', async () => {
    const city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
    const sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [city]);
    const owner = await profile(tx, 'user');
    for (const status of statuses) {
      const l = await listing(tx, sub, owner, { status });
      const { rows } = await tx.query(`SELECT 1 FROM mobile_listings WHERE id = $1`, [l]);
      expect(rows.length === 1, `mobile_listings for status ${status}`).toBe(
        isListingDiscoverable({ status, deleted_at: null }),
      );
    }
  });

  describe('mobile_listings columns (S2.4)', () => {
    let sub: string;

    beforeAll(async () => {
      const city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [city]);
    });

    const row = (listingId: string) =>
      one<{ trust_badges: string[]; listing_badges: string[]; agency_slug: string | null; agency_name: string | null; ranked_at: Date | null }>(
        tx,
        `SELECT trust_badges, listing_badges, agency_slug, agency_name, ranked_at FROM mobile_listings WHERE id = $1`,
        [listingId],
      );
    const verify = (owner: string, kind: string, status = 'approved', expires: string | null = null) =>
      tx.query(
        `INSERT INTO verifications (profile_id, kind, status, expires_on) VALUES ($1, $2::"VerificationKind", $3::"VerificationStatus", $4)`,
        [owner, kind, status, expires],
      );

    it('has the v2 columns, keeps the compatibility columns, and has no tier or boost column', async () => {
      const { rows } = await tx.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mobile_listings'`,
      );
      const cols = rows.map((r) => r.column_name);
      expect(cols).toEqual(expect.arrayContaining(['ranked_at', 'trust_badges', 'listing_badges', 'agency_slug', 'agency_name', 'deal_price', 'deal_expires_at', 'ownership_verification_status']));
      for (const gone of ['is_boosted', 'is_demoted', 'listing_tier']) expect(cols, gone).not.toContain(gone);
      expect(cols.some((c) => /is_verified/.test(c)), 'no is_verified column anywhere (spec §5)').toBe(false);
    });

    it('an under_offer listing is visible and carries the under_offer badge; an active one carries none', async () => {
      const owner = await profile(tx, 'user');
      const under = await listing(tx, sub, owner, { status: 'under_offer' });
      const active = await listing(tx, sub, owner, { status: 'active' });
      expect((await row(under)).listing_badges).toEqual(['under_offer']);
      expect((await row(active)).listing_badges).toEqual([]);
    });

    it('trust badges come from approved, unexpired verifications only', async () => {
      const none = await profile(tx, 'user');
      const owner = await profile(tx, 'user');
      const revoked = await profile(tx, 'user');
      const lapsed = await profile(tx, 'user');
      const submitted = await profile(tx, 'user');
      await verify(owner, 'identity');
      await verify(revoked, 'identity', 'revoked');
      await verify(lapsed, 'identity', 'approved', '2020-01-01');
      await verify(submitted, 'identity', 'submitted');
      const lNone = await listing(tx, sub, none);
      const lOwner = await listing(tx, sub, owner);
      expect((await row(lNone)).trust_badges).toEqual([]);
      expect((await row(lOwner)).trust_badges).toEqual(['verified_owner']);
      expect((await row(await listing(tx, sub, revoked))).trust_badges, 'a revoked verification shows no badge').toEqual([]);
      expect((await row(await listing(tx, sub, lapsed))).trust_badges, 'an expired verification shows no badge').toEqual([]);
      expect((await row(await listing(tx, sub, submitted))).trust_badges, 'a pending one shows no badge').toEqual([]);
    });

    it('an agency lister carries agency_slug and agency_name, and verified_agency from an approved business licence', async () => {
      const owner = await profile(tx, 'user');
      await tx.query(`UPDATE profiles SET account_type = 'agency' WHERE id = $1`, [owner]);
      await tx.query(`INSERT INTO agency_profiles (profile_id, business_name, slug) VALUES ($1, 'T Agency', $2)`, [owner, `ta-${owner.slice(0, 8)}`]);
      await verify(owner, 'business_license');
      const l = await listing(tx, sub, owner);
      const r = await row(l);
      expect(r.agency_name).toBe('T Agency');
      expect(r.agency_slug).toMatch(/^ta-[0-9a-f]{8}$/);
      expect(r.trust_badges).toEqual(['verified_agency']);
      const individual = await row(await listing(tx, sub, await profile(tx, 'user')));
      expect(individual.agency_slug).toBeNull();
      expect(individual.agency_name).toBeNull();
    });

    it('price_reduced: a 5%+ cut in the last 14 days while the price is still below the old one', async () => {
      const owner = await profile(tx, 'user');
      const cut = async (oldPrice: number, newPrice: number, daysAgo: number, listingPrice = newPrice) => {
        const l = await listing(tx, sub, owner, { price: listingPrice });
        await tx.query(
          `INSERT INTO listing_price_history (listing_id, old_price, new_price, changed_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))`,
          [l, oldPrice, newPrice, daysAgo],
        );
        return (await row(l)).listing_badges;
      };
      expect(await cut(10000, 9500, 3), 'exactly 5%').toEqual(['price_reduced']);
      expect(await cut(10000, 9000, 13)).toEqual(['price_reduced']);
      expect(await cut(10000, 9600, 3), '4% is not enough').toEqual([]);
      expect(await cut(10000, 9000, 15), 'older than 14 days').toEqual([]);
      expect(await cut(10000, 9000, 3, 10000), 'raised back to the old price').toEqual([]);
      expect(await cut(9000, 10000, 3), 'an increase is not a reduction').toEqual([]);
    });

    it('under_offer and price_reduced together keep a stable order', async () => {
      const owner = await profile(tx, 'user');
      const l = await listing(tx, sub, owner, { status: 'under_offer', price: 8000 });
      await tx.query(`INSERT INTO listing_price_history (listing_id, old_price, new_price) VALUES ($1, 10000, 8000)`, [l]);
      expect((await row(l)).listing_badges).toEqual(['under_offer', 'price_reduced']);
    });

    it('ranked_at is exposed for the feed order', async () => {
      const owner = await profile(tx, 'user');
      const l = await listing(tx, sub, owner);
      await tx.query(`UPDATE listings SET ranked_at = '2026-01-02T00:00:00Z' WHERE id = $1`, [l]);
      expect((await row(l)).ranked_at?.toISOString()).toBe('2026-01-02T00:00:00.000Z');
    });
  });
});
