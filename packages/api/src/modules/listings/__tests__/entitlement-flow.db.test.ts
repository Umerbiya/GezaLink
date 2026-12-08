/**
 * S4.3: the listing flow end to end through the real doors, with `billing_enforce` off and on (plan: "the listings flow is
 * re-tested with enforce on and off"). The doors are `submitListing`, `approveListing`, `rejectListing`, `renewListing` and
 * `removeListing` in `transitions.ts`, run as the lister and the moderator; the slot behind them is the entitlements table.
 *
 * Off (the free launch window): submit mints a `grant` slot and approval dates the listing by it. On: submit spends stock the
 * lister holds, and with none (S4.4) the door opens a posting-fee order instead of refusing: `posting-fee-flow.db.test.ts` covers that.
 * Here the catalog has nothing on sale (the seed is inactive, decision Q1), so there is nothing to open an order for and the answer is
 * `posting_fee_unavailable`. Either way a rejection hands the slot back as a credit and the resubmission spends it.
 */
import { describe, expect, it, vi } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { approveListing, rejectListing, removeListing, renewListing, submitListing } from '../transitions';

// dec-8 M6: every seeded flag row is off, and these tests are about what happens behind the billing gate (`flag-gate.db.test.ts` is the
// one that proves the gate). The evaluator is the only thing replaced; the permission checks and the database are real.
vi.mock('../../admin/flags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../admin/flags')>()),
  isEnabled: async () => true,
}));

const d = describe.skipIf(!hasDatabase);
const DAY = 86_400_000;

async function setBilling(w: World, enforce: boolean, days = 30): Promise<void> {
  await w.asService();
  await w.rows(
    `INSERT INTO system_configuration (id, billing_enforce, free_window_duration_days, created_at) VALUES (gen_random_uuid()::text, $1, $2, clock_timestamp())`,
    enforce, days,
  );
}

async function slot(w: World, user: string, o: { days?: number; source?: string; category?: string | null; purpose?: string | null } = {}): Promise<string> {
  await w.asService();
  return (
    await w.one<{ id: string }>(
      `INSERT INTO entitlements (user_id, kind, category, purpose, duration_days, source) VALUES ($1::uuid, 'listing_slot', $2::"ListingCategory", $3::"ListingPurpose", $4, $5::"EntitlementSource") RETURNING id`,
      user, o.category ?? null, o.purpose ?? null, o.days ?? 30, o.source ?? 'order',
    )
  ).id;
}

const expiresInDays = async (w: World, listingId: string): Promise<number> => {
  await w.asService();
  const r = await w.one<{ expires_at: Date | null }>(`SELECT expires_at FROM listings WHERE id = $1::uuid`, listingId);
  return Math.round(((r.expires_at as Date).getTime() - Date.now()) / DAY);
};

const slotRows = async (w: World, owner: string) => {
  await w.asService();
  return w.rows<{ source: string; status: string; duration_days: number }>(
    `SELECT source::text, status::text, duration_days FROM entitlements WHERE user_id = $1::uuid AND kind = 'listing_slot' ORDER BY created_at, id`, owner,
  );
};

/** A draft the lister can submit (three photos, a description). */
async function readyDraft(w: World, owner: string, o: Parameters<World['listing']>[1] = {}): Promise<string> {
  await w.asService();
  return w.listing(owner, { status: 'draft', photos: 3, ...o });
}

d('billing_enforce off (the free launch window)', () => {
  it('submit takes a free-window slot, approval dates the listing by its length, and a moderator and a lister each see the same slot', () =>
    inWorld(async (w) => {
      await setBilling(w, false, 45);
      const [owner, modId] = [await w.lister(), await w.profile('moderator')];
      const id = await readyDraft(w, owner);
      const lister = await w.asUser(owner);
      const submitted = await submitListing(w.tx, lister, { id });
      expect(submitted.status).toBe('pending_review');
      expect(await slotRows(w, owner)).toEqual([{ source: 'grant', status: 'consumed', duration_days: 45 }]);

      const mod = await w.asUser(modId);
      await approveListing(w.tx, mod, { id });
      expect(await expiresInDays(w, id)).toBe(45);
    }));

  it('reject hands the slot back as a credit; the resubmission spends it and approval uses its duration; no second free slot is minted', () =>
    inWorld(async (w) => {
      await setBilling(w, false, 30);
      const [owner, modId] = [await w.lister(), await w.profile('moderator')];
      const id = await readyDraft(w, owner);
      await submitListing(w.tx, await w.asUser(owner), { id });
      await rejectListing(w.tx, await w.asUser(modId), { id, reason_code: 'poor_photos' });
      expect(await slotRows(w, owner)).toEqual([
        { source: 'grant', status: 'revoked', duration_days: 30 },
        { source: 'credit', status: 'available', duration_days: 30 },
      ]);

      await setBilling(w, false, 90); // the free window changed meanwhile: the credit keeps the length it was given
      await submitListing(w.tx, await w.asUser(owner), { id });
      expect(await slotRows(w, owner)).toEqual([
        { source: 'grant', status: 'revoked', duration_days: 30 },
        { source: 'credit', status: 'consumed', duration_days: 30 },
      ]);
      await approveListing(w.tx, await w.asUser(modId), { id });
      expect(await expiresInDays(w, id)).toBe(30);
    }));

  it('stock the lister bought is spent before a free slot is minted', () =>
    inWorld(async (w) => {
      await setBilling(w, false);
      const owner = await w.lister();
      await slot(w, owner, { days: 90 });
      const id = await readyDraft(w, owner);
      await submitListing(w.tx, await w.asUser(owner), { id });
      expect(await slotRows(w, owner)).toEqual([{ source: 'order', status: 'consumed', duration_days: 90 }]);
    }));

  it('a listing that reached review without a slot (the S2.3 move) is still dated, by the free-window length', () =>
    inWorld(async (w) => {
      await setBilling(w, false, 21);
      const [owner, modId] = [await w.lister(), await w.profile('moderator')];
      await w.asService();
      const id = await w.listing(owner, { status: 'pending_review', photos: 3 });
      await approveListing(w.tx, await w.asUser(modId), { id });
      expect(await expiresInDays(w, id)).toBe(21);
      expect(await slotRows(w, owner)).toEqual([]);
    }));
});

d('billing_enforce on', () => {
  it('submit with no stock and nothing on sale is posting_fee_unavailable: the listing stays a draft, nothing is minted, and the transaction is still usable', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      const id = await readyDraft(w, owner);
      const lister = await w.asUser(owner);
      await expect(submitListing(w.tx, lister, { id, duration_days: 30 })).rejects.toMatchObject({ code: 'posting_fee_unavailable' });
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, id)).status).toBe('draft');
      expect(await slotRows(w, owner)).toEqual([]);
    }));

  it('submit spends the stock the lister holds, and approval dates the listing by that slot, not by the free-window setting', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const [owner, modId] = [await w.lister(), await w.profile('moderator')];
      await slot(w, owner, { days: 60, category: 'residential', purpose: 'rent' });
      const id = await readyDraft(w, owner);
      expect((await submitListing(w.tx, await w.asUser(owner), { id })).status).toBe('pending_review');
      expect(await slotRows(w, owner)).toEqual([{ source: 'order', status: 'consumed', duration_days: 60 }]);
      await approveListing(w.tx, await w.asUser(modId), { id });
      expect(await expiresInDays(w, id)).toBe(60);
    }));

  it('a slot of the wrong category is not spent: a commercial slot does not post a house', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      await slot(w, owner, { category: 'commercial' });
      const id = await readyDraft(w, owner, { type: 'house' });
      await expect(submitListing(w.tx, await w.asUser(owner), { id, duration_days: 30 })).rejects.toMatchObject({ code: 'posting_fee_unavailable' });
    }));

  it('reject credits, and the credit posts the listing again with billing still on', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const [owner, modId] = [await w.lister(), await w.profile('moderator')];
      await slot(w, owner, { days: 90 });
      const id = await readyDraft(w, owner);
      await submitListing(w.tx, await w.asUser(owner), { id });
      await rejectListing(w.tx, await w.asUser(modId), { id, reason_code: 'poor_photos' });
      expect(await slotRows(w, owner)).toEqual([
        { source: 'order', status: 'revoked', duration_days: 90 },
        { source: 'credit', status: 'available', duration_days: 90 },
      ]);
      expect((await submitListing(w.tx, await w.asUser(owner), { id })).status).toBe('pending_review');
      await approveListing(w.tx, await w.asUser(modId), { id });
      expect(await expiresInDays(w, id)).toBe(90);
    }));

  it('a take-down is not refunded: removing a live listing gives no credit back', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const [owner, modId] = [await w.lister(), await w.profile('moderator')];
      await slot(w, owner, { days: 30 });
      const id = await readyDraft(w, owner);
      await submitListing(w.tx, await w.asUser(owner), { id });
      await approveListing(w.tx, await w.asUser(modId), { id });
      await removeListing(w.tx, await w.asUser(modId), { id, reason: 'Misleading photos.' });
      expect(await slotRows(w, owner)).toEqual([{ source: 'order', status: 'consumed', duration_days: 30 }]);
    }));

  it('renewing an expired listing spends a new slot, closes the old one, and dates the listing by the new one', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      await w.asService();
      const id = await w.listing(owner, { status: 'expired', photos: 3 });
      // the slot it ran on
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at) VALUES ($1::uuid, 'listing_slot', 30, 'order', 'consumed', $2::uuid, now() - interval '40 days')`, owner, id);
      await slot(w, owner, { days: 90 });
      const result = await renewListing(w.tx, await w.asUser(owner), { id });
      expect(result.status).toBe('active'); // unchanged since review: straight back to active
      expect(await expiresInDays(w, id)).toBe(90);
      expect(await slotRows(w, owner)).toEqual([
        { source: 'order', status: 'expired', duration_days: 30 },
        { source: 'order', status: 'consumed', duration_days: 90 },
      ]);
    }));

  it('renewing with no stock and nothing on sale is posting_fee_unavailable and leaves the listing expired, with its old slot untouched', () =>
    inWorld(async (w) => {
      await setBilling(w, true);
      const owner = await w.lister();
      await w.asService();
      const id = await w.listing(owner, { status: 'expired', photos: 3 });
      await w.rows(`INSERT INTO entitlements (user_id, kind, duration_days, source, status, consumed_by_listing_id, consumed_at) VALUES ($1::uuid, 'listing_slot', 30, 'order', 'consumed', $2::uuid, now() - interval '40 days')`, owner, id);
      await expect(renewListing(w.tx, await w.asUser(owner), { id, duration_days: 30 })).rejects.toMatchObject({ code: 'posting_fee_unavailable' });
      expect(await slotRows(w, owner)).toEqual([{ source: 'order', status: 'consumed', duration_days: 30 }]);
    }));
});

d('turning billing on does not touch a live listing (spec §6)', () => {
  it('a listing approved in the free window keeps its date and its slot when billing is switched on', () =>
    inWorld(async (w) => {
      await setBilling(w, false, 30);
      const [owner, modId] = [await w.lister(), await w.profile('moderator')];
      const id = await readyDraft(w, owner);
      await submitListing(w.tx, await w.asUser(owner), { id });
      await approveListing(w.tx, await w.asUser(modId), { id });
      const before = await expiresInDays(w, id);
      await setBilling(w, true);
      expect(await expiresInDays(w, id)).toBe(before);
      expect(await slotRows(w, owner)).toEqual([{ source: 'grant', status: 'consumed', duration_days: 30 }]);
    }));
});
