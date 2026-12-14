/**
 * S3.1: create, edit, the revision loop, price history, media and the "my listings" read, against a real database as the
 * real roles (see harness.ts).
 */
import { describe, expect, it } from 'vitest';

import { addMedia, deleteMedia, listMedia, MAX_PHOTO_BYTES, requestVideoSlot, setMediaOrder, setPrimaryMedia, type MediaStorageDeps } from '../media';
import { approveRevision, rejectRevision, withdrawRevision } from '../revisions';
import { createListing, getListing, listMyListings, saveDraft, updateListing } from '../service';
import { isDomainError } from '../../../core/errors';
import { archiveListing, markClosed, removeListing } from '../transitions';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';

/** A bucket in which every photo is 1 KiB: `addMedia` measures the stored object (R2.3), and no R2 exists in a test run. */
const stored: MediaStorageDeps = { objectSize: async () => 1024, deleteObjects: async () => {} };

const d = describe.skipIf(!hasDatabase);

const base = (sub: string) => ({
  title: 'A two bedroom apartment', price: 50000, property_type: 'apartment', purpose: 'rent', sub_city_id: sub,
});

d('createListing', () => {
  it('creates a draft with its metadata and makes a first-time lister an individual', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const me = await w.lister();
      expect((await w.one<{ a: string | null }>(`SELECT account_type::text AS a FROM profiles WHERE id = $1::uuid`, me)).a).toBeNull();
      const actor = await w.asUser(me);
      const out = await createListing(w.tx, actor, { ...base(sub), bedrooms: 2, area_sqm: 85.5, has_parking: true, nearby_schools: ['Bole Primary'], description: '  Sunny.  ', neighborhood: ' ' });
      expect(out).toMatchObject({ status: 'draft', owner_id: me, price: '50000.00', description: 'Sunny.', neighborhood: null, published_at: null });
      expect(out.metadata).toMatchObject({ bedrooms: 2, area_sqm: '85.50', has_parking: true, nearby_schools: ['Bole Primary'] });
      await w.asService();
      expect((await w.one<{ a: string }>(`SELECT account_type::text AS a FROM profiles WHERE id = $1::uuid`, me)).a).toBe('individual');
    }));

  it('keeps the account type of an agency', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const me = await w.lister();
      await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, me);
      await createListing(w.tx, await w.asUser(me), base(sub));
      await w.asService();
      expect((await w.one<{ a: string }>(`SELECT account_type::text AS a FROM profiles WHERE id = $1::uuid`, me)).a).toBe('agency');
    }));

  it.each([['moderator'], ['admin'], ['finance']] as const)('refuses staff (%s): staff cannot list', (role) =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const staff = await w.profile(role);
      expect(await w.refusal(async () => createListing(w.tx, await w.asUser(staff), base(sub)))).toBe('forbidden');
    }));

  it('refuses a suspended user with account_suspended', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const me = await w.lister({ status: 'suspended' });
      expect(await w.refusal(async () => createListing(w.tx, await w.asUser(me), base(sub)))).toBe('account_suspended');
    }));

  it('keeps the codes the RPCs always raised', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const actor = await w.asUser(await w.lister());
      const try_ = (patch: object) => w.refusal(() => createListing(w.tx, actor, { ...base(sub), ...patch }));
      expect(await try_({ title: 'too short' })).toBe('invalid_title');
      expect(await try_({ price: 0 })).toBe('invalid_price');
      expect(await try_({ price: -5 })).toBe('invalid_price');
      expect(await try_({ sub_city_id: '00000000-0000-4000-8000-000000000999' })).toBe('invalid_sub_city');
      expect(await try_({ lat: 91 })).toBe('invalid_coordinates');
      expect(await try_({ lng: -181 })).toBe('invalid_coordinates');
    }));
});

d('updateListing', () => {
  it('a draft is edited freely, including price, purpose and location, and leaves no price history', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      const actor = await w.asUser(me);
      const out = await updateListing(w.tx, actor, { id, price: 999999, purpose: 'sale', property_type: 'house', bedrooms: 5, title: 'A much better title for it' });
      expect(out).toMatchObject({ price: '999999.00', purpose: 'sale', property_type: 'house', title: 'A much better title for it', pending_revision: null });
      expect(out.metadata?.bedrooms).toBe(5);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_price_history WHERE listing_id = $1::uuid`, id)).toHaveLength(0);
    }));

  it('a live listing: a minor edit applies at once; a price change within 30 % too, with one history row', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', price: 100000 });
      const actor = await w.asUser(me);
      const out = await updateListing(w.tx, actor, { id, description: 'Reworded and longer. '.repeat(10), is_negotiable: true, price: 85000, has_elevator: true });
      expect(out).toMatchObject({ price: '85000.00', is_negotiable: true, pending_revision: null, status: 'active' });
      expect(out.metadata?.has_elevator).toBe(true);
      await w.asService();
      const hist = await w.rows<{ old_price: string; new_price: string; changed_by: string }>(`SELECT old_price::text, new_price::text, changed_by FROM listing_price_history WHERE listing_id = $1::uuid`, id);
      expect(hist).toEqual([{ old_price: '100000.00', new_price: '85000.00', changed_by: me }]);
    }));

  it('a live listing: a material change waits as a revision, and the listing keeps its approved content', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', price: 100000 });
      const actor = await w.asUser(me);
      const out = await updateListing(w.tx, actor, { id, price: 200000, purpose: 'sale', description: 'Only this wording applies right away. '.repeat(5) });
      expect(out.price).toBe('100000.00');
      expect(out.purpose).toBe('rent');
      expect(out.description).toContain('Only this wording');
      expect(out.status).toBe('active');
      expect(out.pending_revision).toMatchObject({ reasons: ['price_change', 'purpose'], changes: { listing: { price: 200000, purpose: 'sale' } } });
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_price_history WHERE listing_id = $1::uuid`, id)).toHaveLength(0);
      // and seekers still see the old version
      expect((await w.one<{ price: string; purpose: string }>(`SELECT price::text, purpose::text FROM mobile_listings WHERE id = $1::uuid`, id))).toEqual({ price: '100000.00', purpose: 'rent' });
    }));

  it('a second material edit is merged into the one pending revision; there is never more than one', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', price: 100000 });
      const actor = await w.asUser(me);
      const first = await updateListing(w.tx, actor, { id, price: 200000 });
      const second = await updateListing(w.tx, actor, { id, property_type: 'house' });
      expect(second.pending_revision?.id).not.toBe(first.pending_revision?.id);
      expect(second.pending_revision).toMatchObject({ reasons: ['price_change', 'property_type'], changes: { listing: { price: 200000, property_type: 'house' } } });
      await w.asService();
      const rows = await w.rows<{ status: string }>(`SELECT status::text FROM listing_revisions WHERE listing_id = $1::uuid ORDER BY created_at, id`, id);
      expect(rows.map((r) => r.status).sort()).toEqual(['pending', 'withdrawn']);
    }));

  it('editing a waiting field back within the threshold drops it, and the revision goes away when nothing is left', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', price: 100000 });
      const actor = await w.asUser(me);
      await updateListing(w.tx, actor, { id, price: 200000 });
      const back = await updateListing(w.tx, actor, { id, price: 105000 });
      expect(back.pending_revision).toBeNull();
      expect(back.price).toBe('105000.00');
    }));

  it('under_offer is live too; paused and expired edit freely', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const offer = await w.listing(me, { status: 'under_offer', price: 100000 });
      const paused = await w.listing(me, { status: 'paused', price: 100000 });
      const expired = await w.listing(me, { status: 'expired', price: 100000 });
      const actor = await w.asUser(me);
      expect((await updateListing(w.tx, actor, { id: offer, price: 300000 })).pending_revision).not.toBeNull();
      expect((await updateListing(w.tx, actor, { id: paused, price: 300000 })).price).toBe('300000.00');
      expect((await updateListing(w.tx, actor, { id: expired, purpose: 'sale' })).purpose).toBe('sale');
    }));

  it('refuses: a stranger (not_found), staff (forbidden), a terminal or payment-pending listing (invalid_status), an empty edit, bad values', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const stranger = await w.lister();
      const mod = await w.profile('moderator');
      const live = await w.listing(me, { status: 'active' });
      const sold = await w.listing(me, { status: 'sold' });
      const paying = await w.listing(me, { status: 'pending_payment' });
      const edit = (who: Awaited<ReturnType<World['asUser']>>, id: string, patch: object = { title: 'A new title for the listing' }) =>
        w.refusal(() => updateListing(w.tx, who, { id, ...patch }));
      const owner = await w.asUser(me);
      expect(await edit(owner, sold)).toBe('invalid_status');
      expect(await edit(owner, paying)).toBe('invalid_status');
      expect(await edit(owner, live, {})).toBe('invalid_input');
      expect(await edit(owner, live, { title: 'short' })).toBe('invalid_title');
      expect(await edit(owner, live, { price: -1 })).toBe('invalid_price');
      expect(await edit(owner, live, { sub_city_id: '00000000-0000-4000-8000-000000000999' })).toBe('invalid_sub_city');
      expect(await edit(await w.asUser(stranger), live)).toBe('not_found');
      expect(await edit(await w.asUser(mod), live)).toBe('forbidden');
    }));

  it('a suspended lister cannot edit (account_suspended) but can still read their listing', () =>
    inWorld(async (w) => {
      const me = await w.lister({ status: 'suspended' });
      const id = await w.listing(me, { status: 'draft' });
      const actor = await w.asUser(me);
      expect(await w.refusal(() => updateListing(w.tx, actor, { id, title: 'A new title for the listing' }))).toBe('account_suspended');
      expect((await getListing(w.tx, actor, { id })).id).toBe(id);
    }));
});

d('updateListing: the text policy on a live edit (dec-13 R3.4, DEC-2)', () => {
  const openSpotChecks = async (w: World, id: string) => {
    await w.asService();
    return w.rows<{ trigger: string }>(
      `SELECT c.trigger FROM listing_spot_checks s
         JOIN LATERAL (SELECT DISTINCT trigger FROM listing_moderation_checks WHERE listing_id = s.listing_id AND run_id = s.run_id) c ON true
        WHERE s.listing_id = $1::uuid AND s.reviewed_at IS NULL`, id);
  };

  it('a phone number takes the warn path: the wording is written and one live_edit spot check is queued, never a second', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active' });
      const actor = await w.asUser(me);
      const out = await updateListing(w.tx, actor, { id, description: 'Sunny flat near the park. Call 0911 234 567 any time. '.repeat(2) });
      expect(out.status).toBe('active');
      expect(out.description).toContain('0911 234 567');
      expect(await openSpotChecks(w, id)).toEqual([{ trigger: 'live_edit' }]);

      const again = await w.asUser(me);
      await updateListing(w.tx, again, { id, description: 'Still sunny. Ring 0922 111 222 or write to me. '.repeat(2) });
      expect(await openSpotChecks(w, id)).toHaveLength(1);
    }));

  it('a banned term is refused with the fields and the contact-free text, and nothing is written', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', description: 'The original wording of the listing. '.repeat(3) });
      const actor = await w.asUser(me);
      let caught: unknown;
      try {
        await updateListing(w.tx, actor, { id, title: 'Two bedrooms, western union deposit', description: 'Call 0911 234 567 for the flat. '.repeat(2), price: 90000 });
      } catch (e) {
        caught = e;
      }
      expect(isDomainError(caught) && caught.code).toBe('text_policy_violation');
      const data = (caught as { data: { fields: string[]; stripped: Record<string, string> } }).data;
      expect(data.fields).toEqual(['title']);
      expect(data.stripped.description).not.toMatch(/0911/);

      await w.asService();
      const row = await w.one<{ title: string; description: string; price: string }>(`SELECT title, description, price::text FROM listings WHERE id = $1::uuid`, id);
      expect(row).toEqual({ title: 'A two bedroom apartment in Bole', description: 'The original wording of the listing. '.repeat(3), price: '100000.00' });
      expect(await openSpotChecks(w, id)).toHaveLength(0);
      expect(await w.rows(`SELECT 1 FROM listing_moderation_checks WHERE listing_id = $1::uuid AND trigger = 'live_edit'`, id)).toHaveLength(0);
    }));

  it('a clean wording change applies with no spot check, and wording the edit leaves alone is not judged again', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const withPhone = 'An old description that already says call 0911 234 567. '.repeat(2);
      const id = await w.listing(me, { status: 'under_offer', description: withPhone });
      const actor = await w.asUser(me);
      const out = await updateListing(w.tx, actor, { id, title: 'A bright two bedroom apartment in Bole' });
      expect(out.title).toBe('A bright two bedroom apartment in Bole');
      // the description is sent back as it was: it keeps its number and nobody is asked to look
      await updateListing(w.tx, actor, { id, description: withPhone, price: 95000 });
      expect(await openSpotChecks(w, id)).toHaveLength(0);

      const clean = await updateListing(w.tx, actor, { id, description: 'Reworded with no contact details at all. '.repeat(3) });
      expect(clean.description).toContain('Reworded');
      expect(await openSpotChecks(w, id)).toHaveLength(0);
    }));

  it('a listing that is not live is edited as before, and saveDraft cannot write live wording', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const paused = await w.listing(me, { status: 'paused' });
      const live = await w.listing(me, { status: 'active' });
      const actor = await w.asUser(me);
      expect((await updateListing(w.tx, actor, { id: paused, description: 'Call 0911 234 567 now. '.repeat(3) })).description).toContain('0911');
      expect(await w.refusal(() => saveDraft(w.tx, actor, { id: live, description: 'Call 0911 234 567 now. '.repeat(3) }))).toBe('invalid_status');
      expect(await openSpotChecks(w, paused)).toHaveLength(0);
      expect(await openSpotChecks(w, live)).toHaveLength(0);
    }));

  it('the door is the lister\'s own: another account cannot queue a spot check on the listing', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active' });
      const other = await w.lister();
      await w.asUser(other);
      expect(await w.refusal(() => w.tx.$queryRaw`SELECT public._request_live_edit_spot_check(${id}::uuid, gen_random_uuid())`)).toMatch(/forbidden/);
    }));
});

d('price history (R4): every writer, and only prices the market saw', () => {
  it('a bare UPDATE by the service role is recorded too; the same price is not; a never-published listing is not', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const live = await w.listing(me, { status: 'active', price: 100000 });
      const rejected = await w.listing(me, { status: 'rejected', price: 100000, publishedAt: false });
      const expired = await w.listing(me, { status: 'rejected', price: 100000, publishedAt: true });
      await w.rows(`UPDATE listings SET price = 90000 WHERE id = $1::uuid`, live);
      await w.rows(`UPDATE listings SET price = 90000 WHERE id = $1::uuid`, live);
      await w.rows(`UPDATE listings SET price = 50000 WHERE id = $1::uuid`, rejected);
      await w.rows(`UPDATE listings SET price = 50000 WHERE id = $1::uuid`, expired);
      const hist = (id: string) => w.rows<{ old_price: string; new_price: string; changed_by: string | null }>(
        `SELECT old_price::text, new_price::text, changed_by FROM listing_price_history WHERE listing_id = $1::uuid`, id);
      expect(await hist(live)).toEqual([{ old_price: '100000.00', new_price: '90000.00', changed_by: null }]);
      expect(await hist(rejected)).toEqual([]);
      expect(await hist(expired)).toHaveLength(1);
    }));

  it('the legacy owner_update_listing RPC writes exactly one row (the trigger), not two', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', price: 100000 });
      await w.asUser(me);
      await w.rows(
        `SELECT public.owner_update_listing($1::uuid, 'A two bedroom apartment in Bole', 'desc', 80000::numeric, 'apartment', 'rent', $2::uuid)`,
        id, await (async () => { await w.asService(); const s = await w.subCity(); await w.asUser(me); return s; })(),
      );
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_price_history WHERE listing_id = $1::uuid`, id)).toHaveLength(1);
    }));

  it('a decrease of 5 % or more shows the price_reduced badge, a smaller one or an increase does not', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const cut = await w.listing(me, { status: 'active', price: 100000 });
      const nudge = await w.listing(me, { status: 'active', price: 100000 });
      const raise = await w.listing(me, { status: 'active', price: 100000 });
      await w.rows(`UPDATE listings SET price = 90000 WHERE id = $1::uuid`, cut);
      await w.rows(`UPDATE listings SET price = 97000 WHERE id = $1::uuid`, nudge);
      await w.rows(`UPDATE listings SET price = 130000 WHERE id = $1::uuid`, raise);
      const badges = async (id: string) => (await w.one<{ b: string[] }>(`SELECT listing_badges AS b FROM mobile_listings WHERE id = $1::uuid`, id)).b;
      expect(await badges(cut)).toContain('price_reduced');
      expect(await badges(nudge)).not.toContain('price_reduced');
      expect(await badges(raise)).not.toContain('price_reduced');
    }));
});

d('revisions: apply, reject, withdraw', () => {
  async function pendingOn(w: World, patch: object = { price: 200000 }) {
    const me = await w.lister();
    const modId = await w.profile('moderator');
    const id = await w.listing(me, { status: 'active', price: 100000 });
    const owner = await w.asUser(me);
    const out = await updateListing(w.tx, owner, { id, ...patch });
    return { me, modId, id, revision: out.pending_revision!.id, owner };
  }

  it('apply: the waiting fields are written, the price change is recorded, the content counts as reviewed, the revision is applied', () =>
    inWorld(async (w) => {
      const { id, revision, modId } = await pendingOn(w, { price: 200000, property_type: 'house' });
      const mod = await w.asUser(modId);
      await approveRevision(w.tx, mod, { id: revision });
      const after = await getListing(w.tx, mod, { id });
      expect(after).toMatchObject({ price: '200000.00', property_type: 'house', pending_revision: null, status: 'active' });
      await w.asService();
      const rev = await w.one<{ status: string; reviewed_by: string; reviewed_at: Date }>(`SELECT status::text, reviewed_by, reviewed_at FROM listing_revisions WHERE id = $1::uuid`, revision);
      expect(rev).toMatchObject({ status: 'applied', reviewed_by: modId });
      expect(rev.reviewed_at).toBeTruthy();
      expect(await w.rows(`SELECT 1 FROM listing_price_history WHERE listing_id = $1::uuid AND new_price = 200000`, id)).toHaveLength(1);
      expect((await w.one<{ same: boolean }>(`SELECT reviewed_hash = public._listing_content_hash(l) AS same FROM listings l WHERE id = $1::uuid`, id)).same).toBe(true);
    }));

  it('reject: the listing keeps what it had, and the reason is kept on the revision', () =>
    inWorld(async (w) => {
      const { id, revision, modId } = await pendingOn(w);
      const mod = await w.asUser(modId);
      await rejectRevision(w.tx, mod, { id: revision, reason_code: 'misleading_price', note: 'Not the market price.' });
      expect((await getListing(w.tx, mod, { id })).price).toBe('100000.00');
      await w.asService();
      expect(await w.one(`SELECT status::text, reason_code, note FROM listing_revisions WHERE id = $1::uuid`, revision)).toEqual({ status: 'rejected', reason_code: 'misleading_price', note: 'Not the market price.' });
    }));

  it('withdraw: the lister takes it back; a stranger cannot see it; a moderator has no listing.update', () =>
    inWorld(async (w) => {
      const { me, modId, revision } = await pendingOn(w);
      await w.asService();
      const stranger = await w.lister();
      expect(await w.refusal(async () => withdrawRevision(w.tx, await w.asUser(stranger), { id: revision }))).toBe('revision_not_found');
      expect(await w.refusal(async () => withdrawRevision(w.tx, await w.asUser(modId), { id: revision }))).toBe('forbidden');
      await withdrawRevision(w.tx, await w.asUser(me), { id: revision });
      await w.asService();
      expect((await w.one<{ s: string }>(`SELECT status::text AS s FROM listing_revisions WHERE id = $1::uuid`, revision)).s).toBe('withdrawn');
    }));

  it('only a moderator or admin can apply or reject; the lister is forbidden', () =>
    inWorld(async (w) => {
      const { me, revision } = await pendingOn(w);
      const owner = await w.asUser(me);
      expect(await w.refusal(() => approveRevision(w.tx, owner, { id: revision }))).toBe('forbidden');
      expect(await w.refusal(() => rejectRevision(w.tx, owner, { id: revision, reason_code: 'other', note: 'x' }))).toBe('forbidden');
    }));

  it('a reviewed revision cannot be reviewed again, and a rejection needs a valid reason', () =>
    inWorld(async (w) => {
      const { revision, modId } = await pendingOn(w);
      const mod = await w.asUser(modId);
      expect(await w.refusal(() => rejectRevision(w.tx, mod, { id: revision, reason_code: 'nope' }))).toBe('invalid_reason');
      expect(await w.refusal(() => rejectRevision(w.tx, mod, { id: revision, reason_code: 'other' }))).toBe('reason_required');
      await approveRevision(w.tx, mod, { id: revision });
      expect(await w.refusal(() => approveRevision(w.tx, mod, { id: revision }))).toBe('revision_not_pending');
      expect(await w.refusal(() => rejectRevision(w.tx, mod, { id: revision, reason_code: 'poor_photos' }))).toBe('revision_not_pending');
    }));

  it('closing, archiving or removing the listing withdraws its pending edit', () =>
    inWorld(async (w) => {
      for (const door of ['close', 'archive', 'remove'] as const) {
        const { me, modId, id, revision } = await pendingOn(w);
        if (door === 'close') await markClosed(w.tx, await w.asUser(me), { id, outcome: 'rented' });
        if (door === 'archive') await archiveListing(w.tx, await w.asUser(me), { id });
        if (door === 'remove') await removeListing(w.tx, await w.asUser(modId), { id, reason: 'Fraud.' });
        await w.asService();
        expect((await w.one<{ s: string }>(`SELECT status::text AS s FROM listing_revisions WHERE id = $1::uuid`, revision)).s, door).toBe('withdrawn');
      }
    }));

  it('the database allows one pending revision per listing', () =>
    inWorld(async (w) => {
      const { id, me } = await pendingOn(w);
      await w.asService();
      const msg = await w.refusal(() => w.rows(`INSERT INTO listing_revisions (listing_id, requested_by, changes, reasons) VALUES ($1::uuid, $2::uuid, '{}', ARRAY['price_change'])`, id, me));
      expect(msg).toMatch(/listing_revisions_one_pending_key|duplicate key/);
    }));
});

d('media', () => {
  const key = (id: string, n = 'a') => `listings/${id}/${n}.webp`;

  it('adds photos: the first becomes the cover, order follows insertion, the cover can be moved', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      const actor = await w.asUser(me);
      const a = await addMedia(w.tx, actor, { listing_id: id, storage_url: key(id, 'a') }, stored);
      const b = await addMedia(w.tx, actor, { listing_id: id, storage_url: key(id, 'b') }, stored);
      expect([a.is_primary, b.is_primary, a.sort_order, b.sort_order]).toEqual([true, false, 0, 1]);
      const c = await addMedia(w.tx, actor, { listing_id: id, storage_url: key(id, 'c'), is_primary: true }, stored);
      expect(c.is_primary).toBe(true);
      const list = await listMedia(w.tx, actor, { listing_id: id });
      expect(list.map((m) => m.is_primary)).toEqual([true, false, false]);
      const moved = await setPrimaryMedia(w.tx, actor, { listing_id: id, media_id: a.id });
      expect(moved.find((m) => m.is_primary)?.id).toBe(a.id);
    }));

  it('orders photos, and refuses an id that is not one of this listing\'s photos', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      const other = await w.listing(me, { status: 'draft', photos: 1 });
      const actor = await w.asUser(me);
      const a = await addMedia(w.tx, actor, { listing_id: id, storage_url: key(id, 'a') }, stored);
      const b = await addMedia(w.tx, actor, { listing_id: id, storage_url: key(id, 'b') }, stored);
      const out = await setMediaOrder(w.tx, actor, { listing_id: id, ids: [b.id, a.id] });
      const sorted = [...out].sort((x, y) => x.sort_order - y.sort_order).map((m) => m.id);
      expect(sorted).toEqual([b.id, a.id]);
      const foreign = (await w.asService(), await w.one<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid`, other)).id;
      await w.asUser(me);
      expect(await w.refusal(() => setMediaOrder(w.tx, actor, { listing_id: id, ids: [foreign] }))).toBe('media_not_found');
      expect(await w.refusal(() => setMediaOrder(w.tx, actor, { listing_id: id, ids: [a.id, a.id] }))).toBe('media_not_found');
    }));

  it('measures the stored photo: over the cap is refused and deleted, an unreadable size is refused and kept, a normal one records its size (R2.3)', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      const actor = await w.asUser(me);
      const deleted: string[] = [];
      const bucket = (size: number | null): MediaStorageDeps => ({
        objectSize: async () => size,
        deleteObjects: async (keys) => {
          deleted.push(...keys);
        },
      });
      const k = key(id, 'big');
      const add = (size: number | null) => w.refusal(() => addMedia(w.tx, actor, { listing_id: id, storage_url: k }, bucket(size)));

      expect(await add(MAX_PHOTO_BYTES + 1)).toBe('file_too_large');
      expect(deleted).toEqual([k]);
      deleted.length = 0;
      expect(await add(null)).toBe('invalid_media_key');
      expect(deleted).toEqual([]);
      expect(await listMedia(w.tx, actor, { listing_id: id })).toHaveLength(0);

      await addMedia(w.tx, actor, { listing_id: id, storage_url: k }, bucket(MAX_PHOTO_BYTES));
      await w.asService();
      expect((await w.one<{ size_bytes: number }>(`SELECT size_bytes FROM listing_media WHERE listing_id = $1::uuid`, id)).size_bytes).toBe(MAX_PHOTO_BYTES);
    }));

  it('refuses a key outside the listing\'s own prefix, and a 21st photo', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft', photos: 20 });
      const actor = await w.asUser(me);
      const add = (storage_url: string) => w.refusal(() => addMedia(w.tx, actor, { listing_id: id, storage_url }));
      expect(await add('listings/00000000-0000-4000-8000-000000000001/x.webp')).toBe('invalid_media_key');
      expect(await add(`listings/${id}/../other/x.webp`)).toBe('invalid_media_key');
      expect(await add('https://evil.example/x.webp')).toBe('invalid_media_key');
      expect(await add(key(id, 'z'))).toBe('too_many_photos');
    }));

  it('deleting the cover promotes the next photo; deleting what is not this listing\'s is media_not_found', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      const other = await w.listing(me, { status: 'draft' });
      const otherMedia = await w.photo(other, me);
      const actor = await w.asUser(me);
      const a = await addMedia(w.tx, actor, { listing_id: id, storage_url: key(id, 'a') }, stored);
      const b = await addMedia(w.tx, actor, { listing_id: id, storage_url: key(id, 'b') }, stored);
      expect(await w.refusal(() => deleteMedia(w.tx, actor, { listing_id: id, media_id: otherMedia }))).toBe('media_not_found');
      await deleteMedia(w.tx, actor, { listing_id: id, media_id: a.id });
      const left = await listMedia(w.tx, actor, { listing_id: id });
      expect(left.map((m) => [m.id, m.is_primary])).toEqual([[b.id, true]]);
    }));

  it('a stranger, staff and a terminal listing are refused; a suspended lister too', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const susp = await w.lister({ status: 'suspended' });
      const stranger = await w.lister();
      const mod = await w.profile('moderator');
      const id = await w.listing(me, { status: 'draft' });
      const sold = await w.listing(me, { status: 'sold' });
      const mine = await w.listing(susp, { status: 'draft' });
      const add = (who: Awaited<ReturnType<World['asUser']>>, lid: string) => w.refusal(() => addMedia(w.tx, who, { listing_id: lid, storage_url: key(lid) }));
      expect(await add(await w.asUser(stranger), id)).toBe('not_found');
      expect(await add(await w.asUser(mod), id)).toBe('forbidden');
      expect(await add(await w.asUser(me), sold)).toBe('invalid_status');
      expect(await add(await w.asUser(susp), mine)).toBe('account_suspended');
    }));

  it('the video slot: one per listing, mp4 or webm, 50 MB at most', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      const actor = await w.asUser(me);
      const req = (content_type: string, size_bytes: number) => w.refusal(() => requestVideoSlot(w.tx, actor, { listing_id: id, content_type, size_bytes }));
      expect(await req('video/quicktime', 1000)).toBe('unsupported_format');
      expect(await req('video/mp4', 0)).toBe('file_too_large');
      expect(await req('video/mp4', 50 * 1024 * 1024 + 1)).toBe('file_too_large');
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, content_type: 'video/mp4', size_bytes: 1_000_000 });
      expect(slot.object_key).toMatch(new RegExp(`^videos/${id}/\\d+-[0-9a-f]{8}\\.mp4$`));
      expect(await req('video/webm', 1000)).toBe('video_already_exists');
      const list = await listMedia(w.tx, actor, { listing_id: id });
      expect(list).toMatchObject([{ id: slot.media_id, media_type: 'video', status: 'pending' }]);
    }));

  it('the lister cannot mark their own pending video ready (column grant)', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      const actor = await w.asUser(me);
      const slot = await requestVideoSlot(w.tx, actor, { listing_id: id, content_type: 'video/mp4', size_bytes: 1000 });
      const msg = await w.refusal(() => w.rows(`UPDATE listing_media SET status = 'ready' WHERE id = $1::uuid`, slot.media_id));
      expect(msg).toMatch(/permission denied/);
    }));
});

d('listMyListings', () => {
  it('lists the caller\'s own, newest first, with cover, photo count and pending revision; hides deleted ones; pages', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const other = await w.lister();
      const first = await w.listing(me, { status: 'active', photos: 2, price: 100000 });
      const second = await w.listing(me, { status: 'draft' });
      const gone = await w.listing(me, { status: 'archived' });
      await w.rows(`UPDATE listings SET deleted_at = now() WHERE id = $1::uuid`, gone);
      await w.listing(other, { status: 'active' });
      await w.rows(`UPDATE listings SET created_at = now() - interval '1 day' WHERE id = $1::uuid`, first);
      const actor = await w.asUser(me);
      await updateListing(w.tx, actor, { id: first, price: 300000 });

      const page = await listMyListings(w.tx, actor, { limit: 10, offset: 0 });
      expect(page.items.map((r) => r.id)).toEqual([second, first]);
      expect(page.has_more).toBe(false);
      const row = page.items[1]!;
      expect(row).toMatchObject({ status: 'active', photo_count: 2, price: '100000.00', subcity_name: 'T Sub' });
      expect(row.cover_url).toMatch(/^listings\//);
      expect(row.pending_revision_id).toBeTruthy();

      const p1 = await listMyListings(w.tx, actor, { limit: 1, offset: 0 });
      expect(p1.items.map((r) => r.id)).toEqual([second]);
      expect(p1.has_more).toBe(true);
      expect((await listMyListings(w.tx, actor, { status: 'draft', limit: 10, offset: 0 })).items.map((r) => r.id)).toEqual([second]);
    }));

  it('a suspended lister still reads their listings', () =>
    inWorld(async (w) => {
      const me = await w.lister({ status: 'suspended' });
      const id = await w.listing(me, { status: 'active' });
      const out = await listMyListings(w.tx, await w.asUser(me), { limit: 10, offset: 0 });
      expect(out.items.map((r) => r.id)).toEqual([id]);
    }));

  it('getListing: a listing its lister archived is gone for them, but not for staff', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const mod = await w.profile('moderator');
      const id = await w.listing(me, { status: 'draft' });
      await archiveListing(w.tx, await w.asUser(me), { id });
      expect(await w.refusal(async () => getListing(w.tx, await w.asUser(me), { id }))).toBe('not_found');
      expect((await getListing(w.tx, await w.asUser(mod), { id })).status).toBe('archived');
    }));

  it('getListing: a stranger gets not_found, staff can read any', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const stranger = await w.lister();
      const mod = await w.profile('moderator');
      const id = await w.listing(me, { status: 'draft' });
      expect(await w.refusal(async () => getListing(w.tx, await w.asUser(stranger), { id }))).toBe('not_found');
      expect((await getListing(w.tx, await w.asUser(mod), { id })).id).toBe(id);
    }));
});
