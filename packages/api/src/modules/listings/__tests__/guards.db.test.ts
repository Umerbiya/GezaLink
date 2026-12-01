/**
 * S3.1: the guard-trigger proof for the two status columns this phase owns (`assertTransitionGuarded`, S0.4): a bare UPDATE is
 * refused, the sanctioned writer works on exactly the seeded edges, and a row cannot leave a terminal state.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  assertTransitionGuarded,
  baseFixture,
  closeRolledBackTx,
  hasDatabase,
  id,
  keep,
  openRolledBackTx,
  type Tx,
} from '../../../__tests__/db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('S3.1 status guards (needs DATABASE_URL)', () => {
  let tx: Tx;
  let fx: Awaited<ReturnType<typeof baseFixture>>;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      fx = await baseFixture(tx);
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  const listingIn = (from: string) =>
    id(
      tx,
      `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at)
       VALUES ('T Listing', 1, 'apartment', 'rent', $1, $2, $3::"ListingStatus", now()) RETURNING id`,
      [fx.subCity, fx.other, from],
    );
  const revisionIn = async (from: string) => {
    const listing = await listingIn('active');
    return id(
      tx,
      `INSERT INTO listing_revisions (listing_id, requested_by, changes, reasons, status)
       VALUES ($1, $2, '{}', ARRAY['purpose'], $3::"ListingRevisionStatus") RETURNING id`,
      [listing, fx.other, from],
    );
  };

  it.each([
    ['draft', 'pending_review', true],
    ['pending_review', 'active', true],
    ['active', 'under_offer', true],
    ['expired', 'active', true],
    ['draft', 'active', false],
    ['active', 'draft', false],
    ['rented', 'active', false],
    ['archived', 'draft', false],
    ['removed', 'active', false],
  ])('listing: %s -> %s (%s)', async (from, to) => {
    await assertTransitionGuarded(tx, 'listings', from, to, listingIn);
  });

  it.each([
    ['pending', 'applied'],
    ['pending', 'rejected'],
    ['pending', 'withdrawn'],
    ['applied', 'pending'],
    ['rejected', 'applied'],
    ['withdrawn', 'pending'],
  ])('listing_revision: %s -> %s', async (from, to) => {
    await assertTransitionGuarded(tx, 'listing_revisions', from, to, revisionIn);
  });

  it('the revision graph is exactly pending -> applied | rejected | withdrawn, in enforce mode', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'listing_revision' ORDER BY 1, 2`);
    expect(rows).toEqual([{ f: 'pending', t: 'applied' }, { f: 'pending', t: 'rejected' }, { f: 'pending', t: 'withdrawn' }]);
    const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'listing_revision'`);
    expect(mode).toEqual([{ mode: 'enforce' }]);
  });
});
