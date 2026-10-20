/**
 * Workflow rewrite, Phase 1.7 — the SQL core functions
 * (docs/new/implementation_plan/stage-1.md §Phase 1.7, `sql-core.db.test.ts`).
 *
 *   _normalize_phone              the shared fixture, byte for byte
 *   _find_or_create_customer      20 parallel calls -> one row; phone vs WhatsApp;
 *                                 ambiguity -> audit row, no merge
 *   _link_customer_profile        unverified profile phone -> NO link (D7)
 *   _find_or_create_requirement   D5 attach versus create
 *   _assign_requirement_advisor   assignment_conflict on a stale expected-current
 *   _transition_*                 every edge through the REAL functions; preconditions
 *   resolve_requirement_advisor   the four tiers and the load tie-break
 *   _require_staff, _actor_customer, _transition_customer
 *   _requirement_terminal_cascade Phase 2.9's table, as implemented in 1.7
 *
 * Needs a database (see db-harness.ts). Every write is rolled back, except the
 * concurrency test, which must commit (20 sessions cannot share one transaction)
 * and deletes exactly what it created.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHASE_1_7,
  actAs,
  attempt,
  baseFixture,
  closeRolledBackTx,
  connectServiceRole,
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

const fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../core-sdk/src/__fixtures__/msisdn.json', import.meta.url)), 'utf8'),
) as { cases: Array<{ input: string | null; expected: string | null }> };

/** A fresh, valid Ethiopian mobile number in the stored form. */
const randomPhone = () => `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

describeDb('Phase 1.7 SQL core (needs DATABASE_URL)', () => {
  let tx: Tx;
  let fx: Awaited<ReturnType<typeof baseFixture>>;
  let otherSubCity: string;
  let otherCity: string;
  let otherCitySub: string;

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_1_7 });
    await keep(tx, async () => {
      fx = await baseFixture(tx);
      otherSubCity = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub 2') RETURNING id`, [fx.city]);
      otherCity = await id(tx, `INSERT INTO cities (name) VALUES ('T City 2 ' || gen_random_uuid()) RETURNING id`);
      otherCitySub = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub 3') RETURNING id`, [otherCity]);
      // The fixture's advisor gets its per-role row, so it is an ACTIVE advisor.
      await tx.query(`INSERT INTO advisor_profiles (id, assigned_sub_city_id) VALUES ($1, $2)`, [fx.advisor, fx.subCity]);
    });
  });

  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const findOrCreate = (args: {
    profile?: string | null;
    phone?: string | null;
    whatsapp?: string | null;
    telegram?: string | null;
    email?: string | null;
    name?: string | null;
    actor?: string | null;
  }) =>
    id(
      tx,
      `SELECT _find_or_create_customer($1, $2, $3, $4, $5, $6, $7) AS id`,
      [args.profile ?? null, args.phone ?? null, args.whatsapp ?? null, args.telegram ?? null, args.email ?? null,
       args.name ?? null, args.actor ?? null],
    );

  const baUser = (profileId: string, o: { phone?: string; phoneVerified?: boolean; email?: string; emailVerified?: boolean }) =>
    tx.query(
      `INSERT INTO ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "updatedAt")
       VALUES ($1, 'T', $2, $3, $4, $5, now())`,
      [profileId, o.email ?? `${profileId}@phone.gezalink.invalid`, o.emailVerified ?? false, o.phone ?? null,
       o.phoneVerified ?? null],
    );

  const newRequirement = (o: { customer?: string; advisor?: string | null; status?: string; purpose?: string | null } = {}) =>
    id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
       VALUES ($1, $2, $3, $4::"RequirementStatus", $5::"ListingPurpose", $6) RETURNING id`,
      [o.customer ?? fx.customer, fx.city, fx.subCity, o.status ?? 'new', o.purpose === undefined ? 'rent' : o.purpose,
       o.advisor === undefined ? null : o.advisor],
    );

  // =========================================================================
  describe('_normalize_phone', () => {
    it('matches core-sdk normalizeEthiopianPhone on every case of the shared fixture', async () => {
      const mismatches: string[] = [];
      for (const { input, expected } of fixture.cases) {
        const { v } = await one<{ v: string | null }>(tx, `SELECT _normalize_phone($1) AS v`, [input]);
        if (v !== expected) mismatches.push(`${JSON.stringify(input)}: want ${expected}, got ${v}`);
      }
      expect(mismatches).toEqual([]);
      expect(fixture.cases.length).toBeGreaterThan(30);
    });
  });

  // =========================================================================
  describe('_find_or_create_customer', () => {
    it('creates a customer with normalized contacts, then finds it by any of them', async () => {
      const phone = randomPhone();
      const r = await attempt(tx, async () => {
        const a = await findOrCreate({ phone: `0${phone.slice(4)}`, email: ' Someone@Example.COM ', telegram: '@Some_Handle', name: 'Abebe' });
        const contacts = await tx.query(
          `SELECT kind::text, value, is_primary, is_whatsapp FROM customer_contacts WHERE customer_id = $1 ORDER BY kind`,
          [a],
        );
        expect(contacts.rows).toEqual([
          { kind: 'email', value: 'someone@example.com', is_primary: true, is_whatsapp: false },
          { kind: 'phone', value: phone, is_primary: true, is_whatsapp: false },
          { kind: 'telegram', value: 'some_handle', is_primary: true, is_whatsapp: false },
        ]);
        expect(await findOrCreate({ phone })).toBe(a);
        expect(await findOrCreate({ email: 'someone@example.com' })).toBe(a);
        expect(await findOrCreate({ telegram: 'some_handle' })).toBe(a);
        const { full_name } = await one<{ full_name: string }>(tx, `SELECT full_name FROM customers WHERE id = $1`, [a]);
        expect(full_name).toBe('Abebe');
      });
      expect(r).toEqual({ ok: true });
    });

    it('phone vs WhatsApp of the same number -> one customer, one contact flagged WhatsApp', async () => {
      const phone = randomPhone();
      const r = await attempt(tx, async () => {
        const a = await findOrCreate({ phone });
        const b = await findOrCreate({ whatsapp: `${phone.slice(0, 4)} ${phone.slice(4)}` });
        expect(b).toBe(a);
        const { rows } = await tx.query(`SELECT value, is_whatsapp FROM customer_contacts WHERE customer_id = $1`, [a]);
        expect(rows).toEqual([{ value: phone, is_whatsapp: true }]);
      });
      expect(r).toEqual({ ok: true });
    });

    it('a different WhatsApp number becomes a second phone contact of the same customer', async () => {
      const phone = randomPhone();
      const wa = randomPhone();
      const r = await attempt(tx, async () => {
        const a = await findOrCreate({ phone, whatsapp: wa });
        const { rows } = await tx.query(
          `SELECT value, is_whatsapp, is_primary FROM customer_contacts WHERE customer_id = $1 ORDER BY is_whatsapp`,
          [a],
        );
        expect(rows).toEqual([
          { value: phone, is_whatsapp: false, is_primary: true },
          { value: wa, is_whatsapp: true, is_primary: false },
        ]);
        expect(await findOrCreate({ whatsapp: wa })).toBe(a);
      });
      expect(r).toEqual({ ok: true });
    });

    it('ambiguity -> the strongest match wins, an audit row is written, nothing is merged or moved', async () => {
      const phone = randomPhone();
      const r = await attempt(tx, async () => {
        const a = await findOrCreate({ phone });
        const b = await findOrCreate({ email: 'b@example.com' });
        const actor = fx.advisor;
        const before = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM customers`);

        const got = await findOrCreate({ phone, email: 'b@example.com', telegram: 'new_handle', actor });
        expect(got).toBe(a); // phone > email

        const after = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM customers`);
        expect(after.n).toBe(before.n);
        // B keeps its email; A did not get it; A did get the unclaimed telegram key.
        const { rows } = await tx.query<{ customer_id: string; kind: string }>(
          `SELECT customer_id, kind::text FROM customer_contacts WHERE customer_id IN ($1, $2) ORDER BY customer_id = $1, kind`,
          [a, b],
        );
        expect(rows.filter((x) => x.customer_id === b).map((x) => x.kind)).toEqual(['email']);
        expect(rows.filter((x) => x.customer_id === a).map((x) => x.kind).sort()).toEqual(['phone', 'telegram']);

        const audit = await one<{ actor_id: string; new_value: { candidates: Array<{ customer_id: string; basis: string }> } }>(
          tx,
          `SELECT actor_id, new_value FROM audit_logs WHERE action = 'customer_merge_review' AND entity_id = $1`,
          [a],
        );
        expect(audit.actor_id).toBe(actor);
        expect(audit.new_value.candidates).toEqual([{ customer_id: b, basis: 'email' }]);
      });
      expect(r).toEqual({ ok: true });
    });

    it('a merged customer resolves to its survivor', async () => {
      const phone = randomPhone();
      const r = await attempt(tx, async () => {
        const src = await findOrCreate({ phone });
        const dst = await findOrCreate({ email: 'survivor@example.com' });
        await tx.query(`SELECT set_config('gezalink.transition', 'customer', true)`);
        await tx.query(`UPDATE customers SET status = 'inactive', merged_into_id = $2 WHERE id = $1`, [src, dst]);
        await tx.query(`SELECT set_config('gezalink.transition', '', true)`);
        expect(await findOrCreate({ phone })).toBe(dst);
      });
      expect(r).toEqual({ ok: true });
    });

    it('rejects bad input loudly instead of failing soft', async () => {
      expect(await attempt(tx, () => findOrCreate({}))).toEqual({ ok: false, error: 'customer_key_required' });
      expect(await attempt(tx, () => findOrCreate({ phone: '+1 202 555 0143' }))).toEqual({ ok: false, error: 'invalid_phone' });
      expect(await attempt(tx, () => findOrCreate({ whatsapp: 'abc' }))).toEqual({ ok: false, error: 'invalid_phone' });
      expect(await attempt(tx, () => findOrCreate({ email: 'not-an-email' }))).toEqual({ ok: false, error: 'invalid_email' });
      expect(await attempt(tx, () => findOrCreate({ telegram: 'has space' }))).toEqual({ ok: false, error: 'invalid_telegram' });
      expect(
        await attempt(tx, () => findOrCreate({ profile: '00000000-0000-0000-0000-000000000001' })),
      ).toEqual({ ok: false, error: 'profile_not_found' });
    });

    it('a profile whose TYPED phone belongs to an unlinked customer gets its own customer, and a review row', async () => {
      const phone = randomPhone();
      const r = await attempt(tx, async () => {
        const guest = await findOrCreate({ phone });
        const p = await profile(tx, 'tenant');
        await baUser(p, { phone, phoneVerified: false });

        const mine = await findOrCreate({ profile: p, phone, name: 'Signed In' });
        expect(mine).not.toBe(guest);
        const g = await one<{ profile_id: string | null }>(tx, `SELECT profile_id FROM customers WHERE id = $1`, [guest]);
        expect(g.profile_id).toBeNull();
        const m = await one<{ profile_id: string; n: number }>(
          tx,
          `SELECT c.profile_id, (SELECT count(*)::int FROM customer_contacts cc WHERE cc.customer_id = c.id) AS n
             FROM customers c WHERE c.id = $1`,
          [mine],
        );
        expect(m).toEqual({ profile_id: p, n: 0 }); // the conflicting phone is not attached
        const audit = await one<{ n: number }>(
          tx,
          `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'customer_merge_review' AND entity_id = $1`,
          [mine],
        );
        expect(audit.n).toBe(1);
        expect(await findOrCreate({ profile: p })).toBe(mine);
      });
      expect(r).toEqual({ ok: true });
    });

    it('20 parallel calls for one phone create exactly one customer (advisory lock)', async () => {
      const phone = randomPhone();
      const sessions = await Promise.all(Array.from({ length: 20 }, () => connectServiceRole()));
      try {
        const ids = await Promise.all(
          sessions.map(async (s, i) => {
            await s.query('BEGIN');
            const { rows } = await s.query<{ id: string }>(
              `SELECT _find_or_create_customer(NULL, $1, NULL, NULL, NULL, $2, NULL) AS id`,
              // Mixed input shapes of the same number: all must normalize to one key.
              [i % 2 ? phone : `0${phone.slice(4)}`, `Racer ${i}`],
            );
            await s.query('COMMIT');
            return rows[0].id;
          }),
        );
        expect(new Set(ids).size).toBe(1);
        const { rows } = await sessions[0].query<{ n: number }>(
          `SELECT count(*)::int AS n FROM customer_contacts WHERE kind = 'phone' AND value = $1`,
          [phone],
        );
        expect(rows[0].n).toBe(1);
      } finally {
        await sessions[0].query(
          `DELETE FROM customers WHERE id IN (SELECT customer_id FROM customer_contacts WHERE kind = 'phone' AND value = $1)`,
          [phone],
        );
        await Promise.all(sessions.map((s) => s.end()));
      }
    });
  });

  // =========================================================================
  describe('_link_customer_profile (D7)', () => {
    it('an UNVERIFIED profile phone links nothing; once verified it links, marks the contact and adopts guest inquiries', async () => {
      const phone = randomPhone();
      const r = await attempt(tx, async () => {
        const guest = await findOrCreate({ phone });
        const inquiry = await id(
          tx,
          `INSERT INTO inquiries (channel, listing_id, customer_id) VALUES ('contact_property', $1, $2) RETURNING id`,
          [fx.listingA, guest],
        );
        const p = await profile(tx, 'tenant');
        await baUser(p, { phone, phoneVerified: false });

        const { v: none } = await one<{ v: string | null }>(tx, `SELECT _link_customer_profile($1) AS v`, [p]);
        expect(none).toBeNull();
        expect((await one<{ p: string | null }>(tx, `SELECT profile_id AS p FROM customers WHERE id = $1`, [guest])).p).toBeNull();

        await tx.query(`UPDATE ba_user SET "phoneNumberVerified" = true WHERE id = $1`, [p]);
        const { v } = await one<{ v: string }>(tx, `SELECT _link_customer_profile($1) AS v`, [p]);
        expect(v).toBe(guest);
        const c = await one<{ verified: boolean; inquiry_profile: string }>(
          tx,
          `SELECT (SELECT verified_at IS NOT NULL FROM customer_contacts WHERE customer_id = $1) AS verified,
                  (SELECT profile_id FROM inquiries WHERE id = $2) AS inquiry_profile`,
          [guest, inquiry],
        );
        expect(c).toEqual({ verified: true, inquiry_profile: p });
      });
      expect(r).toEqual({ ok: true });
    });

    it('a verified email links; a synthetic phone-signup address never does', async () => {
      const r = await attempt(tx, async () => {
        const guest = await findOrCreate({ email: 'guest.mail@example.com' });
        const p = await profile(tx, 'tenant');
        await baUser(p, { email: 'Guest.Mail@example.com', emailVerified: true });
        expect((await one<{ v: string }>(tx, `SELECT _link_customer_profile($1) AS v`, [p])).v).toBe(guest);

        const synthetic = `2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}@phone.gezalink.invalid`;
        await tx.query(
          `INSERT INTO customer_contacts (customer_id, kind, value) VALUES ($1, 'email', $2)`,
          [await findOrCreate({ telegram: 'synthetic_owner' }), synthetic],
        );
        const q = await profile(tx, 'tenant');
        await baUser(q, { email: synthetic, emailVerified: true });
        expect((await one<{ v: string | null }>(tx, `SELECT _link_customer_profile($1) AS v`, [q])).v).toBeNull();
      });
      expect(r).toEqual({ ok: true });
    });

    it('never takes a customer already linked to another profile', async () => {
      const phone = randomPhone();
      const r = await attempt(tx, async () => {
        const owner = await profile(tx, 'tenant');
        const c = await findOrCreate({ phone });
        await tx.query(`UPDATE customers SET profile_id = $2 WHERE id = $1`, [c, owner]);
        const p = await profile(tx, 'tenant');
        await baUser(p, { phone, phoneVerified: true });
        expect((await one<{ v: string | null }>(tx, `SELECT _link_customer_profile($1) AS v`, [p])).v).toBeNull();
        expect((await one<{ p: string }>(tx, `SELECT profile_id AS p FROM customers WHERE id = $1`, [c])).p).toBe(owner);
      });
      expect(r).toEqual({ ok: true });
    });

    it('_actor_customer: not_a_customer without a linked customer; the customer once linked', async () => {
      const phone = randomPhone();
      const r = await attempt(tx, async () => {
        const p = await profile(tx, 'tenant');
        await baUser(p, { phone, phoneVerified: true });
        await actAs(tx, p);
        expect(await attempt(tx, () => tx.query(`SELECT _actor_customer()`))).toEqual({ ok: false, error: 'not_a_customer' });
        const c = await findOrCreate({ phone });
        expect((await one<{ v: string }>(tx, `SELECT _actor_customer() AS v`)).v).toBe(c);
        await actAs(tx, null);
        expect(await attempt(tx, () => tx.query(`SELECT _actor_customer()`))).toEqual({ ok: false, error: 'unauthenticated' });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // =========================================================================
  describe('_find_or_create_requirement (D5)', () => {
    const forc = (customer: string, l: string, channel = 'contact_property') =>
      id(tx, `SELECT _find_or_create_requirement($1, $2, $3::"InquiryChannel", $4) AS id`, [customer, l, channel, fx.advisor]);

    it('creates a seeded requirement, then attaches further same-purpose listings to it', async () => {
      const r = await attempt(tx, async () => {
        const customer = await findOrCreate({ phone: randomPhone(), name: 'D5' });
        const rent2 = await listing(tx, otherSubCity, fx.other, { price: 25000, type: 'house' });
        const sale = await listing(tx, fx.subCity, fx.other, { purpose: 'sale', price: 5000000 });

        const req = await forc(customer, fx.listingA);
        const row = await one<Record<string, unknown>>(
          tx,
          `SELECT status::text, purpose::text, property_types::text[] AS types, city_id, primary_sub_city_id,
                  budget_min::text, budget_max::text, created_by_id
             FROM property_requirements WHERE id = $1`,
          [req],
        );
        expect(row).toEqual({
          status: 'new', purpose: 'rent', types: ['apartment'], city_id: fx.city, primary_sub_city_id: fx.subCity,
          budget_min: '8000.00', budget_max: '12000.00', created_by_id: fx.advisor,
        });

        expect(await forc(customer, rent2)).toBe(req); // same purpose -> attach
        const saleReq = await forc(customer, sale);     // other purpose -> create
        expect(saleReq).not.toBe(req);

        const { rows } = await tx.query(
          `SELECT requirement_id, listing_id, status::text, source::text FROM requirement_listings
            WHERE requirement_id IN ($1, $2) ORDER BY created_at, listing_id`,
          [req, saleReq],
        );
        expect(rows).toHaveLength(3);
        expect(rows.every((x) => x.status === 'interested' && x.source === 'inquiry')).toBe(true);

        // Re-contact is idempotent on the shortlist.
        expect(await forc(customer, fx.listingA)).toBe(req);
        expect((await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM requirement_listings WHERE requirement_id = $1`, [req])).n).toBe(2);
      });
      expect(r).toEqual({ ok: true });
    });

    it('attaches to a requirement with unset purpose, picks the most recently updated, ignores closed ones', async () => {
      const r = await attempt(tx, async () => {
        const customer = await findOrCreate({ phone: randomPhone(), name: 'D5b' });
        const closed = await newRequirement({ customer });
        await tx.query(`SELECT _transition_requirement($1, 'cancelled', $2, 'customer_cancelled')`, [closed, fx.advisor]);
        const older = await newRequirement({ customer, purpose: null });
        const newer = await newRequirement({ customer, purpose: 'rent' });
        await tx.query(`UPDATE property_requirements SET updated_at = now() - interval '1 day' WHERE id = $1`, [older]);
        expect(await forc(customer, fx.listingA)).toBe(newer);
        await tx.query(`UPDATE property_requirements SET updated_at = now() + interval '1 day' WHERE id = $1`, [older]);
        expect(await forc(customer, fx.listingB)).toBe(older);
      });
      expect(r).toEqual({ ok: true });
    });

    it("send_offer records shortlist source 'offer'; an advisor's suggestion is promoted, a rejection is kept", async () => {
      const r = await attempt(tx, async () => {
        const customer = await findOrCreate({ phone: randomPhone(), name: 'D5c' });
        const req = await forc(customer, fx.listingA, 'send_offer');
        expect((await one<{ s: string }>(tx, `SELECT source::text AS s FROM requirement_listings WHERE requirement_id = $1`, [req])).s).toBe('offer');

        await tx.query(
          `INSERT INTO requirement_listings (requirement_id, listing_id, status, source) VALUES ($1, $2, 'suggested', 'advisor_match')`,
          [req, fx.listingB],
        );
        await forc(customer, fx.listingB);
        expect((await one<{ s: string }>(tx, `SELECT status::text AS s FROM requirement_listings WHERE requirement_id = $1 AND listing_id = $2`, [req, fx.listingB])).s).toBe('interested');

        await tx.query(`UPDATE requirement_listings SET status = 'rejected' WHERE requirement_id = $1 AND listing_id = $2`, [req, fx.listingA]);
        await forc(customer, fx.listingA);
        expect((await one<{ s: string }>(tx, `SELECT status::text AS s FROM requirement_listings WHERE requirement_id = $1 AND listing_id = $2`, [req, fx.listingA])).s).toBe('rejected');
      });
      expect(r).toEqual({ ok: true });
    });

    it('refuses unknown listings and merged customers', async () => {
      expect(await attempt(tx, () => forc(fx.customer, '00000000-0000-0000-0000-000000000001'))).toEqual({
        ok: false, error: 'listing_not_found',
      });
      const r = await attempt(tx, async () => {
        const dst = await findOrCreate({ email: 'dst@example.com' });
        const src = await findOrCreate({ email: 'src@example.com' });
        await tx.query(`SELECT _transition_customer($1, 'inactive', $2)`, [src, fx.advisor]);
        await tx.query(`UPDATE customers SET merged_into_id = $2 WHERE id = $1`, [src, dst]);
        await forc(src, fx.listingA);
      });
      expect(r).toEqual({ ok: false, error: 'customer_merged' });
    });
  });

  // =========================================================================
  describe('_assign_requirement_advisor', () => {
    it('assignment_conflict on a stale expected-current; history, follow-ups and notification follow the owner', async () => {
      const r = await attempt(tx, async () => {
        const a = await staff.advisor(tx, fx.subCity, 'active', 'Advisor A');
        const b = await staff.advisor(tx, fx.subCity, 'active', 'Advisor B');
        const req = await newRequirement();
        const assign = (to: string, reason: string, expected: string | null, note: string | null = null) =>
          tx.query(`SELECT _assign_requirement_advisor($1, $2, $3::"AdvisorChangeReason", $4, $5, $6)`, [
            req, to, reason, fx.other, note, expected,
          ]);

        await assign(a, 'initial_assignment', null);
        const fu = await id(
          tx,
          `INSERT INTO follow_ups (customer_id, requirement_id, reason, due_at, assigned_to_id)
           VALUES ($1, $2, 'customer_requested', now() + interval '1 day', $3) RETURNING id`,
          [fx.customer, req, a],
        );

        // Two people reassign at once: both read A; the second one is stale.
        await assign(b, 'manual_reassignment', a, 'covering leave');
        expect(await attempt(tx, () => assign(a, 'manual_reassignment', a, 'me too'))).toEqual({
          ok: false, error: 'assignment_conflict',
        });
        expect(await attempt(tx, () => assign(a, 'initial_assignment', null))).toEqual({
          ok: false, error: 'assignment_conflict',
        });

        const req1 = await one<{ current_advisor_id: string; status: string }>(
          tx, `SELECT current_advisor_id, status::text FROM property_requirements WHERE id = $1`, [req],
        );
        expect(req1).toEqual({ current_advisor_id: b, status: 'new' }); // never touches status
        const { rows } = await tx.query(
          `SELECT from_advisor_id, to_advisor_id, reason::text, note, actor_id FROM requirement_advisor_events
            WHERE requirement_id = $1 ORDER BY created_at, reason`,
          [req],
        );
        expect(rows).toEqual([
          { from_advisor_id: null, to_advisor_id: a, reason: 'initial_assignment', note: null, actor_id: fx.other },
          { from_advisor_id: a, to_advisor_id: b, reason: 'manual_reassignment', note: 'covering leave', actor_id: fx.other },
        ]);
        expect((await one<{ t: string }>(tx, `SELECT assigned_to_id AS t FROM follow_ups WHERE id = $1`, [fu])).t).toBe(b);
        const notes = await one<{ n: number }>(
          tx,
          `SELECT count(*)::int AS n FROM in_app_notifications
            WHERE recipient_id IN ($1, $2) AND template_id IN ('requirement_assigned', 'requirement_reassigned_to')`,
          [a, b],
        );
        expect(notes.n).toBe(2);
      });
      expect(r).toEqual({ ok: true });
    });

    it('only an active advisor, with a note for manual reassignment, on a live requirement', async () => {
      const blocked = await (async () => {
        let v = '';
        await keep(tx, async () => {
          v = await staff.advisor(tx, fx.subCity, 'blocked');
        });
        return v;
      })();
      const go = (advisor: string, reason = 'initial_assignment', note: string | null = null) =>
        attempt(tx, async () => {
          const req = await newRequirement();
          await tx.query(`SELECT _assign_requirement_advisor($1, $2, $3::"AdvisorChangeReason", $4, $5, NULL)`, [
            req, advisor, reason, fx.other, note,
          ]);
        });
      expect(await go(blocked)).toEqual({ ok: false, error: 'advisor_not_eligible' });
      expect(await go(fx.other)).toEqual({ ok: false, error: 'advisor_not_eligible' });
      expect(await go(fx.advisor, 'manual_reassignment', '  ')).toEqual({ ok: false, error: 'reassignment_note_required' });
      const r = await attempt(tx, async () => {
        const req = await newRequirement({ status: 'active', advisor: fx.advisor });
        await tx.query(`SELECT _transition_requirement($1, 'expired', $2)`, [req, fx.advisor]);
        await tx.query(`SELECT _assign_requirement_advisor($1, $2, 'advisor_unavailable', NULL, NULL, $3)`, [
          req, fx.advisor, fx.advisor,
        ]);
      });
      expect(r).toEqual({ ok: false, error: 'requirement_closed' });
    });
  });

  // =========================================================================
  describe('resolve_requirement_advisor', () => {
    it('continuity > primary sub-city > city > platform, then lowest load; NULL with no active advisor', async () => {
      const r = await attempt(tx, async () => {
        // Isolate the tiers from any advisor the replica may hold (rolled back).
        await tx.query(`UPDATE staff_assignments SET status = 'blocked' WHERE role = 'advisor'`);
        const resolve = async (req: string) =>
          (await one<{ v: string | null }>(tx, `SELECT resolve_requirement_advisor($1) AS v`, [req])).v;

        const req = await newRequirement();
        expect(await resolve(req)).toBeNull();

        const platform = await staff.advisor(tx, otherCitySub);
        expect(await resolve(req)).toBe(platform);
        const city = await staff.advisor(tx, otherSubCity);
        expect(await resolve(req)).toBe(city);
        const sub = await staff.advisor(tx, fx.subCity);
        expect(await resolve(req)).toBe(sub);

        // Load tie-break inside one tier: give `sub` two live requirements.
        const sub2 = await staff.advisor(tx, fx.subCity);
        const other = await findOrCreate({ phone: randomPhone(), name: 'Load' });
        await newRequirement({ customer: other, advisor: sub, status: 'active' });
        await newRequirement({ customer: other, advisor: sub, status: 'paused' });
        expect(await resolve(req)).toBe(sub2);

        // Continuity: an advisor owning another LIVE requirement of THIS customer wins.
        await newRequirement({ advisor: platform, status: 'active' });
        expect(await resolve(req)).toBe(platform);
        // ...but not once blocked.
        await tx.query(`UPDATE staff_assignments SET status = 'blocked' WHERE role = 'advisor' AND profile_id = $1`, [platform]);
        expect(await resolve(req)).toBe(sub2);
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // =========================================================================
  describe('_transition_* (the real sanctioned writers)', () => {
    // stage-1.md §1.6, verbatim (as transition-guards.db.test.ts).
    const SPEC: Record<string, Record<string, string[]>> = {
      requirement: {
        // `expired` from new/qualifying: abandoned intake, added by Phase 2.9.
        new: ['qualifying', 'active', 'cancelled', 'expired'],
        qualifying: ['active', 'cancelled', 'expired'],
        active: ['paused', 'fulfilled', 'cancelled', 'expired'],
        paused: ['active', 'fulfilled', 'cancelled', 'expired'],
      },
      offer: {
        draft: ['submitted', 'withdrawn'],
        submitted: ['countered', 'accepted', 'rejected', 'withdrawn', 'expired'],
        countered: ['submitted', 'accepted', 'rejected', 'withdrawn', 'expired'],
        accepted: ['fell_through'],
      },
      showing: {
        requested: ['confirmed', 'cancelled'],
        confirmed: ['in_progress', 'cancelled'],
        in_progress: ['completed', 'no_show', 'cancelled'],
      },
      customer: {
        active: ['inactive', 'blocked'],
        inactive: ['active', 'blocked'],
        blocked: ['active', 'inactive'],
      },
    };
    const ENUM: Record<string, string> = {
      requirement: 'RequirementStatus', offer: 'OfferStatus', showing: 'ShowingStatus', customer: 'CustomerStatus',
    };
    const TERMINAL = ['fulfilled', 'cancelled', 'expired'];

    const insert: Record<string, (s: string) => Promise<string>> = {
      requirement: (s) =>
        id(
          tx,
          `INSERT INTO property_requirements (customer_id, city_id, status, purpose, current_advisor_id, closed_at,
                                              close_reason, fulfilled_deal_id)
           VALUES ($1, $2, $3::"RequirementStatus", 'rent', $4, CASE WHEN $5::boolean THEN now() END,
                   $6::"RequirementCloseReason", $7::uuid) RETURNING id`,
          [fx.customer, fx.city, s, fx.advisor, TERMINAL.includes(s), s === 'cancelled' ? 'customer_cancelled' : null,
           s === 'fulfilled' ? fx.dealA : null],
        ),
      offer: async (s) => {
        const req = await id(tx, `INSERT INTO property_requirements (customer_id, city_id) VALUES ($1, $2) RETURNING id`, [fx.customer, fx.city]);
        return id(
          tx,
          `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
           VALUES ($1, 1, current_date, 10000, 10000, $2, $3, $4::"OfferStatus") RETURNING id`,
          [fx.listingA, fx.customer, req, s],
        );
      },
      // Satisfies every showing CHECK whatever the state.
      showing: async (s) => {
        const req = await id(tx, `INSERT INTO property_requirements (customer_id, city_id) VALUES ($1, $2) RETURNING id`, [fx.customer, fx.city]);
        return id(
          tx,
          `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, executed_by_id, scheduled_at, cancel_reason)
           VALUES ($1, $2, $3, $4::"ShowingStatus", $5, $5, now(), 'customer_cancelled') RETURNING id`,
          [fx.listingA, fx.customer, req, s, fx.advisor],
        );
      },
      customer: (s) =>
        id(
          tx,
          `INSERT INTO customers (full_name, status, blocked_reason) VALUES ('T', $1::"CustomerStatus", $2) RETURNING id`,
          [s, s === 'blocked' ? 'test' : null],
        ),
    };
    const call: Record<string, (rowId: string, to: string) => Promise<unknown>> = {
      requirement: (rowId, to) =>
        tx.query(`SELECT _transition_requirement($1, $2::"RequirementStatus", $3, $4::"RequirementCloseReason", NULL, $5)`, [
          rowId, to, fx.advisor, to === 'cancelled' ? 'customer_cancelled' : null, to === 'fulfilled' ? fx.dealB : null,
        ]),
      offer: (rowId, to) =>
        tx.query(`SELECT _transition_offer($1, $2::"OfferStatus", $3, $4::"OfferCloseReason")`, [
          rowId, to, fx.advisor,
          { rejected: 'rejected_by_property', withdrawn: 'customer_withdrew', expired: 'ttl_elapsed' }[to] ?? null,
        ]),
      showing: (rowId, to) =>
        tx.query(`SELECT _transition_showing($1, $2::"ShowingStatus", $3, $4::"ShowingCancelReason")`, [
          rowId, to, fx.advisor, to === 'cancelled' ? 'customer_cancelled' : null,
        ]),
      customer: (rowId, to) =>
        tx.query(`SELECT _transition_customer($1, $2::"CustomerStatus", $3, $4)`, [
          rowId, to, fx.advisor, to === 'blocked' ? 'abuse' : null,
        ]),
    };

    for (const entity of Object.keys(SPEC)) {
      it(`${entity}: every spec edge succeeds through the function, every other pair raises illegal_transition`, async () => {
        const { rows } = await tx.query<{ l: string }>(
          `SELECT e.enumlabel AS l FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
            WHERE t.typname = $1 ORDER BY e.enumsortorder`,
          [ENUM[entity]],
        );
        const labels = rows.map((x) => x.l);
        const mismatches: string[] = [];
        for (const from of labels) {
          for (const to of labels) {
            if (from === to) continue;
            const want = (SPEC[entity][from] ?? []).includes(to);
            const r = await attempt(tx, async () => {
              const rowId = await insert[entity](from);
              await call[entity](rowId, to);
              // The function reset the variable: nothing else is licensed afterwards.
              const { rows: v } = await tx.query<{ v: string }>(`SELECT current_setting('gezalink.transition', true) AS v`);
              if (v[0].v !== '') throw new Error(`gezalink.transition left as ${v[0].v}`);
            });
            if (want && !r.ok) mismatches.push(`${from}->${to} should succeed, got: ${r.error}`);
            if (!want && (r.ok || r.error !== 'illegal_transition')) {
              mismatches.push(`${from}->${to} should raise illegal_transition, got: ${r.ok ? 'success' : r.error}`);
            }
          }
        }
        expect(mismatches).toEqual([]);
      });
    }

    it('_transition_requirement enforces its preconditions and records them', async () => {
      const noAdvisor = await attempt(tx, async () => {
        const req = await newRequirement();
        await tx.query(`SELECT _transition_requirement($1, 'active', $2)`, [req, fx.advisor]);
      });
      expect(noAdvisor).toEqual({ ok: false, error: 'advisor_required' });

      const noPurpose = await attempt(tx, async () => {
        const req = await newRequirement({ advisor: fx.advisor, purpose: null });
        await tx.query(`SELECT _transition_requirement($1, 'active', $2)`, [req, fx.advisor]);
      });
      expect(noPurpose).toEqual({ ok: false, error: 'purpose_required' });

      const noName = await attempt(tx, async () => {
        const nameless = await findOrCreate({ phone: randomPhone() });
        const req = await newRequirement({ customer: nameless, advisor: fx.advisor });
        await tx.query(`SELECT _transition_requirement($1, 'active', $2)`, [req, fx.advisor]);
      });
      expect(noName).toEqual({ ok: false, error: 'customer_name_required' });

      const cases: Array<[string, string, unknown[], string]> = [
        ['cancelled without a reason', `SELECT _transition_requirement($1, 'cancelled', $2)`, [], 'close_reason_required'],
        ['cancelled(other) without a note', `SELECT _transition_requirement($1, 'cancelled', $2, 'other', '  ')`, [], 'close_note_required'],
        ['fulfilled without a deal', `SELECT _transition_requirement($1, 'fulfilled', $2)`, [], 'deal_required'],
        ['a reason on pause', `SELECT _transition_requirement($1, 'paused', $2, 'other', 'x')`, [], 'invalid_input'],
        ['a deal on cancel', `SELECT _transition_requirement($1, 'cancelled', $2, 'customer_cancelled', NULL, $3)`, [fx.dealA], 'invalid_input'],
      ];
      for (const [label, sql, extra, code] of cases) {
        const r = await attempt(tx, async () => {
          const req = await newRequirement({ advisor: fx.advisor, status: 'active' });
          await tx.query(sql, [req, fx.advisor, ...extra]);
        });
        expect(r, label).toEqual({ ok: false, error: code });
      }

      // A deal whose offer belongs to another requirement.
      const mismatch = await attempt(tx, async () => {
        const mine = await newRequirement({ advisor: fx.advisor, status: 'active' });
        const theirs = await newRequirement({ advisor: fx.advisor, status: 'active' });
        const offer = await id(
          tx,
          `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
           VALUES ($1, 1, current_date, 10000, 10000, $2, $3, 'accepted') RETURNING id`,
          [fx.listingA, fx.customer, theirs],
        );
        await tx.query(`UPDATE listing_transactions SET offer_id = $2 WHERE id = $1`, [fx.dealA, offer]);
        await tx.query(`SELECT _transition_requirement($1, 'fulfilled', $2, NULL, NULL, $3)`, [mine, fx.advisor, fx.dealA]);
      });
      expect(mismatch).toEqual({ ok: false, error: 'deal_requirement_mismatch' });

      const ok = await attempt(tx, async () => {
        const req = await newRequirement({ advisor: fx.advisor, status: 'active' });
        await tx.query(`SELECT _transition_requirement($1, 'cancelled', $2, 'other', ' moved abroad ')`, [req, fx.other]);
        const row = await one<Record<string, unknown>>(
          tx,
          `SELECT status::text, closed_at IS NOT NULL AS closed, closed_by_id, close_reason::text, close_note
             FROM property_requirements WHERE id = $1`,
          [req],
        );
        expect(row).toEqual({ status: 'cancelled', closed: true, closed_by_id: fx.other, close_reason: 'other', close_note: 'moved abroad' });
        const audit = await one<Record<string, unknown>>(
          tx,
          `SELECT entity_type, actor_id, old_value, new_value, note FROM audit_logs
            WHERE action = 'requirement_status_changed' AND entity_id = $1`,
          [req],
        );
        expect(audit).toEqual({
          entity_type: 'property_requirement', actor_id: fx.other,
          old_value: { status: 'active' }, new_value: { status: 'cancelled', close_reason: 'other' }, note: 'moved abroad',
        });
      });
      expect(ok).toEqual({ ok: true });
    });

    it('_transition_offer / _transition_showing / _transition_customer argument rules', async () => {
      const offerNoReason = await attempt(tx, async () => {
        const o = await insert.offer('submitted');
        await tx.query(`SELECT _transition_offer($1, 'rejected', $2)`, [o, fx.advisor]);
      });
      expect(offerNoReason).toEqual({ ok: false, error: 'close_reason_required' });
      const offerStrayReason = await attempt(tx, async () => {
        const o = await insert.offer('submitted');
        await tx.query(`SELECT _transition_offer($1, 'accepted', $2, 'ttl_elapsed')`, [o, fx.advisor]);
      });
      expect(offerStrayReason).toEqual({ ok: false, error: 'invalid_input' });
      expect(
        await attempt(tx, () => tx.query(`SELECT _transition_offer('00000000-0000-0000-0000-000000000001', 'accepted', NULL)`)),
      ).toEqual({ ok: false, error: 'offer_not_found' });

      const showingNoReason = await attempt(tx, async () => {
        const s = await insert.showing('requested');
        await tx.query(`SELECT _transition_showing($1, 'cancelled', $2)`, [s, fx.advisor]);
      });
      expect(showingNoReason).toEqual({ ok: false, error: 'cancel_reason_required' });
      // `executor_required` is now also a table CHECK: a confirmed showing cannot lose its executor.
      const noExecutor = await attempt(tx, async () => {
        const s = await insert.showing('confirmed');
        await tx.query(`UPDATE showing_requests SET executor_id = NULL WHERE id = $1`, [s]);
      });
      expect(noExecutor.ok).toBe(false);
      expect(!noExecutor.ok && noExecutor.error).toContain('ck_showing_scheduled_has_executor');

      const started = await attempt(tx, async () => {
        const s = await insert.showing('confirmed');
        await tx.query(
          `INSERT INTO calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
           VALUES ($1, 'showing_scheduled', now() + interval '1 day', now() + interval '1 day 3 hours', $2)`,
          [fx.advisor, s],
        );
        await tx.query(`SELECT _transition_showing($1, 'in_progress', $2)`, [s, fx.advisor]);
        expect((await one<{ e: string }>(tx, `SELECT executed_by_id AS e FROM showing_requests WHERE id = $1`, [s])).e).toBe(fx.advisor);
        await tx.query(`SELECT _transition_showing($1, 'no_show', $2)`, [s, fx.advisor]);
        expect((await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM calendar_slots WHERE showing_request_id = $1`, [s])).n).toBe(0);
      });
      expect(started).toEqual({ ok: true });

      const blockNoReason = await attempt(tx, async () => {
        const c = await insert.customer('active');
        await tx.query(`SELECT _transition_customer($1, 'blocked', $2)`, [c, fx.advisor]);
      });
      expect(blockNoReason).toEqual({ ok: false, error: 'block_reason_required' });
      const mergedBack = await attempt(tx, async () => {
        const dst = await insert.customer('active');
        const src = await insert.customer('active');
        await tx.query(`SELECT _transition_customer($1, 'inactive', $2)`, [src, fx.advisor]);
        await tx.query(`UPDATE customers SET merged_into_id = $2 WHERE id = $1`, [src, dst]);
        await tx.query(`SELECT _transition_customer($1, 'active', $2)`, [src, fx.advisor]);
      });
      expect(mergedBack).toEqual({ ok: false, error: 'customer_merged' });
      const unblock = await attempt(tx, async () => {
        const c = await insert.customer('active');
        await tx.query(`SELECT _transition_customer($1, 'blocked', $2, 'abuse')`, [c, fx.advisor]);
        await tx.query(`SELECT _transition_customer($1, 'active', $2)`, [c, fx.advisor]);
        const row = await one<{ blocked_reason: string | null; n: number }>(
          tx,
          `SELECT blocked_reason, (SELECT count(*)::int FROM audit_logs WHERE action = 'customer_status_changed' AND entity_id = $1) AS n
             FROM customers WHERE id = $1`,
          [c],
        );
        expect(row).toEqual({ blocked_reason: null, n: 2 });
      });
      expect(unblock).toEqual({ ok: true });
    });
  });

  // =========================================================================
  describe('_require_staff', () => {
    it('admits the listed roles unless revoked; refuses everyone else', async () => {
      const r = await attempt(tx, async () => {
        const intake = await profile(tx, 'intake_agent');
        const blocked = await profile(tx, 'intake_agent', 'T', 'blocked');
        const revoked = await profile(tx, 'intake_agent', 'T', 'revoked');
        const gate = `SELECT _require_staff(ARRAY['intake_agent', 'super_admin']) AS id`;

        await actAs(tx, intake);
        expect((await one<{ id: string }>(tx, gate)).id).toBe(intake);
        await actAs(tx, blocked); // blocked = read-only, still staff (assertActiveAssignment gates writes)
        expect((await one<{ id: string }>(tx, gate)).id).toBe(blocked);
        await actAs(tx, revoked);
        expect(await attempt(tx, () => tx.query(gate))).toEqual({ ok: false, error: 'forbidden' });
        await actAs(tx, fx.advisor);
        expect(await attempt(tx, () => tx.query(gate))).toEqual({ ok: false, error: 'forbidden' });
        await actAs(tx, null);
        expect(await attempt(tx, () => tx.query(gate))).toEqual({ ok: false, error: 'unauthenticated' });
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // =========================================================================
  describe('_requirement_terminal_cascade (Phase 2.9 table, implemented in 1.7)', () => {
    const offer = (req: string, status: string, l = fx.listingA, customer = fx.customer) =>
      id(
        tx,
        `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount, customer_id, requirement_id, status)
         VALUES ($1, 1, current_date, 10000, 10000, $2, $3, $4::"OfferStatus") RETURNING id`,
        [l, customer, req, status],
      );
    const showing = (req: string, status: string) =>
      id(
        tx,
        `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, executed_by_id, scheduled_at)
         VALUES ($1, $2, $3, $4::"ShowingStatus", $5::uuid, CASE WHEN $4::"ShowingStatus" IN ('in_progress', 'completed', 'no_show') THEN $5::uuid END, now() + interval '1 day') RETURNING id`,
        [fx.listingA, fx.customer, req, status, fx.advisor],
      );

    it('cancel: open offers withdrawn, unstarted showings cancelled with their slot, follow-ups cancelled, customer untouched', async () => {
      const r = await attempt(tx, async () => {
        const req = await newRequirement({ advisor: fx.advisor, status: 'active' });
        const o1 = await offer(req, 'submitted');
        const o2 = await offer(req, 'countered', fx.listingB);
        const s1 = await showing(req, 'confirmed');
        await tx.query(
          `INSERT INTO calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
           VALUES ($1, 'showing_scheduled', now() + interval '2 days', now() + interval '2 days 3 hours', $2)`,
          [fx.advisor, s1],
        );
        const fu = await id(
          tx,
          `INSERT INTO follow_ups (customer_id, requirement_id, reason, due_at) VALUES ($1, $2, 'missed_call', now()) RETURNING id`,
          [fx.customer, req],
        );
        await tx.query(`SELECT _transition_requirement($1, 'cancelled', $2, 'found_elsewhere')`, [req, fx.advisor]);

        const offers = await tx.query(`SELECT status::text AS s, close_reason::text AS r FROM offers WHERE id IN ($1, $2)`, [o1, o2]);
        expect(offers.rows).toEqual([{ s: 'withdrawn', r: 'requirement_closed' }, { s: 'withdrawn', r: 'requirement_closed' }]);
        const sh = await one<Record<string, unknown>>(
          tx,
          `SELECT status::text AS s, cancel_reason::text AS r,
                  (SELECT count(*)::int FROM calendar_slots WHERE showing_request_id = $1) AS slots
             FROM showing_requests WHERE id = $1`,
          [s1],
        );
        expect(sh).toEqual({ s: 'cancelled', r: 'requirement_closed', slots: 0 });
        expect((await one<{ s: string }>(tx, `SELECT status::text AS s FROM follow_ups WHERE id = $1`, [fu])).s).toBe('cancelled');
        expect((await one<{ s: string }>(tx, `SELECT status::text AS s FROM customers WHERE id = $1`, [fx.customer])).s).toBe('active');
        const notified = await one<{ n: number }>(
          tx,
          `SELECT count(*)::int AS n FROM in_app_notifications
            WHERE template_id IN ('offer_withdrawn', 'showing_cancelled_rep') AND payload->>'offer_id' IN ($1, $2)
               OR payload->>'showing_id' = $3`,
          [o1, o2, s1],
        );
        expect(notified.n).toBe(3);
      });
      expect(r).toEqual({ ok: true });
    });

    it('raises showing_in_progress, and requirement_has_signed_agreement on cancel/expire', async () => {
      const midVisit = await attempt(tx, async () => {
        const req = await newRequirement({ advisor: fx.advisor, status: 'active' });
        await showing(req, 'in_progress');
        await tx.query(`SELECT _transition_requirement($1, 'expired', $2)`, [req, fx.advisor]);
      });
      expect(midVisit).toEqual({ ok: false, error: 'showing_in_progress' });

      const signed = await attempt(tx, async () => {
        const req = await newRequirement({ advisor: fx.advisor, status: 'active' });
        const o = await offer(req, 'accepted');
        await tx.query(
          `INSERT INTO agreements (listing_id, offer_id, status, filled_by_id, updated_at) VALUES ($1, $2, 'tenant_signed', $3, now())`,
          [fx.listingA, o, fx.advisor],
        );
        await tx.query(`SELECT _transition_requirement($1, 'cancelled', $2, 'customer_cancelled')`, [req, fx.advisor]);
      });
      expect(signed).toEqual({ ok: false, error: 'requirement_has_signed_agreement' });
    });

    it("fulfil: the deal's offer stays accepted, another accepted offer falls through and reopens its listing", async () => {
      const r = await attempt(tx, async () => {
        const req = await newRequirement({ advisor: fx.advisor, status: 'active' });
        const won = await offer(req, 'accepted', fx.listingA);
        const lost = await offer(req, 'accepted', fx.listingB);
        await tx.query(`UPDATE listings SET status = 'under_offer' WHERE id = $1`, [fx.listingB]);
        await tx.query(`UPDATE listing_transactions SET offer_id = $2 WHERE id = $1`, [fx.dealA, won]);
        await tx.query(`SELECT _transition_requirement($1, 'fulfilled', $2, NULL, NULL, $3)`, [req, fx.advisor, fx.dealA]);

        const { rows } = await tx.query(`SELECT id, status::text AS s FROM offers WHERE id IN ($1, $2) ORDER BY id = $1 DESC`, [won, lost]);
        expect(rows).toEqual([{ id: won, s: 'accepted' }, { id: lost, s: 'fell_through' }]);
        expect((await one<{ s: string }>(tx, `SELECT status::text AS s FROM listings WHERE id = $1`, [fx.listingB])).s).toBe('active');
        const req1 = await one<{ s: string; d: string }>(tx, `SELECT status::text AS s, fulfilled_deal_id AS d FROM property_requirements WHERE id = $1`, [req]);
        expect(req1).toEqual({ s: 'fulfilled', d: fx.dealA });
      });
      expect(r).toEqual({ ok: true });
    });

    it('is skipped while gezalink.backfill = on (Phase 1.8 re-creates history)', async () => {
      const r = await attempt(tx, async () => {
        const req = await newRequirement({ advisor: fx.advisor, status: 'active' });
        const o = await offer(req, 'submitted');
        await tx.query(`SELECT set_config('gezalink.backfill', 'on', true)`);
        await tx.query(`SELECT _transition_requirement($1, 'cancelled', $2, 'customer_cancelled')`, [req, fx.advisor]);
        await tx.query(`SELECT set_config('gezalink.backfill', '', true)`);
        expect((await one<{ s: string }>(tx, `SELECT status::text AS s FROM offers WHERE id = $1`, [o])).s).toBe('submitted');
      });
      expect(r).toEqual({ ok: true });
    });
  });

  // =========================================================================
  it('grants: EXECUTE on the core functions is service_role only', async () => {
    const { rows } = await tx.query<{ fn: string; anon: boolean; auth: boolean; svc: boolean }>(
      `SELECT p.proname AS fn,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc
         FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('_normalize_phone', '_find_or_create_customer', '_link_customer_profile',
                            '_find_or_create_requirement', '_transition_requirement', '_transition_offer',
                            '_transition_showing', '_transition_customer', '_assign_requirement_advisor',
                            'resolve_requirement_advisor', '_require_staff', '_executor_candidates',
                            '_require_showing_executor', '_designated_closer', '_agreement_capturers',
                            '_require_agreement_capturer', '_bind_agreement_code', '_assign_showing_executor',
                            '_actor_customer')`,
    );
    expect(rows).toHaveLength(19);
    expect(rows.filter((x) => x.anon || x.auth || !x.svc)).toEqual([]);
  });
});
