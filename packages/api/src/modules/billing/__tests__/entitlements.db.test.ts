/**
 * S4.3: entitlements against a real database, as the real roles (`authenticated` with the caller's claims, so row security, column
 * grants, the status guard and the SQL doors are all in play), every test rolled back. Needs `DATABASE_URL` pointed at a database
 * built from the migrations through `20261203100000_v2_entitlements`.
 *
 * What is proved here: the order stock is spent in the order the spec says (FIFO by `valid_until`, then credit > migration > grant >
 * subscription > order); a slot matches only its own category and purpose; with billing off a slot is minted, with it on there is
 * `listing_slot_unavailable`; a rejection hands the slot back as a credit; `grant` has one allow and one deny per role; nobody but a
 * door can write a row; the ledger is append only; an order's stock is minted once. The two-connection races are in
 * `entitlements-concurrency.db.test.ts`, and the listing flow with billing on and off in `listings/__tests__/entitlement-flow.db.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertTransitionGuarded, closeRolledBackTx, hasDatabase as hasDb, id, keep, openRolledBackTx, type Tx } from '../../../__tests__/db-harness';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { isBillingEnforced } from '../../admin/flags';
import {
  attachedListingSlot,
  consumeBoost,
  consumeListingSlot,
  expireDue,
  getUserEntitlementLedger,
  grant,
  listMyEntitlements,
  listUserEntitlements,
  release,
} from '../entitlements';
import { confirmPayment, fulfilOrder, refundOrder } from '../orders';

const d = describe.skipIf(!hasDatabase);
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();

type Source = 'order' | 'subscription' | 'grant' | 'migration' | 'credit';

/** A new `system_configuration` version (the newest row wins). `clock_timestamp()` because `now()` is frozen for the transaction. */
async function setBilling(w: World, enforce: boolean, days = 30): Promise<void> {
  await w.asService();
  await w.rows(
    `INSERT INTO system_configuration (id, billing_enforce, free_window_duration_days, created_at) VALUES (gen_random_uuid()::text, $1, $2, clock_timestamp())`,
    enforce, days,
  );
}

interface StockOpts {
  kind?: 'listing_slot' | 'boost_premium' | 'boost_featured' | 'refresh';
  category?: 'residential' | 'commercial' | 'land' | null;
  purpose?: 'rent' | 'sale' | null;
  days?: number | null;
  source?: Source;
  validUntil?: string | null;
  createdAt?: string;
  status?: 'available' | 'consumed' | 'expired' | 'revoked';
}

/** One entitlement row inserted as the service role (the migration, a grant and an order are the real writers; this is the fixture). */
async function stock(w: World, user: string, o: StockOpts = {}): Promise<string> {
  await w.asService();
  const kind = o.kind ?? 'listing_slot';
  const days = o.days === undefined ? (kind === 'refresh' ? null : 30) : o.days;
  const r = await w.one<{ id: string }>(
    `INSERT INTO entitlements (user_id, kind, category, purpose, duration_days, source, valid_until, created_at, status)
     VALUES ($1::uuid, $2::"EntitlementKind", $3::"ListingCategory", $4::"ListingPurpose", $5, $6::"EntitlementSource", $7::timestamptz,
             coalesce($8::timestamptz, clock_timestamp()), $9::"EntitlementStatus") RETURNING id`,
    user, kind, o.category ?? null, o.purpose ?? null, days, o.source ?? 'order', o.validUntil ?? null, o.createdAt ?? null, o.status ?? 'available',
  );
  return r.id;
}

const draft = (w: World, owner: string, o: Parameters<World['listing']>[1] = {}) => w.listing(owner, { status: 'draft', photos: 3, ...o });
const slotFor = (listingId: string, owner: string, purpose: 'rent' | 'sale' = 'rent') => ({ id: listingId, owner_id: owner, purpose });

async function row(w: World, entitlementId: string) {
  await w.asService();
  return w.one<{ status: string; consumed_by_listing_id: string | null; source: string; duration_days: number | null; category: string | null; purpose: string | null; user_id: string }>(
    `SELECT status::text, consumed_by_listing_id, source::text, duration_days, category::text, purpose::text, user_id FROM entitlements WHERE id = $1::uuid`,
    entitlementId,
  );
}
async function events(w: World, entitlementId: string): Promise<string[]> {
  await w.asService();
  return (await w.rows<{ event: string }>(`SELECT event FROM entitlement_ledger WHERE entitlement_id = $1::uuid ORDER BY at, id`, entitlementId)).map((r) => r.event);
}

// ---------------------------------------------------------------------------------------------------------------------
// Spending order
// ---------------------------------------------------------------------------------------------------------------------

d('priority: which stock is spent first', () => {
  it('spends what runs out first, ahead of source: a slot that ends tomorrow before a credit that never ends', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const soon = await stock(w, owner, { source: 'order', validUntil: iso(1) });
      const later = await stock(w, owner, { source: 'grant', validUntil: iso(5) });
      const never = await stock(w, owner, { source: 'credit', validUntil: null });
      const ids = [await draft(w, owner), await draft(w, owner), await draft(w, owner)];
      await w.asUser(owner);
      const taken: string[] = [];
      for (const lid of ids) taken.push((await consumeListingSlot(w.tx, slotFor(lid, owner))).entitlementId!);
      expect(taken).toEqual([soon, later, never]);
    }));

  it('breaks a tie on valid_until by source: credit, migration, grant, subscription, then order', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      // inserted in the opposite order, so insertion order cannot be what decides it
      const bySource = new Map<Source, string>();
      for (const s of ['order', 'subscription', 'grant', 'migration', 'credit'] as const) bySource.set(s, await stock(w, owner, { source: s }));
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push(await draft(w, owner));
      await w.asUser(owner);
      const sources: string[] = [];
      for (const lid of ids) sources.push((await consumeListingSlot(w.tx, slotFor(lid, owner))).source);
      expect(sources).toEqual(['credit', 'migration', 'grant', 'subscription', 'order']);
    }));

  it('spends the oldest first within a source (first in, first out)', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const newer = await stock(w, owner, { source: 'order', createdAt: iso(-1) });
      const older = await stock(w, owner, { source: 'order', createdAt: iso(-10) });
      const a = await draft(w, owner);
      const b = await draft(w, owner);
      await w.asUser(owner);
      expect((await consumeListingSlot(w.tx, slotFor(a, owner))).entitlementId).toBe(older);
      expect((await consumeListingSlot(w.tx, slotFor(b, owner))).entitlementId).toBe(newer);
    }));

  it('never spends a row that has run out, one already used, one withdrawn, or another user’s', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const other = await w.lister();
      await stock(w, owner, { validUntil: iso(-1) });
      await stock(w, owner, { status: 'consumed' });
      await stock(w, owner, { status: 'revoked' });
      await stock(w, other, {});
      const lid = await draft(w, owner);
      await w.asUser(owner);
      expect(await w.refusal(() => consumeListingSlot(w.tx, slotFor(lid, owner)))).toBe('listing_slot_unavailable');
    }));

  it('hands the duration of the slot it spent to the caller: that is what dates the listing', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      await stock(w, owner, { days: 90, source: 'order' });
      const lid = await draft(w, owner);
      await w.asUser(owner);
      const slot = await consumeListingSlot(w.tx, slotFor(lid, owner));
      expect(slot).toMatchObject({ source: 'order', durationDays: 90 });
      expect(await attachedListingSlot(w.tx, lid)).toMatchObject({ entitlementId: slot.entitlementId, durationDays: 90 });
    }));
});

d('category and purpose matching', () => {
  it('a slot for one category is not spent on another, and one with no category fits any', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      await stock(w, owner, { category: 'commercial' });
      const house = await draft(w, owner, { type: 'house' });
      const shop = await draft(w, owner, { type: 'commercial' });
      await w.asUser(owner);
      expect(await w.refusal(() => consumeListingSlot(w.tx, slotFor(house, owner)))).toBe('listing_slot_unavailable');
      const got = await consumeListingSlot(w.tx, slotFor(shop, owner));
      expect(got.entitlementId).toBeTruthy();

      await stock(w, owner, { category: null, purpose: null });
      const land = await draft(w, owner, { type: 'land' });
      await w.asUser(owner);
      expect((await consumeListingSlot(w.tx, slotFor(land, owner))).entitlementId).toBeTruthy();
    }));

  it('a rent slot is not spent on a sale listing, and the reverse; residential covers house, apartment and condo', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      await stock(w, owner, { category: 'residential', purpose: 'rent' });
      const sale = await draft(w, owner, { purpose: 'sale', type: 'house' });
      const rentCondo = await draft(w, owner, { purpose: 'rent', type: 'condo' });
      await w.asUser(owner);
      expect(await w.refusal(() => consumeListingSlot(w.tx, slotFor(sale, owner, 'sale')))).toBe('listing_slot_unavailable');
      expect((await consumeListingSlot(w.tx, slotFor(rentCondo, owner))).entitlementId).toBeTruthy();
    }));

  it('prefers the stock that runs out first even when a narrower slot would fit better: matching narrows, it does not rank', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const any = await stock(w, owner, { category: null, validUntil: iso(2) });
      await stock(w, owner, { category: 'residential', validUntil: iso(9) });
      const lid = await draft(w, owner, { type: 'apartment' });
      await w.asUser(owner);
      expect((await consumeListingSlot(w.tx, slotFor(lid, owner))).entitlementId).toBe(any);
    }));

  it('boosts have no category: any boost of the kind is spent, premium and featured are separate stock', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const listing = await w.listing(owner, { status: 'active' });
      const premium = await stock(w, owner, { kind: 'boost_premium', days: 7 });
      await stock(w, owner, { kind: 'boost_featured', days: 14 });
      await w.asUser(owner);
      expect(await consumeBoost(w.tx, { kind: 'premium', listingId: listing })).toMatchObject({ entitlementId: premium, durationDays: 7, source: 'order' });
      expect(await w.refusal(() => consumeBoost(w.tx, { kind: 'premium', listingId: listing }))).toBe('boost_unavailable');
      expect(await consumeBoost(w.tx, { kind: 'featured', listingId: listing })).toMatchObject({ durationDays: 14 });
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The gate: billing off and on
// ---------------------------------------------------------------------------------------------------------------------

d('billing_enforce', () => {
  it('off: with nothing in stock a grant slot is minted and spent, free_window_duration_days long, and the ledger says so', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await setBilling(w, false, 45);
      const lid = await draft(w, owner, { type: 'commercial', purpose: 'sale' });
      await w.asUser(owner);
      const slot = await consumeListingSlot(w.tx, slotFor(lid, owner, 'sale'));
      expect(slot).toMatchObject({ source: 'grant', durationDays: 45 });
      const r = await row(w, slot.entitlementId!);
      expect(r).toMatchObject({ status: 'consumed', consumed_by_listing_id: lid, source: 'grant', duration_days: 45, category: 'commercial', purpose: 'sale', user_id: owner });
      expect(await events(w, slot.entitlementId!)).toEqual(['granted', 'consumed']);
    }));

  it('off, by default: no configuration row at all means the free window, 30 days', () =>
    inWorld(async (w) => {
      await w.asService();
      await w.rows(`DELETE FROM system_configuration`);
      const owner = await w.lister();
      const lid = await draft(w, owner);
      await w.asUser(owner);
      expect(await consumeListingSlot(w.tx, slotFor(lid, owner))).toMatchObject({ source: 'grant', durationDays: 30 });
      expect(await isBillingEnforced(w.tx)).toBe(false);
    }));

  it('off: stock the user does hold is spent before a free slot is minted (a credit is never wasted)', () =>
    inWorld(async (w) => {
      await setBilling(w, false);
      const owner = await w.lister();
      const credit = await stock(w, owner, { source: 'credit', days: 60 });
      const lid = await draft(w, owner);
      await w.asUser(owner);
      const slot = await consumeListingSlot(w.tx, slotFor(lid, owner));
      expect(slot).toMatchObject({ entitlementId: credit, source: 'credit', durationDays: 60 });
      await w.asService();
      const n = await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid`, owner);
      expect(n.n).toBe(1);
    }));

  it('on: no stock is listing_slot_unavailable, nothing is minted, and the transaction is still usable afterwards', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const lid = await draft(w, owner);
      await w.asUser(owner);
      await expect(consumeListingSlot(w.tx, slotFor(lid, owner))).rejects.toMatchObject({ code: 'listing_slot_unavailable' });
      // the failed door was in a SAVEPOINT: this read would be 25P02 otherwise
      const mine = await listMyEntitlements(w.tx, await w.asUser(owner));
      expect(mine.rows).toEqual([]);
    }));

  it('on: stock is spent exactly as when it is off', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const paid = await stock(w, owner, { source: 'order', days: 60 });
      const lid = await draft(w, owner);
      await w.asUser(owner);
      expect(await consumeListingSlot(w.tx, slotFor(lid, owner))).toMatchObject({ entitlementId: paid, source: 'order', durationDays: 60 });
    }));

  it('isBillingEnforced reads the newest configuration row', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      expect(await isBillingEnforced(w.tx)).toBe(true);
      await setBilling(w, false);
      expect(await isBillingEnforced(w.tx)).toBe(false);
    }));

  it('boosts are never minted for free, even with billing off', () =>
    inWorld(async (w) => {
      await setBilling(w, false);
      const owner = await w.lister();
      const listing = await w.listing(owner, { status: 'active' });
      await w.asUser(owner);
      expect(await w.refusal(() => consumeBoost(w.tx, { kind: 'featured', listingId: listing }))).toBe('boost_unavailable');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The door's own checks, and the one-slot-per-listing rule
// ---------------------------------------------------------------------------------------------------------------------

d('consumeListingSlot: who and when', () => {
  it('refuses someone else’s listing, a listing that cannot be submitted, a deleted one and an unknown one', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const other = await w.lister();
      await stock(w, owner, {});
      await stock(w, other, {});
      const mine = await draft(w, owner);
      const live = await w.listing(owner, { status: 'active' });
      const gone = await draft(w, owner);
      await w.asService();
      await w.rows(`UPDATE listings SET deleted_at = now() WHERE id = $1::uuid`, gone);
      await w.asUser(other);
      expect(await w.refusal(() => consumeListingSlot(w.tx, slotFor(mine, other)))).toBe('forbidden');
      await w.asUser(owner);
      expect(await w.refusal(() => consumeListingSlot(w.tx, slotFor(live, owner)))).toBe('invalid_status');
      expect(await w.refusal(() => consumeListingSlot(w.tx, slotFor(gone, owner)))).toBe('not_found');
      expect(await w.refusal(() => consumeListingSlot(w.tx, slotFor(crypto.randomUUID(), owner)))).toBe('not_found');
    }));

  it('a listing holds one consumed slot: a renewal closes the old one as expired and takes a new one', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const lid = await w.listing(owner, { status: 'expired' });
      const first = await stock(w, owner, { status: 'consumed' });
      await w.rows(`UPDATE entitlements SET consumed_by_listing_id = $1::uuid, consumed_at = now() WHERE id = $2::uuid`, lid, first);
      const second = await stock(w, owner, {});
      await w.asUser(owner);
      expect((await consumeListingSlot(w.tx, slotFor(lid, owner))).entitlementId).toBe(second);
      expect((await row(w, first)).status).toBe('expired');
      expect(await events(w, first)).toEqual(['expired']);
      expect(await row(w, second)).toMatchObject({ status: 'consumed', consumed_by_listing_id: lid });
    }));

  it('the database refuses a second consumed slot for one listing (the partial UNIQUE index), even to the service role', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await draft(w, owner);
      const insertConsumed = () =>
        w.rows(
          `INSERT INTO entitlements (user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at)
           VALUES ($1::uuid, 'listing_slot', 30, 'grant', 'consumed', $2::uuid, now())`, owner, lid);
      await w.asService();
      await insertConsumed();
      expect(await w.refusal(insertConsumed)).toMatch(/entitlements_one_slot_per_listing|duplicate key|unique/i);
      // a boost may sit beside it: the rule is about slots
      await stock(w, owner, { kind: 'boost_premium', days: 7, status: 'consumed' });
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Credit back
// ---------------------------------------------------------------------------------------------------------------------

d('release: credit on rejection (decision Q3)', () => {
  it('withdraws the slot and mints a credit of the same category, purpose and duration; the resubmission spends the credit first', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const mod = await w.profile('moderator');
      const paid = await stock(w, owner, { source: 'order', category: 'commercial', purpose: 'sale', days: 90 });
      const lid = await draft(w, owner, { type: 'commercial', purpose: 'sale' });
      await w.asUser(owner);
      await consumeListingSlot(w.tx, slotFor(lid, owner, 'sale'));

      await w.asUser(mod);
      const given = await release(w.tx, { listingId: lid });
      expect(given.credited).toBe(true);

      const old = await row(w, paid);
      expect(old.status).toBe('revoked');
      expect(await events(w, paid)).toEqual(['consumed', 'released']);
      const credit = await row(w, given.creditId!);
      expect(credit).toMatchObject({ status: 'available', source: 'credit', category: 'commercial', purpose: 'sale', duration_days: 90, user_id: owner });
      expect(await events(w, given.creditId!)).toEqual(['granted']);

      // the lister has another paid slot as well: the credit still goes first
      const another = await stock(w, owner, { source: 'order', category: 'commercial', purpose: 'sale', days: 30 });
      await w.asUser(owner);
      const again = await consumeListingSlot(w.tx, slotFor(lid, owner, 'sale'));
      expect(again).toMatchObject({ entitlementId: given.creditId, source: 'credit', durationDays: 90 });
      expect((await row(w, another)).status).toBe('available');
    }));

  it('works with billing off too: a rejected free-window slot comes back as a credit, so a second rejection does not mint another', () =>
    inWorld(async (w) => {
      await setBilling(w, false);
      const owner = await w.lister();
      const lid = await draft(w, owner);
      await w.asUser(owner);
      const first = await consumeListingSlot(w.tx, slotFor(lid, owner));
      const given = await release(w.tx, { listingId: lid });
      expect(given.credited).toBe(true);
      const second = await consumeListingSlot(w.tx, slotFor(lid, owner));
      expect(second.entitlementId).toBe(given.creditId);
      expect(second.entitlementId).not.toBe(first.entitlementId);
      await w.asService();
      const live = await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid AND status = 'consumed'`, owner);
      expect(live.n).toBe(1);
    }));

  it('a listing that holds no slot has nothing to give back', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lid = await draft(w, owner);
      await w.asUser(owner);
      expect(await release(w.tx, { listingId: lid })).toEqual({ credited: false, creditId: null });
    }));

  it('is the lister’s or a moderator’s to do, nobody else’s', () =>
    inWorld(async (w) => {
      await setBilling(w, false);
      const owner = await w.lister();
      const stranger = await w.lister();
      const finance = await w.profile('finance');
      const lid = await draft(w, owner);
      await w.asUser(owner);
      await consumeListingSlot(w.tx, slotFor(lid, owner));
      await w.asUser(stranger);
      expect(await w.refusal(() => release(w.tx, { listingId: lid }))).toBe('forbidden');
      await w.asUser(finance);
      expect(await w.refusal(() => release(w.tx, { listingId: lid }))).toBe('forbidden');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Grant: one allow and one deny per role
// ---------------------------------------------------------------------------------------------------------------------

const GRANT = { kind: 'listing_slot' as const, category: 'residential' as const, purpose: 'rent' as const, durationDays: 60, note: 'goodwill after the outage' };

d('grant (entitlement.grant)', () => {
  it.each(['admin', 'finance'] as const)('%s may grant, and the grant is in the ledger and the audit log', (role) =>
    inWorld(async (w) => {
      const staffId = await w.profile(role, { name: `Staff ${role}` });
      const target = await w.lister();
      const staff = await w.asUser(staffId);
      const { ids } = await grant(w.tx, staff, { ...GRANT, userId: target, quantity: 3, validUntil: new Date(Date.now() + 30 * DAY) });
      expect(ids).toHaveLength(3);
      await w.asService();
      const rows = await w.rows<{ source: string; status: string; kind: string; category: string; purpose: string; duration_days: number; valid_until: Date | null }>(
        `SELECT source::text, status::text, kind::text, category::text, purpose::text, duration_days, valid_until FROM entitlements WHERE user_id = $1::uuid`, target,
      );
      expect(rows).toHaveLength(3);
      for (const r of rows) {
        expect(r).toMatchObject({ source: 'grant', status: 'available', kind: 'listing_slot', category: 'residential', purpose: 'rent', duration_days: 60 });
        expect(r.valid_until).not.toBeNull();
      }
      const ledger = await w.rows<{ actor_id: string; note: string; event: string }>(`SELECT actor_id, note, event FROM entitlement_ledger WHERE entitlement_id = ANY($1::uuid[])`, ids);
      expect(ledger).toHaveLength(3);
      expect(ledger.every((l) => l.actor_id === staff.id && l.event === 'granted' && l.note === GRANT.note)).toBe(true);
      const audit = await w.one<{ note: string; new_value: { user_id: string; quantity: number } }>(
        `SELECT note, new_value FROM audit_logs WHERE action = 'entitlement_granted' AND actor_id = $1::uuid`, staff.id,
      );
      expect(audit.note).toBe(GRANT.note);
      expect(audit.new_value).toMatchObject({ user_id: target, quantity: 3 });
    }));

  it('moderator, user and a staff member granting to themselves are forbidden; a suspended admin is account_suspended', () =>
    inWorld(async (w) => {
      const target = await w.lister();
      const [modId, userId, adminId, suspendedId] = [await w.profile('moderator'), await w.lister(), await w.profile('admin'), await w.profile('admin', { status: 'suspended' })];
      const mod = await w.asUser(modId);
      expect(await w.refusal(() => grant(w.tx, mod, { ...GRANT, userId: target }))).toBe('forbidden');
      const user = await w.asUser(userId);
      expect(await w.refusal(() => grant(w.tx, user, { ...GRANT, userId: target }))).toBe('forbidden');
      const admin = await w.asUser(adminId);
      expect(await w.refusal(() => grant(w.tx, admin, { ...GRANT, userId: admin.id }))).toBe('forbidden');
      const s = await w.asUser(suspendedId);
      expect(await w.refusal(() => grant(w.tx, s, { ...GRANT, userId: target }))).toBe('account_suspended');
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid`, target)).n).toBe(0);
    }));

  it('the database is the second wall: the door refuses a plain user and a moderator without the service in front of it', () =>
    inWorld(async (w) => {
      const target = await w.lister();
      const call = (n = 1) =>
        w.rows(`SELECT * FROM public._grant_entitlement($1::uuid, 'refresh'::"EntitlementKind", NULL, NULL, NULL, $2, NULL, 'because')`, target, n);
      const [plain, mod, admin] = [await w.lister(), await w.profile('moderator'), await w.profile('admin')];
      await w.asUser(plain);
      expect(await w.refusal(call)).toMatch(/forbidden/);
      await w.asUser(mod);
      expect(await w.refusal(call)).toMatch(/forbidden/);
      await w.asUser(admin);
      expect((await call(2)).length).toBe(2);
    }));

  it('grants to a member who lists, not to a staff account, a deleted one or one that does not exist', () =>
    inWorld(async (w) => {
      const [adminId, staffTarget, gone] = [await w.profile('admin'), await w.profile('moderator'), await w.profile('user', { status: 'deleted' })];
      const admin = await w.asUser(adminId);
      expect(await w.refusal(() => grant(w.tx, admin, { ...GRANT, userId: staffTarget }))).toBe('invalid_target');
      expect(await w.refusal(() => grant(w.tx, admin, { ...GRANT, userId: gone }))).toBe('profile_not_found');
      expect(await w.refusal(() => grant(w.tx, admin, { ...GRANT, userId: crypto.randomUUID() }))).toBe('profile_not_found');
    }));

  it('every malformed grant has its own stable code, and none leaves a row', () =>
    inWorld(async (w) => {
      const [adminId, target] = [await w.profile('admin'), await w.lister()];
      const admin = await w.asUser(adminId);
      const bad: Array<[string, Partial<Parameters<typeof grant>[2]>]> = [
        ['reason_required', { note: '   ' }],
        ['reason_required', { note: 'x'.repeat(501) }],
        ['invalid_quantity', { quantity: 0 }],
        ['invalid_quantity', { quantity: 51 }],
        ['invalid_duration', { durationDays: 0 }],
        ['invalid_duration', { durationDays: 366 }],
        ['invalid_duration', { durationDays: null }],
        ['invalid_duration', { kind: 'refresh', category: null, purpose: null, durationDays: 7 }],
        ['invalid_category', { kind: 'boost_premium', durationDays: 7 }],
        ['invalid_valid_until', { validUntil: new Date(Date.now() - DAY) }],
      ];
      for (const [code, patch] of bad) {
        expect(await w.refusal(() => grant(w.tx, admin, { ...GRANT, userId: target, ...patch })), `${code} ${JSON.stringify(patch)}`).toBe(code);
      }
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid`, target)).n).toBe(0);
    }));

  it('a refresh pack, a premium and a featured boost can be granted; a grant with no end never expires', () =>
    inWorld(async (w) => {
      const [adminId, target] = [await w.profile('admin'), await w.lister()];
      const admin = await w.asUser(adminId);
      await grant(w.tx, admin, { userId: target, kind: 'refresh', quantity: 5, note: 'pack' });
      await grant(w.tx, admin, { userId: target, kind: 'boost_premium', durationDays: 14, note: 'premium' });
      await grant(w.tx, admin, { userId: target, kind: 'boost_featured', durationDays: 7, note: 'featured' });
      const view = await listUserEntitlements(w.tx, admin, { userId: target });
      expect(view.filter((r) => r.kind === 'refresh')).toHaveLength(5);
      expect(view.find((r) => r.kind === 'boost_premium')).toMatchObject({ duration_days: 14, source: 'grant', valid_until: null });
      expect(view.find((r) => r.kind === 'boost_featured')).toMatchObject({ duration_days: 7 });
    }));
});

d('staff reads and a user’s own', () => {
  it('Admin and Finance read a user’s stock and ledger; a moderator and a user are forbidden', () =>
    inWorld(async (w) => {
      const target = await w.lister();
      await stock(w, target, { source: 'order' });
      const [adminId, financeId, modId, userId] = [await w.profile('admin'), await w.profile('finance'), await w.profile('moderator'), await w.lister()];
      for (const staffId of [adminId, financeId]) {
        const staff = await w.asUser(staffId);
        expect(await listUserEntitlements(w.tx, staff, { userId: target })).toHaveLength(1);
        expect(Array.isArray(await getUserEntitlementLedger(w.tx, staff, { userId: target }))).toBe(true);
      }
      const mod = await w.asUser(modId);
      expect(await w.refusal(() => listUserEntitlements(w.tx, mod, { userId: target }))).toBe('forbidden');
      expect(await w.refusal(() => getUserEntitlementLedger(w.tx, mod, { userId: target }))).toBe('forbidden');
      // and the SQL functions refuse a moderator and a user on their own
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._staff_user_entitlements($1::uuid)`, target))).toMatch(/forbidden/);
      await w.asUser(userId);
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._staff_entitlement_ledger($1::uuid)`, target))).toMatch(/forbidden/);
    }));

  it('a user sees their own stock and its history, never anyone else’s', () =>
    inWorld(async (w) => {
      const a = await w.lister();
      const b = await w.lister();
      await stock(w, a, {});
      await stock(w, a, { kind: 'refresh', days: null });
      await stock(w, b, {});
      const actor = await w.asUser(a);
      const mine = await listMyEntitlements(w.tx, actor);
      expect(mine.rows).toHaveLength(2);
      expect(mine.available).toBe(2);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements`)).n).toBe(2);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlement_ledger`)).n).toBe(0);
    }));

  it('a request role cannot write a row directly: no INSERT, UPDATE or DELETE grant, and not even a bare status change', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const eid = await stock(w, owner, {});
      await w.asUser(owner);
      const insert = await w.refusal(() => w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'listing_slot', 30, 'grant')`, owner));
      expect(insert).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`UPDATE entitlements SET status = 'consumed' WHERE id = $1::uuid`, eid))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`DELETE FROM entitlements WHERE id = $1::uuid`, eid))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`INSERT INTO entitlement_ledger (entitlement_id, event) VALUES ($1::uuid, 'granted')`, eid))).toMatch(/permission denied/);
      // the service role can write, but the status guard still refuses a bare status change
      await w.asService();
      expect(await w.refusal(() => w.rows(`UPDATE entitlements SET status = 'consumed' WHERE id = $1::uuid`, eid))).toMatch(/illegal_transition/);
    }));

  it('a user cannot run the internal helpers or the cron', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asUser(owner);
      expect(await w.refusal(() => w.rows(`SELECT public._expire_entitlements()`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`SELECT public._mint_order_entitlements($1::uuid, $1::uuid)`, owner))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`SELECT public._ent_log($1::uuid, 'granted', NULL, NULL, 'x')`, owner))).toMatch(/permission denied/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Expiry and the ledger
// ---------------------------------------------------------------------------------------------------------------------

d('expireDue and the ledger', () => {
  it('expires unspent stock past its valid_until, once, and leaves stock with no end and used stock alone', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const lapsed = await stock(w, owner, { validUntil: iso(-1) });
      const live = await stock(w, owner, { validUntil: iso(2) });
      const forever = await stock(w, owner, { validUntil: null });
      const used = await stock(w, owner, { status: 'consumed', validUntil: iso(-3) });
      await w.asService();
      expect(await expireDue(w.tx)).toEqual({ expired: 1 });
      expect((await row(w, lapsed)).status).toBe('expired');
      expect(await events(w, lapsed)).toEqual(['expired']);
      expect((await row(w, live)).status).toBe('available');
      expect((await row(w, forever)).status).toBe('available');
      expect((await row(w, used)).status).toBe('consumed');
      expect(await expireDue(w.tx)).toEqual({ expired: 0 });
    }));

  it('an expired row is terminal: it cannot be consumed or revived', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const lapsed = await stock(w, owner, { validUntil: iso(-1) });
      await w.asService();
      await expireDue(w.tx);
      const lid = await draft(w, owner);
      await w.asUser(owner);
      expect(await w.refusal(() => consumeListingSlot(w.tx, slotFor(lid, owner)))).toBe('listing_slot_unavailable');
      await w.asService();
      expect(await w.refusal(() => w.rows(`SELECT set_config('gezalink.transition', 'entitlement', true)`).then(() =>
        w.rows(`UPDATE entitlements SET status = 'available' WHERE id = $1::uuid`, lapsed)))).toMatch(/illegal_transition/);
    }));

  it('the ledger is append only: UPDATE, DELETE and TRUNCATE are refused, to the service role by its grants and to a superuser by the trigger', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const eid = await stock(w, owner, {});
      await w.asService();
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`); // asService is the superuser since S7.1
      await w.rows(`INSERT INTO entitlement_ledger (entitlement_id, event, note) VALUES ($1::uuid, 'granted', 'x')`, eid);
      // the service role was never granted UPDATE, DELETE or TRUNCATE ...
      expect(await w.refusal(() => w.rows(`UPDATE entitlement_ledger SET note = 'y'`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`DELETE FROM entitlement_ledger`))).toMatch(/permission denied/);
      expect(await w.refusal(() => w.rows(`INSERT INTO entitlement_ledger (entitlement_id, event) VALUES ($1::uuid, 'made_up')`, eid))).toMatch(/ck_entitlement_ledger_event/);
      // ... and the connecting superuser, who has every grant, is stopped by the trigger
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
      expect(await w.refusal(() => w.rows(`UPDATE entitlement_ledger SET note = 'y'`))).toMatch(/ledger_immutable/);
      expect(await w.refusal(() => w.rows(`DELETE FROM entitlement_ledger`))).toMatch(/ledger_immutable/);
      expect(await w.refusal(() => w.rows(`TRUNCATE entitlement_ledger`))).toMatch(/ledger_immutable/);
    }));

  it('a row must make sense: a boost has no category, a refresh has no duration, a slot needs one', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.asService();
      const insert = (kind: string, category: string | null, days: number | null) =>
        w.refusal(() =>
          w.rows(`INSERT INTO entitlements (user_id, kind, category, duration_days, source) VALUES ($1::uuid, $2::"EntitlementKind", $3::"ListingCategory", $4, 'grant')`, owner, kind, category, days));
      expect(await insert('boost_premium', 'land', 7)).toMatch(/ck_entitlements_shape/);
      expect(await insert('refresh', null, 7)).toMatch(/ck_entitlements_shape/);
      expect(await insert('listing_slot', null, null)).toMatch(/ck_entitlements_shape/);
      expect(await insert('listing_slot', null, 0)).toMatch(/ck_entitlements_shape/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// An order mints its stock, once
// ---------------------------------------------------------------------------------------------------------------------

interface Line { code: string; quantity?: number }

/** A `payment_submitted` order with priced lines, built as the service role (S4.2's tests do the same), and the ids of its items.
 *  R6.1: a line's price must be in force at the order's `created_at`, which is this transaction's `now()`, so the price starts at `now()` too. */
async function submittedOrder(w: World, buyer: string, lines: Line[], ref: string): Promise<{ orderId: string; itemIds: string[] }> {
  await w.asService();
  const o = await w.one<{ id: string }>(
    `INSERT INTO orders (user_id, reference, status, subtotal, vat_amount, total, expires_at)
     VALUES ($1::uuid, $2, 'payment_submitted', 1000, 150, 1150, now() + interval '1 day') RETURNING id`, buyer, ref);
  const itemIds: string[] = [];
  for (const line of lines) {
    const p = await w.one<{ id: string; kind: string }>(`SELECT id, kind::text FROM catalog_products WHERE code = $1`, line.code);
    const price = await w.one<{ id: string }>(`INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 100, now()) RETURNING id`, p.id);
    const item = await w.one<{ id: string }>(
      `INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount) VALUES ($1::uuid, $2::uuid, $3::"CatalogProductKind", $4, 100) RETURNING id`,
      o.id, price.id, p.kind, line.quantity ?? 1);
    itemIds.push(item.id);
  }
  await w.rows(`INSERT INTO payments (order_id, amount, status) VALUES ($1::uuid, 1150, 'pending')`, o.id);
  return { orderId: o.id, itemIds };
}

d('an order mints its stock', () => {
  it('confirming mints a slot per unit with the product’s category, purpose and duration, boosts, and refresh packs; a subscription mints nothing here', () =>
    inWorld(async (w) => {
      const [buyer, financeId] = [await w.lister(), await w.profile('finance')];
      // the subscription line starts a plan on confirmation (S4.6), and a plan is for an individual or an agency account
      await w.rows(`UPDATE profiles SET account_type = 'individual' WHERE id = $1::uuid`, buyer);
      const { orderId } = await submittedOrder(w, buyer, [
        { code: 'posting_fee_sale_commercial_90d', quantity: 2 },
        { code: 'boost_premium_14d' },
        { code: 'boost_featured_7d' },
        { code: 'boost_refresh_pack_5', quantity: 2 },
        { code: 'subscription_pro_monthly' },
      ], 'MNT222');
      const finance = await w.asUser(financeId);
      await confirmPayment(w.tx, finance, { order_id: orderId });

      await w.asService();
      const rows = await w.rows<{ kind: string; n: number; category: string | null; purpose: string | null; days: number | null; source: string; status: string; valid: Date | null }>(
        `SELECT kind::text, count(*)::int AS n, max(category::text) AS category, max(purpose::text) AS purpose, max(duration_days) AS days,
                min(source::text) AS source, min(status::text) AS status, max(valid_until) AS valid
           FROM entitlements WHERE user_id = $1::uuid GROUP BY kind ORDER BY kind::text`, buyer);
      expect(rows).toEqual([
        { kind: 'boost_featured', n: 1, category: null, purpose: null, days: 7, source: 'order', status: 'available', valid: null },
        { kind: 'boost_premium', n: 1, category: null, purpose: null, days: 14, source: 'order', status: 'available', valid: null },
        { kind: 'listing_slot', n: 2, category: 'commercial', purpose: 'sale', days: 90, source: 'order', status: 'available', valid: null },
        { kind: 'refresh', n: 10, category: null, purpose: null, days: null, source: 'order', status: 'available', valid: null },
      ]);
      const ledger = await w.rows<{ actor_id: string; note: string }>(
        `SELECT g.actor_id, g.note FROM entitlement_ledger g JOIN entitlements e ON e.id = g.entitlement_id WHERE e.user_id = $1::uuid`, buyer);
      expect(ledger).toHaveLength(14);
      expect(ledger.every((l) => l.actor_id === finance.id && l.note === 'order MNT222')).toBe(true);
      // the plan with TBD terms (decision Q1) starts, and gives no stock: the order itself minted nothing for it
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM subscriptions WHERE user_id = $1::uuid AND status = 'active'`, buyer)).n).toBe(1);
    }));

  it('is idempotent: a second confirm and a second mint add nothing (the guard first, UNIQUE (item, ordinal) behind it)', () =>
    inWorld(async (w) => {
      const [buyer, financeId] = [await w.lister(), await w.profile('finance')];
      const { orderId } = await submittedOrder(w, buyer, [{ code: 'posting_fee_rent_residential_30d', quantity: 3 }], 'DEM222');
      const finance = await w.asUser(financeId);
      await confirmPayment(w.tx, finance, { order_id: orderId });
      await fulfilOrder(w.tx, orderId); // already confirmed: swallowed, still one set of rows
      const count = async () => { await w.asService(); return (await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid`, buyer)).n; };
      expect(await count()).toBe(3);
      // the mint itself is closed to every request role; call it as the connecting superuser to prove UNIQUE (item, ordinal) holds on its own
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
      expect((await w.one<{ n: number }>(`SELECT public._mint_order_entitlements($1::uuid, $2::uuid) AS n`, orderId, finance.id)).n).toBe(0);
      expect(await count()).toBe(3);
    }));

  it('a rejected order mints nothing', () =>
    inWorld(async (w) => {
      const [buyer, financeId] = [await w.lister(), await w.profile('finance')];
      const { orderId } = await submittedOrder(w, buyer, [{ code: 'boost_premium_7d' }], 'RJT222');
      await w.asUser(financeId);
      await w.rows(`SELECT public._move_order($1::uuid, 'rejected'::"OrderStatus", 'unreadable_receipt', NULL)`, orderId);
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid`, buyer)).n).toBe(0);
    }));

  it('a refund takes back what is unspent and leaves what a listing already used', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const [buyer, financeId] = [await w.lister(), await w.profile('finance')];
      const { orderId } = await submittedOrder(w, buyer, [{ code: 'posting_fee_rent_residential_30d', quantity: 3 }], 'RFD222');
      const lid = await draft(w, buyer);
      const finance = await w.asUser(financeId);
      await confirmPayment(w.tx, finance, { order_id: orderId });
      await w.asUser(buyer);
      await consumeListingSlot(w.tx, slotFor(lid, buyer));
      await w.asUser(finance.id);
      await refundOrder(w.tx, finance, { order_id: orderId, note: 'duplicate payment' });
      await w.asService();
      const states = await w.rows<{ status: string; n: number }>(`SELECT status::text, count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid GROUP BY status ORDER BY status`, buyer);
      expect(states).toEqual([{ status: 'consumed', n: 1 }, { status: 'revoked', n: 2 }]);
      const revoked = await w.rows<{ event: string; note: string }>(`SELECT event, note FROM entitlement_ledger WHERE event = 'revoked'`);
      expect(revoked).toHaveLength(2);
      expect(revoked.every((r) => r.note === 'order refunded')).toBe(true);
    }));

  it('stock bought on an order is spent by the buyer through the listing path, source order', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const [buyer, financeId] = [await w.lister(), await w.profile('finance')];
      const { orderId } = await submittedOrder(w, buyer, [{ code: 'posting_fee_rent_residential_60d' }], 'SPND22');
      const lid = await draft(w, buyer);
      const finance = await w.asUser(financeId);
      await confirmPayment(w.tx, finance, { order_id: orderId });
      await w.asUser(buyer);
      expect(await consumeListingSlot(w.tx, slotFor(lid, buyer))).toMatchObject({ source: 'order', durationDays: 60 });
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// The status guard
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(!hasDb)('entitlement status guard (S0.4 assertTransitionGuarded)', () => {
  let tx: Tx;
  let owner: string;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      owner = await id(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T guard', 'user') RETURNING id`);
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  const rowIn = async (from: string) =>
    id(tx, `INSERT INTO entitlements (user_id, kind, duration_days, source, status) VALUES ($1::uuid, 'listing_slot', 30, 'grant', $2::"EntitlementStatus") RETURNING id`, [owner, from]);

  it.each([
    ['available', 'consumed'],
    ['available', 'expired'],
    ['available', 'revoked'],
    ['consumed', 'expired'],
    ['consumed', 'revoked'],
    // and the ways out of a terminal state, or back to available, that must not exist
    ['consumed', 'available'],
    ['expired', 'available'],
    ['expired', 'consumed'],
    ['revoked', 'available'],
    ['revoked', 'consumed'],
  ])('entitlement: %s -> %s', async (from, to) => {
    await assertTransitionGuarded(tx, 'entitlements', from, to, rowIn);
  });

  it('the graph is exactly the five edges, in enforce mode, with no way out of expired or revoked', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'entitlement' ORDER BY 1, 2`);
    expect(rows).toEqual([
      { f: 'available', t: 'consumed' },
      { f: 'available', t: 'expired' },
      { f: 'available', t: 'revoked' },
      { f: 'consumed', t: 'expired' },
      { f: 'consumed', t: 'revoked' },
    ]);
    const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'entitlement'`);
    expect(mode).toEqual([{ mode: 'enforce' }]);
  });
});
