/**
 * Oct-19 plan P2.2 — one Agreement per offer, keyed by the offer only
 * (docs/oct_19/implementation_plan.md; migration 20261020100000_agreement_one_per_offer).
 *
 *   - a second capturer creating a draft for the same offer gets `agreement_exists`
 *     (with the existing id in DETAIL), after the capturer gate, so a non-capturer
 *     learns nothing about whether a paper exists;
 *   - the same capturer re-syncing the SAME client_draft_id is still an edit, not a clash;
 *   - UNIQUE (offer_id) and the composite FK (offer_id, listing_id) hold for raw writers;
 *   - showing_request_id is no longer written.
 *
 * Needs a database (see db-harness.ts). Every write is rolled back.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7,
  actAs,
  attempt,
  closeRolledBackTx,
  hasDatabase,
  id,
  keep,
  listing,
  one,
  openRolledBackTx,
  profile,
  staff,
  type Tx,
} from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('P2.2 one agreement per offer (needs DATABASE_URL)', () => {
  let tx: Tx;
  const w = {} as {
    city: string; sub: string; owner: string; advisor: string; otherAdvisor: string; subAdmin: string;
    listing: string; otherListing: string; customer: string; requirement: string; offer: string; showing: string;
  };

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    const has = await one<{ ok: boolean }>(tx, `SELECT to_regclass('public.uq_agreements_offer') IS NOT NULL AS ok`);
    if (!has.ok) throw new Error('apply migration 20261020100000_agreement_one_per_offer to the replica first');

    await keep(tx, async () => {
      w.city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      w.sub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [w.city]);
      w.owner = await profile(tx, 'tenant', 'T Owner');
      w.advisor = await staff.advisor(tx, w.sub);
      w.otherAdvisor = await staff.advisor(tx, w.sub, 'active', 'T Other Advisor');
      w.subAdmin = await staff.subcityAdmin(tx, w.sub);
      w.listing = await listing(tx, w.sub, w.owner, { status: 'under_offer' });
      w.otherListing = await listing(tx, w.sub, w.owner, { status: 'under_offer' });
      w.customer = await id(tx, `INSERT INTO customers (full_name) VALUES ('T Customer') RETURNING id`);
      w.requirement = await id(
        tx,
        `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
         VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`,
        [w.customer, w.city, w.sub, w.advisor],
      );
      w.offer = await id(
        tx,
        `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
         VALUES ($1, 1, current_date, 10000, 10000, $2, $3, 'accepted') RETURNING id`,
        [w.listing, w.customer, w.requirement],
      );
      // The advisor ran the showing, which makes them (and only them, besides the closer) a capturer.
      w.showing = await id(
        tx,
        `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, scheduled_at)
         VALUES ($1, $2, $3, 'confirmed', $4, now() + interval '1 day') RETURNING id`,
        [w.listing, w.customer, w.requirement, w.advisor],
      );
      await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [w.showing, w.advisor]);
      await tx.query(`SELECT _transition_showing($1, 'completed', $2)`, [w.showing, w.advisor]);
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const draft = async (who: string, draftId: string, offer = w.offer, extra: Record<string, unknown> = {}) => {
    await actAs(tx, who);
    const { rows } = await tx.query(`SELECT save_agreement_draft($1, $2::jsonb) AS r`, [
      draftId,
      JSON.stringify({ offer_id: offer, owner_name: 'T Owner', ...extra }),
    ]);
    return rows[0].r as { id: string; status: string };
  };

  it('the capturer creates a draft; re-syncing the same client_draft_id edits it', async () => {
    const r = await attempt(tx, async () => {
      const a = await draft(w.advisor, 'd-1');
      const b = await draft(w.advisor, 'd-1', w.offer, { tenant_name: 'T Tenant' });
      expect(b.id).toBe(a.id);
    });
    expect(r).toEqual({ ok: true });
  });

  it('a second draft for the same offer -> agreement_exists, naming the existing agreement', async () => {
    let first = '';
    const r = await attempt(tx, async () => {
      first = (await draft(w.advisor, 'd-1')).id;
      // The same capturer on a NEW client_draft_id (an offline retry that lost its key) clashes too.
      await draft(w.advisor, 'd-2');
    });
    expect(r).toEqual({ ok: false, error: 'agreement_exists' });

    // The id rides in DETAIL; check it through a raw catch so the savepoint still unwinds.
    const detail = await attempt(tx, async () => {
      const a = await draft(w.advisor, 'd-1');
      first = a.id;
      try {
        await draft(w.advisor, 'd-2');
      } catch (e) {
        expect((e as { detail?: string }).detail).toBe(`agreement_id=${a.id}`);
        throw e;
      }
    });
    expect(detail).toEqual({ ok: false, error: 'agreement_exists' });
    expect(first).not.toBe('');
  });

  it('a caller who may not capture the offer gets not_agreement_capturer, never agreement_exists', async () => {
    const stranger = await profile(tx, 'local_broker', 'T Stranger Broker');
    const r = await attempt(tx, async () => {
      await draft(w.advisor, 'd-1');
      await draft(stranger, 'd-x');
    });
    expect(r).toEqual({ ok: false, error: 'not_agreement_capturer' });
  });

  it('UNIQUE (offer_id) holds for a writer that bypasses the RPC', async () => {
    const r = await attempt(tx, async () => {
      await draft(w.advisor, 'd-1');
      await tx.query(
        `INSERT INTO agreements (listing_id, offer_id, status, filled_by_id, updated_at)
         VALUES ($1, $2, 'draft', $3, now())`,
        [w.listing, w.offer, w.advisor],
      );
    });
    expect(r).toEqual({ ok: false, error: expect.stringContaining('uq_agreements_offer') });
  });

  it('(offer_id, listing_id) must match the offer: an agreement cannot sit on another listing', async () => {
    const r = await attempt(tx, async () => {
      await tx.query(
        `INSERT INTO agreements (listing_id, offer_id, status, filled_by_id, updated_at)
         VALUES ($1, $2, 'draft', $3, now())`,
        [w.otherListing, w.offer, w.advisor],
      );
    });
    expect(r).toEqual({ ok: false, error: expect.stringContaining('fk_agreement_offer_listing') });
  });

  it('showing_request_id is not written by save_agreement_draft any more', async () => {
    let stored: unknown = 'unset';
    const r = await attempt(tx, async () => {
      const a = await draft(w.advisor, 'd-1', w.offer, { showing_request_id: w.showing });
      stored = (await one<{ s: string | null }>(tx, `SELECT showing_request_id AS s FROM agreements WHERE id = $1`, [a.id])).s;
    });
    expect(r).toEqual({ ok: true });
    expect(stored).toBeNull();
  });

  it('two offers on the same listing each get their own agreement', async () => {
    const r = await attempt(tx, async () => {
      const second = await id(
        tx,
        `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
         VALUES ($1, 1, current_date, 11000, 11000, $2, $3, 'accepted') RETURNING id`,
        [w.listing, w.customer, w.requirement],
      );
      const a = await draft(w.advisor, 'd-1');
      const b = await draft(w.advisor, 'd-2', second);
      expect(a.id).not.toBe(b.id);
    });
    expect(r).toEqual({ ok: true });
  });
});
