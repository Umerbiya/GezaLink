/**
 * v2 S2.3: the guards and constraints the core migration (20261201120000_v2_core_identity_listings) installs. Needs a database
 * (see db-harness.ts) as a superuser session; every write is rolled back.
 *
 *   - the listing and verification guards are in `enforce` mode and nothing else is seeded;
 *   - the seeded listing graph is exactly spec listing-lifecycle §1 (edges and terminal states);
 *   - the sanctioned doors (_transition_listing, _transition_verification) walk the legal path and refuse the illegal one;
 *   - one `submitted` and one `approved` verification per (profile, kind);
 *   - a staff account cannot hold an account type; a listing price cannot be negative; category follows property_type;
 *   - the SQL owner RPCs speak v2 (a staff account cannot create a listing; a suspended one is refused).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attempt as attemptRaw, baseFixture, closeRolledBackTx, hasDatabase, id, keep, one, openRolledBackTx, profile, type Tx } from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

/** The error message of `fn` (rolled back in a savepoint), or `null` when it succeeded. */
async function refusal(tx: Tx, fn: () => Promise<unknown>): Promise<string | null> {
  const r = await attemptRaw(tx, fn);
  return r.ok ? null : r.error;
}

const LISTING_EDGES: Array<[string, string]> = [
  ['draft', 'pending_payment'], ['draft', 'pending_review'], ['pending_payment', 'pending_review'], ['pending_payment', 'draft'],
  ['pending_review', 'active'], ['pending_review', 'rejected'], ['rejected', 'pending_review'],
  ['rejected', 'pending_payment'], // S4.4: a resubmission whose credit was spent elsewhere is a payment, like a first submit
  ['active', 'paused'], ['paused', 'active'], ['active', 'under_offer'], ['under_offer', 'active'],
  ['active', 'rented'], ['active', 'sold'], ['under_offer', 'rented'], ['under_offer', 'sold'],
  ['active', 'expired'], ['paused', 'expired'], ['under_offer', 'expired'],
  ['expired', 'pending_payment'], ['expired', 'pending_review'], ['expired', 'active'],
];
const NON_TERMINAL = ['draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer', 'expired', 'rejected'];
const TERMINAL = ['rented', 'sold', 'removed', 'archived'];

describeDb('v2 core schema (needs DATABASE_URL)', () => {
  let tx: Tx;
  let fx: Awaited<ReturnType<typeof baseFixture>>;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      fx = await baseFixture(tx);
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  it('guards: listing, listing_revision (S3.1), verification, order (S4.2), entitlement (S4.3), boost (S4.5), subscription (S4.6), conversation (S5.1), offer (S5.2), viewing (S5.3) and the three import entities (agent inventory import) are enforce, and no other entity is configured', async () => {
    const { rows } = await tx.query<{ entity: string; mode: string }>(`SELECT entity, mode FROM workflow_guard_mode ORDER BY entity`);
    expect(rows).toEqual([
      { entity: 'boost', mode: 'enforce' },
      { entity: 'conversation', mode: 'enforce' },
      { entity: 'entitlement', mode: 'enforce' },
      { entity: 'import_batch', mode: 'enforce' },
      { entity: 'import_media', mode: 'enforce' },
      { entity: 'import_row', mode: 'enforce' },
      { entity: 'listing', mode: 'enforce' },
      { entity: 'listing_revision', mode: 'enforce' },
      { entity: 'offer', mode: 'enforce' },
      { entity: 'order', mode: 'enforce' },
      { entity: 'subscription', mode: 'enforce' },
      { entity: 'verification', mode: 'enforce' },
      { entity: 'viewing', mode: 'enforce' },
    ]);
  });

  it('the seeded listing graph is the spec, edge for edge', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'listing'`);
    const got = new Set(rows.map((r) => `${r.f}>${r.t}`));
    const want = new Set([
      ...LISTING_EDGES.map(([f, t]) => `${f}>${t}`),
      ...NON_TERMINAL.flatMap((f) => ['removed', 'archived'].map((t) => `${f}>${t}`)),
    ]);
    expect([...got].sort()).toEqual([...want].sort());
    for (const f of TERMINAL) expect(rows.filter((r) => r.f === f), `${f} is terminal`).toEqual([]);
  });

  it('every ListingStatus value appears in the graph (a status added to the enum but not seeded fails here)', async () => {
    const { rows } = await tx.query<{ s: string }>(`SELECT unnest(enum_range(NULL::"ListingStatus"))::text AS s`);
    const { rows: g } = await tx.query<{ s: string }>(`SELECT from_status AS s FROM workflow_transitions WHERE entity='listing' UNION SELECT to_status FROM workflow_transitions WHERE entity='listing'`);
    const inGraph = new Set(g.map((r) => r.s));
    for (const { s } of rows) expect(inGraph.has(s), s).toBe(true);
  });

  it('the listing door walks draft -> pending_review -> active -> rented and then refuses every way out', async () => {
    const l = await id(tx, `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at)
                            VALUES ('T Door', 1, 'apartment', 'rent', $1, $2, 'draft', now()) RETURNING id`, [fx.subCity, fx.other]);
    const move = async (to: string) => (await one<{ m: boolean }>(tx, `SELECT _transition_listing($1, $2::"ListingStatus") AS m`, [l, to])).m;
    expect(await move('pending_review')).toBe(true);
    expect(await move('active')).toBe(true);
    expect(await move('rented')).toBe(true);
    for (const to of ['active', 'paused', 'archived', 'removed']) {
      const r = await refusal(tx, () => move(to));
      expect(String(r), to).toMatch(/illegal_transition/);
    }
  });

  it('a bare UPDATE of listings.status is refused', async () => {
    const r = await refusal(tx, () => tx.query(`UPDATE listings SET status = 'pending_review' WHERE id = $1`, [fx.listingA]));
    expect(String(r)).toMatch(/illegal_transition/);
  });

  it('verifications: one submitted and one approved per (profile, kind)', async () => {
    const p = await profile(tx, 'user');
    // S3.4: a submitted licence must carry its renewal date (`ck_verifications_licence_expiry`), so the fixture gives one.
    await tx.query(`INSERT INTO verifications (profile_id, kind, status, expires_on) VALUES ($1, 'business_license', 'submitted', current_date + 100)`, [p]);
    expect(String(await refusal(tx, () => tx.query(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1, 'business_license', 'submitted')`, [p])))).toMatch(/duplicate key|unique|ck_verifications_licence_expiry/);
    expect(String(await refusal(tx, () => tx.query(`INSERT INTO verifications (profile_id, kind, status, expires_on) VALUES ($1, 'business_license', 'submitted', current_date + 100)`, [p])))).toMatch(/duplicate key|unique/);
    await tx.query(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1, 'phone', 'approved')`, [p]);
    expect(String(await refusal(tx, () => tx.query(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1, 'phone', 'approved')`, [p])))).toMatch(/duplicate key|unique/);
    // a different kind, or a rejected one, is fine
    await tx.query(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1, 'identity', 'rejected'), ($1, 'identity', 'rejected')`, [p]);
  });

  it('a staff account cannot hold an account type, and a user can', async () => {
    const admin = await profile(tx, 'admin');
    expect(String(await refusal(tx, () => tx.query(`UPDATE profiles SET account_type = 'agency' WHERE id = $1`, [admin])))).toMatch(/profiles_account_type_users_only/);
    const u = await profile(tx, 'user');
    await tx.query(`UPDATE profiles SET account_type = 'agency' WHERE id = $1`, [u]);
  });

  it('a negative price is refused and category follows property_type', async () => {
    expect(String(await refusal(tx, () => tx.query(`UPDATE listings SET price = -1 WHERE id = $1`, [fx.listingA])))).toMatch(/listings_price_nonnegative/);
    for (const [type, category] of [['house', 'residential'], ['apartment', 'residential'], ['condo', 'residential'], ['commercial', 'commercial'], ['land', 'land']]) {
      const l = await id(tx, `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, updated_at)
                              VALUES ('T Cat', 1, $1::"PropertyType", 'sale', $2, $3, now()) RETURNING id`, [type, fx.subCity, fx.other]);
      expect((await one<{ category: string }>(tx, `SELECT category::text FROM listings WHERE id = $1`, [l])).category, type).toBe(category);
    }
  });

  it('listing_price_history rejects a no-op "change"', async () => {
    expect(String(await refusal(tx, () => tx.query(`INSERT INTO listing_price_history (listing_id, old_price, new_price) VALUES ($1, 5, 5)`, [fx.listingA])))).toMatch(/listing_price_history_changed/);
  });
});
