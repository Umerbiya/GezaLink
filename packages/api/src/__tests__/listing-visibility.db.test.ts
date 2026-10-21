/**
 * Oct-19 plan P5.6 (audit A3): the SQL functions `listing_is_discoverable` and
 * `listing_accepts_offers` (migration 20261025100000) agree with `listing-visibility.ts` for every
 * `ListingStatus` value, and the `mobile_listings` view is exactly the discoverable set. A status
 * added to the enum but not to both sides fails here. Needs a database; every write is rolled back.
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
    expect(statuses.length).toBeGreaterThan(10);
    for (const status of statuses) {
      for (const is_public of [true, false]) {
        for (const deleted of [false, true]) {
          const row = await one<{ d: boolean; o: boolean }>(
            tx,
            `SELECT listing_is_discoverable($1, $2::"ListingStatus", $3::timestamptz) AS d,
                    listing_accepts_offers($1, $2::"ListingStatus", $3::timestamptz) AS o`,
            [is_public, status, deleted ? '2026-01-01T00:00:00Z' : null],
          );
          const facts = { status, is_public, deleted_at: deleted ? new Date('2026-01-01') : null };
          expect(row.d, `discoverable ${JSON.stringify(facts)}`).toBe(isListingDiscoverable(facts));
          expect(row.o, `accepts_offers ${JSON.stringify(facts)}`).toBe(listingAcceptsOffers(facts));
        }
      }
    }
  });

  it('mobile_listings contains a listing exactly when it is discoverable', async () => {
    const city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
    const sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [city]);
    const owner = await profile(tx, 'tenant');
    for (const status of statuses) {
      const l = await listing(tx, sub, owner, { status });
      await tx.query(`UPDATE listings SET is_public = true WHERE id = $1`, [l]);
      const { rows } = await tx.query(`SELECT 1 FROM mobile_listings WHERE id = $1`, [l]);
      expect(rows.length === 1, `mobile_listings for status ${status}`).toBe(
        isListingDiscoverable({ status, is_public: true, deleted_at: null }),
      );
    }
  });
});
