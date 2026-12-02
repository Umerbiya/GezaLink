/**
 * S3.5: the wizard's autosave (`saveDraft`), the dashboard overview and the "my listings" search, as the real roles.
 */
import { describe, expect, it } from 'vitest';

import { getDashboardOverview } from '../dashboard';
import { listMyListings, saveDraft, updateListing } from '../service';
import { submitListing } from '../transitions';
import { hasDatabase, inWorld } from '../../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

d('saveDraft', () => {
  it('creates a draft from the three fields the row cannot exist without, then fills it in as it is typed', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const me = await w.lister();
      const actor = await w.asUser(me);
      const first = await saveDraft(w.tx, actor, { purpose: 'rent', property_type: 'apartment', sub_city_id: sub });
      expect(first).toMatchObject({ status: 'draft', owner_id: me, title: '', price: '0.00' });

      const next = await saveDraft(w.tx, actor, { id: first.id, title: 'Two be', price: 0, bedrooms: 2, has_parking: true, lat: 9.01, lng: 38.76 });
      expect(next).toMatchObject({ title: 'Two be', lat: '9.01', metadata: { bedrooms: 2, has_parking: true } });
      const done = await saveDraft(w.tx, actor, { id: first.id, title: 'Two bedroom apartment in Bole', price: 55000, description: 'd'.repeat(90) });
      expect(done).toMatchObject({ title: 'Two bedroom apartment in Bole', price: '55000.00' });

      await w.asService();
      expect((await w.one<{ a: string }>(`SELECT account_type::text AS a FROM profiles WHERE id = $1::uuid`, me)).a).toBe('individual');
    }));

  it('keeps the date it is available from, and refuses nonsense', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const actor = await w.asUser(await w.lister());
      const d = await saveDraft(w.tx, actor, { purpose: 'rent', property_type: 'house', sub_city_id: sub, available_from: '2027-01-15' });
      expect(d.available_from).toBe('2027-01-15');
      expect((await saveDraft(w.tx, actor, { id: d.id, available_from: null })).available_from).toBeNull();
      for (const bad of ['2027-13-45', 'soon', '2099-01-01']) {
        expect(await w.refusal(() => saveDraft(w.tx, actor, { id: d.id, available_from: bad })), bad).toBe('invalid_date');
      }
    }));

  it('needs purpose, type and sub-city for a first save, and refuses limits', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const actor = await w.asUser(await w.lister());
      expect(await w.refusal(() => saveDraft(w.tx, actor, { purpose: 'rent' }))).toBe('invalid_input');
      expect(await w.refusal(() => saveDraft(w.tx, actor, { purpose: 'rent', property_type: 'house', sub_city_id: sub, title: 'x'.repeat(201) }))).toBe('invalid_title');
      expect(await w.refusal(() => saveDraft(w.tx, actor, { purpose: 'rent', property_type: 'house', sub_city_id: sub, price: -1 }))).toBe('invalid_price');
      expect(await w.refusal(() => saveDraft(w.tx, actor, { purpose: 'rent', property_type: 'house', sub_city_id: crypto.randomUUID() }))).toBe('invalid_sub_city');
    }));

  it('still cannot be submitted until it is complete', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const actor = await w.asUser(await w.lister());
      const draft = await saveDraft(w.tx, actor, { purpose: 'rent', property_type: 'apartment', sub_city_id: sub, title: 'Short' });
      expect(await w.refusal(() => submitListing(w.tx, actor, { id: draft.id }))).toBe('incomplete_listing');
    }));

  it('edits only a draft or a rejected listing, and only the lister’s own', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const active = await w.listing(me, { status: 'active', photos: 3 });
      const rejected = await w.listing(me, { status: 'rejected' });
      const other = await w.lister();
      const theirs = await w.listing(other);
      const actor = await w.asUser(me);
      expect(await w.refusal(() => saveDraft(w.tx, actor, { id: active, title: 'Changed title here' }))).toBe('invalid_status');
      expect((await saveDraft(w.tx, actor, { id: rejected, title: 'A better title for it' })).title).toBe('A better title for it');
      expect(await w.refusal(() => saveDraft(w.tx, actor, { id: theirs, title: 'Taking over this' }))).toBe('not_found');
    }));

  it('refuses staff and a suspended user', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const staff = await w.profile('moderator');
      const sus = await w.lister({ status: 'suspended' });
      const input = { purpose: 'rent', property_type: 'house', sub_city_id: sub };
      expect(await w.refusal(async () => saveDraft(w.tx, await w.asUser(staff), input))).toBe('forbidden');
      expect(await w.refusal(async () => saveDraft(w.tx, await w.asUser(sus), input))).toBe('account_suspended');
    }));

  it('leaves a live listing to updateListing, which keeps the strict limits', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const live = await w.listing(me, { status: 'active', photos: 3 });
      const actor = await w.asUser(me);
      expect(await w.refusal(() => updateListing(w.tx, actor, { id: live, title: 'short' }))).toBe('invalid_title');
    }));
});

d('getDashboardOverview', () => {
  it('counts per status, lists what ends soon and what needs attention, and says what the account has', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const day = 86_400_000;
      await w.listing(me, { status: 'active', photos: 3, expiresAt: new Date(Date.now() + 3 * day).toISOString(), title: 'Ends in three days' });
      await w.listing(me, { status: 'active', photos: 3 });
      await w.listing(me, { status: 'paused', photos: 3, expiresAt: new Date(Date.now() + 30 * day).toISOString() });
      const rejected = await w.listing(me, { status: 'rejected', title: 'Needs a better photo set' });
      await w.rows(`UPDATE listings SET rejection_reason = 'poor_photos: blurry' WHERE id = $1::uuid`, rejected);
      await w.listing(me, { status: 'expired', publishedAt: true });
      const stale = await w.listing(me, { status: 'draft', title: 'An old draft here' });
      await w.rows(`UPDATE listings SET updated_at = now() - interval '5 days' WHERE id = $1::uuid`, stale);
      await w.listing(me, { status: 'draft' }); // fresh: not on the list
      const archived = await w.listing(me, { status: 'archived' });
      await w.rows(`UPDATE listings SET deleted_at = now() WHERE id = $1::uuid`, archived);
      const other = await w.lister();
      await w.listing(other, { status: 'active', photos: 3 });

      const out = await getDashboardOverview(w.tx, await w.asUser(me));
      expect(out.counts).toMatchObject({ active: 2, paused: 1, rejected: 1, expired: 1, draft: 2, archived: 0, pending_review: 0 });
      expect(out.total).toBe(7);
      expect(out.expiring_soon).toHaveLength(1);
      expect(out.expiring_soon[0]).toMatchObject({ title: 'Ends in three days', days_left: 3 });
      expect(out.attention.map((a) => a.kind)).toEqual(['changes_requested', 'expired', 'stale_draft']);
      expect(out.attention[0]).toMatchObject({ id: rejected, detail: 'poor_photos: blurry' });
      expect(out.account).toMatchObject({ phone_verified: true, account_type: null, agency_slug: null, trust_badges: ['phone_verified'] });
    }));

  it('reports a lister with no phone and no listings', () =>
    inWorld(async (w) => {
      const me = await w.lister({ phone: false });
      const out = await getDashboardOverview(w.tx, await w.asUser(me));
      expect(out.total).toBe(0);
      expect(out.account.phone_verified).toBe(false);
      expect(out.attention).toEqual([]);
    }));
});

d('listMyListings with a search', () => {
  it('matches the title, case-insensitively, and treats % and _ as text', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      await w.listing(me, { title: 'Bole apartment near the airport' });
      await w.listing(me, { title: 'Piassa shop 100% corner' });
      const actor = await w.asUser(me);
      const find = async (q: string) => (await listMyListings(w.tx, actor, { q, limit: 20, offset: 0 })).items.map((i) => i.title);
      expect(await find('BOLE')).toEqual(['Bole apartment near the airport']);
      expect(await find('100%')).toEqual(['Piassa shop 100% corner']);
      expect(await find('%')).toEqual(['Piassa shop 100% corner']);
      expect(await find('')).toHaveLength(2);
    }));
});
