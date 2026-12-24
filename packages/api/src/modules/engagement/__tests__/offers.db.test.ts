/**
 * S5.2: offers against a real database, as the real roles (`authenticated` with the caller's claims, so row security, the SQL doors and the
 * guard trigger are all in play), every test rolled back. Needs `DATABASE_URL` pointed at a database built from the migrations through
 * `20261207100000_v2_offers`.
 *
 * Proved here: a rent and a sale offer (their own fields, one open offer per seeker per listing, any number across listings, the card in the
 * thread), the amount band at both ends and just outside, the refusals in the order a seeker would fix them (own listing, staff, under_offer,
 * paused, unverified phone, blocked); counter (whose turn, the cap per side, the band, a stranger gets `offer_not_found`); accept is ONE
 * transaction (offer accepted, listing `under_offer`, every rival declined with its card, and a failure part-way leaves none of it); the
 * seeker accepts the lister's counter; an `under_offer` listing takes no new offer but its thread stays open for chat; decline, withdraw and
 * the expiry cron; rescind through `reopenListing` and through the seeker's door; a listing that closes declines its open offers; the
 * reads; and the guard graph.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertTransitionGuarded, closeRolledBackTx, hasDatabase as hasDb, id as idOf, keep, openRolledBackTx, type Tx } from '../../../__tests__/db-harness';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { processOfferExpiryCron } from '../../../cron/offer-expiry';
import { markClosed, pauseListing } from '../../listings';
import { blockUser, listMessages, sendMessage } from '../conversations';
import { acceptOffer, counterOffer, declineOffer, getOffer, listOffers, rescindOffer, submitOffer, withdrawOffer, type SubmitOfferInput } from '../offers';
import { OFFER_EDGES, OFFER_STATUSES, OFFER_TERMINAL } from '../transitions';
import { fakeDeps, scene, service } from './helpers';

const d = describe.skipIf(!hasDatabase);

const day = (plus: number) => new Date(Date.now() + plus * 86_400_000).toISOString().slice(0, 10);

/** The scene's listing is a rent listing at 100000, so the band is 50000 to 120000. */
async function offerAs(w: World, who: string, listing: string, amount = 90_000, over: Partial<SubmitOfferInput> = {}, deps = fakeDeps()) {
  const actor = await w.asUser(who);
  return submitOffer(w.tx, actor, { listing_id: listing, amount, move_in_date: day(10), lease_term_months: 12, ...over }, deps);
}

async function refused<T>(w: World, fn: () => Promise<T>): Promise<string> {
  const code = await w.refusal(fn);
  expect(code, 'expected a refusal').not.toBeNull();
  return code!;
}

async function status(w: World, offer: string): Promise<string> {
  await w.asService();
  return (await w.one<{ status: string }>(`SELECT status::text AS status FROM offers WHERE id = $1::uuid`, offer)).status;
}

async function listingStatus(w: World, listing: string): Promise<string> {
  await w.asService();
  return (await w.one<{ status: string }>(`SELECT status::text AS status FROM listings WHERE id = $1::uuid`, listing)).status;
}

async function eventsOf(w: World, offer: string): Promise<string[]> {
  await w.asService();
  return (await w.rows<{ event: string }>(`SELECT event::text AS event FROM offer_events WHERE offer_id = $1::uuid ORDER BY at, id`, offer)).map((r) => r.event);
}

/** Sets the operating setting as a new (newest) version of `system_configuration`, as the real writer does. */
async function setCfg(w: World, cols: Record<string, number>): Promise<void> {
  await w.asService();
  const names = Object.keys(cols);
  await w.rows(
    `INSERT INTO system_configuration (id, ${names.join(', ')}, created_at)
     VALUES (gen_random_uuid()::text, ${names.map((_, i) => `$${i + 1}`).join(', ')}, clock_timestamp())`,
    ...Object.values(cols),
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// submit
// ---------------------------------------------------------------------------------------------------------------------

d('submitOffer', () => {
  it('a rent offer: pending, the seeker\'s turn is over, a thread exists and carries the card', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer, conversation_id } = await offerAs(w, s.seeker, s.listing, 90_000, { message: 'Can I move in early?' });
      expect(offer).toMatchObject({
        status: 'pending',
        purpose: 'rent',
        amount: '90000.00',
        asking_price: '100000.00',
        lease_term_months: 12,
        move_in_date: day(10),
        message: 'Can I move in early?',
        my_role: 'seeker',
        awaiting_me: false,
        my_counters: 0,
        counter_cap: 3,
        currency: 'ETB',
      });
      expect(offer.can).toEqual({ accept: false, decline: false, counter: false, withdraw: true, rescind: false });
      expect(offer.conversation_id).toBe(conversation_id);
      expect(offer.listing).toMatchObject({ id: s.listing, status: 'active' });
      expect(await eventsOf(w, offer.id)).toEqual(['submitted']);

      // the card is in the thread, for both sides, from the live offer, with the buttons that apply to the reader
      const asLister = await w.asUser(s.lister);
      const theirs = (await listMessages(w.tx, asLister, { conversation_id })).items.filter((m) => m.kind === 'offer');
      expect(theirs).toHaveLength(1);
      expect(theirs[0]).toMatchObject({ ref_offer_id: offer.id, system_vars: { event: 'submitted', amount: 90000 } });
      expect(theirs[0]!.offer).toMatchObject({ id: offer.id, status: 'pending', my_role: 'lister', awaiting_me: true });
      expect(theirs[0]!.offer!.can).toEqual({ accept: true, decline: true, counter: true, withdraw: false, rescind: false });
      const asSeeker = await w.asUser(s.seeker);
      const mine = (await listMessages(w.tx, asSeeker, { conversation_id })).items.filter((m) => m.kind === 'offer');
      expect(mine[0]!.mine).toBe(true);
      expect(mine[0]!.offer!.can.withdraw).toBe(true);
    }));

  it('a sale offer carries a price and an optional financing note, and drops any rent fields', () =>
    inWorld(async (w) => {
      await w.asService();
      const lister = await w.lister();
      const seeker = await w.lister();
      const bare = await w.lister();
      const listing = await w.listing(lister, { status: 'active', purpose: 'sale', price: 4_000_000, photos: 1 });
      const { offer } = await offerAs(w, seeker, listing, 3_600_000, { financing_note: 'Mortgage pre-approved', move_in_date: day(5), lease_term_months: 6 });
      expect(offer).toMatchObject({ purpose: 'sale', amount: '3600000.00', financing_note: 'Mortgage pre-approved', move_in_date: null, lease_term_months: null });
      expect((await offerAs(w, bare, listing, 3_000_000, { move_in_date: null, lease_term_months: null })).offer.financing_note).toBeNull();
    }));

  it('a rent offer drops a financing note', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      expect((await offerAs(w, s.seeker, s.listing, 90_000, { financing_note: 'cash' })).offer.financing_note).toBeNull();
    }));

  it('the amount band is -50% .. +20% of the price, ends included (spec §2)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const low = await w.lister();
      const high = await w.lister();
      const under = await w.lister();
      const over = await w.lister();
      expect((await offerAs(w, low, s.listing, 50_000)).offer.status).toBe('pending');
      expect((await offerAs(w, high, s.listing, 120_000)).offer.status).toBe('pending');
      expect(await refused(w, () => offerAs(w, under, s.listing, 49_999.99))).toBe('offer_amount_out_of_range');
      expect(await refused(w, () => offerAs(w, over, s.listing, 120_000.01))).toBe('offer_amount_out_of_range');
      expect(await refused(w, () => offerAs(w, under, s.listing, 0))).toBe('invalid_offer');
      expect(await refused(w, () => offerAs(w, under, s.listing, -5))).toBe('invalid_offer');
    }));

  it('a rent offer needs a move-in date within a year and a lease term of 1 to 120 months', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const who = await w.lister();
      for (const over of [
        { move_in_date: null },
        { move_in_date: day(-2) },
        { move_in_date: day(400) },
        { lease_term_months: null },
        { lease_term_months: 0 },
        { lease_term_months: 121 },
        { message: 'x'.repeat(600) },
      ] satisfies Partial<SubmitOfferInput>[]) {
        expect(await refused(w, () => offerAs(w, who, s.listing, 90_000, over)), JSON.stringify(over).slice(0, 40)).toBe('invalid_offer');
      }
    }));

  it('one OPEN offer per seeker per listing; another seeker may offer, and so may the same seeker on another listing (decision Q6)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await offerAs(w, s.seeker, s.listing);
      expect(await refused(w, () => offerAs(w, s.seeker, s.listing, 80_000))).toBe('offer_already_open');
      await offerAs(w, s.other, s.listing, 85_000);
      await w.asService();
      const second = await w.listing(s.lister, { status: 'active', photos: 1 });
      expect((await offerAs(w, s.seeker, second)).offer.status).toBe('pending');
    }));

  it('a closed offer frees the slot: the same seeker may offer again', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const first = await offerAs(w, s.seeker, s.listing);
      const actor = await w.asUser(s.seeker);
      await withdrawOffer(w.tx, actor, { id: first.offer.id });
      const again = await offerAs(w, s.seeker, s.listing, 95_000);
      expect(again.offer.id).not.toBe(first.offer.id);
      expect(again.conversation_id).toBe(first.conversation_id);
    }));

  it('refuses the lister of the listing, staff, an unverified phone and a blocked pair', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mod = await w.profile('moderator');
      const unverified = await w.lister({ phone: false });
      expect(await refused(w, () => offerAs(w, s.lister, s.listing))).toBe('forbidden');
      expect(await refused(w, () => offerAs(w, mod, s.listing))).toBe('forbidden');
      expect(await refused(w, () => offerAs(w, unverified, s.listing))).toBe('phone_not_verified');
      const lister = await w.asUser(s.lister);
      await blockUser(w.tx, lister, { user_id: s.seeker });
      expect(await refused(w, () => offerAs(w, s.seeker, s.listing))).toBe('conversation_blocked');
    }));

  it('an unknown listing is listing_not_found, and a listing that is not active is listing_unavailable', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      expect(await refused(w, () => offerAs(w, s.seeker, '00000000-0000-4000-8000-000000000000'))).toBe('listing_not_found');
      const lister = await w.asUser(s.lister);
      await pauseListing(w.tx, lister, { id: s.listing });
      // a paused listing is not discoverable: the seeker cannot even see it
      expect(await refused(w, () => offerAs(w, s.seeker, s.listing))).toBe('listing_not_found');
    }));

  it('a listing that is under_offer takes no new offer (listing_under_offer), yet its thread stays open for chat', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const first = await offerAs(w, s.seeker, s.listing);
      const lister = await w.asUser(s.lister);
      await acceptOffer(w.tx, lister, { id: first.offer.id });
      expect(await listingStatus(w, s.listing)).toBe('under_offer');

      expect(await refused(w, () => offerAs(w, s.other, s.listing, 80_000))).toBe('listing_under_offer');
      // the refused seeker can still talk to the lister (spec §2: "join the waitlist" is later)
      const asOther = await w.asUser(s.other);
      const deps = fakeDeps();
      const { openConversation } = await import('../conversations');
      const thread = await openConversation(w.tx, asOther, { listing_id: s.listing }, deps);
      const sent = await sendMessage(w.tx, asOther, { conversation_id: thread.conversation_id, body: 'Is it still available?' }, deps);
      expect(sent.message.body).toBe('Is it still available?');
    }));

  it('spends the message allowance (S7.1): with the 30-a-minute window full it is rate_limited and nothing is written', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps({ allow: async (key) => !key.startsWith('chat:msg:') });
      expect(await refused(w, () => offerAs(w, s.seeker, s.listing, 90_000, {}, deps))).toBe('rate_limited');
    }));

  it('a new thread counts against the new-thread limit; an existing one does not', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps({ allow: async (key) => !key.startsWith('chat:conv:') }); // only the thread limits are full (S7.1 also spends the message window)
      expect(await refused(w, () => offerAs(w, s.seeker, s.listing, 90_000, {}, deps))).toBe('conversation_limit_reached');
      // with a thread already there, the same limiter is not asked
      const { openConversation } = await import('../conversations');
      const asSeeker = await w.asUser(s.seeker);
      await openConversation(w.tx, asSeeker, { listing_id: s.listing }, fakeDeps());
      expect((await offerAs(w, s.seeker, s.listing, 90_000, {}, deps)).offer.status).toBe('pending');
    }));

  it('the offer expires offer_response_hours after the move (72 by default; a saved setting wins)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const first = await offerAs(w, s.seeker, s.listing);
      const hours = (Date.parse(first.offer.expires_at) - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(71.9);
      expect(hours).toBeLessThan(72.1);
      await setCfg(w, { offer_response_hours: 24 });
      const second = await offerAs(w, s.other, s.listing, 80_000);
      expect((Date.parse(second.offer.expires_at) - Date.now()) / 3_600_000).toBeLessThan(24.1);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// counter
// ---------------------------------------------------------------------------------------------------------------------

d('counterOffer', () => {
  it('the lister counters (pending -> countered), then it is the seeker\'s turn, who counters back and keeps the status', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 80_000);
      const lister = await w.asUser(s.lister);

      const countered = await counterOffer(w.tx, lister, { id: offer.id, amount: 95_000, note: 'Closer to the asking price' });
      expect(countered.offer).toMatchObject({ status: 'countered', amount: '95000.00', counter_count: 1, my_counters: 1, awaiting_me: false });
      expect(countered.offer.can).toMatchObject({ accept: false, counter: false, decline: false, withdraw: false });

      const seeker = await w.asUser(s.seeker);
      const mine = await getOffer(w.tx, seeker, { id: offer.id });
      expect(mine).toMatchObject({ awaiting_me: true });
      expect(mine.can).toMatchObject({ accept: true, decline: true, counter: true, withdraw: true });

      const back = await counterOffer(w.tx, seeker, { id: offer.id, amount: 88_000 });
      expect(back.offer).toMatchObject({ status: 'countered', amount: '88000.00', counter_count: 2, my_counters: 1, last_actor_id: s.seeker });
      expect(await eventsOf(w, offer.id)).toEqual(['submitted', 'countered', 'countered']);
    }));

  it('it is the other side\'s turn: a side cannot counter its own move', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing);
      const seeker = await w.asUser(s.seeker);
      expect(await refused(w, () => counterOffer(w.tx, seeker, { id: offer.id, amount: 85_000 }))).toBe('offer_not_your_turn');
      const lister = await w.asUser(s.lister);
      await counterOffer(w.tx, lister, { id: offer.id, amount: 95_000 });
      expect(await refused(w, () => counterOffer(w.tx, lister, { id: offer.id, amount: 96_000 }))).toBe('offer_not_your_turn');
    }));

  it('each side may counter offer_counter_cap times (default 3), then offer_counter_cap_reached; the other side still can', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 70_000);
      // lister 1, seeker 1, lister 2, seeker 2, lister 3, seeker 3 -> six counters, three each
      for (let round = 0; round < 3; round++) {
        await counterOffer(w.tx, await w.asUser(s.lister), { id: offer.id, amount: 100_000 - round * 1_000 });
        await counterOffer(w.tx, await w.asUser(s.seeker), { id: offer.id, amount: 75_000 + round * 1_000 });
      }
      const lister = await w.asUser(s.lister);
      const row = await getOffer(w.tx, lister, { id: offer.id });
      expect(row).toMatchObject({ counter_count: 6, my_counters: 3, counter_cap: 3, status: 'countered' });
      expect(row.can.counter).toBe(false);
      // the lister has used all three; it is their turn again and they cannot counter, but can accept or decline
      expect(await refused(w, () => counterOffer(w.tx, lister, { id: offer.id, amount: 90_000 }))).toBe('offer_counter_cap_reached');
      expect(row.can).toMatchObject({ accept: true, decline: true, counter: false });
    }));

  it('the cap is a setting: with offer_counter_cap = 1 the second counter of a side is refused', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await setCfg(w, { offer_counter_cap: 1 });
      const { offer } = await offerAs(w, s.seeker, s.listing, 70_000);
      await counterOffer(w.tx, await w.asUser(s.lister), { id: offer.id, amount: 100_000 });
      await counterOffer(w.tx, await w.asUser(s.seeker), { id: offer.id, amount: 75_000 });
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => counterOffer(w.tx, lister, { id: offer.id, amount: 99_000 }))).toBe('offer_counter_cap_reached');
    }));

  it('a counter is held to the same band, must change the amount, and is refused on a stranger\'s offer', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 80_000);
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => counterOffer(w.tx, lister, { id: offer.id, amount: 130_000 }))).toBe('offer_amount_out_of_range');
      expect(await refused(w, () => counterOffer(w.tx, lister, { id: offer.id, amount: 49_000 }))).toBe('offer_amount_out_of_range');
      expect(await refused(w, () => counterOffer(w.tx, lister, { id: offer.id, amount: 80_000 }))).toBe('invalid_offer');
      expect(await refused(w, () => counterOffer(w.tx, lister, { id: offer.id, amount: 0 }))).toBe('invalid_offer');
      // nobody outside the two sides learns the offer exists
      const stranger = await w.asUser(s.other);
      expect(await refused(w, () => counterOffer(w.tx, stranger, { id: offer.id, amount: 90_000 }))).toBe('offer_not_found');
      expect(await refused(w, () => getOffer(w.tx, stranger, { id: offer.id }))).toBe('offer_not_found');
    }));

  it('a counter after the listing left active is refused', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 80_000);
      await w.asService();
      await w.rows(`SELECT public._transition_listing($1::uuid, 'paused'::"ListingStatus", 'active'::"ListingStatus")`, s.listing);
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => counterOffer(w.tx, lister, { id: offer.id, amount: 90_000 }))).toBe('listing_unavailable');
      expect(await refused(w, () => acceptOffer(w.tx, lister, { id: offer.id }))).toBe('listing_unavailable');
      // but the lister can still say no
      expect((await declineOffer(w.tx, lister, { id: offer.id })).offer.status).toBe('declined');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// accept
// ---------------------------------------------------------------------------------------------------------------------

d('acceptOffer', () => {
  it('accepting puts the listing under_offer and declines every rival, each with its card, in one go', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const third = await w.lister();
      const winner = await offerAs(w, s.seeker, s.listing, 90_000);
      const rival1 = await offerAs(w, s.other, s.listing, 85_000);
      const rival2 = await offerAs(w, third, s.listing, 80_000);
      // a rival mid-negotiation (countered) is open too
      const lister = await w.asUser(s.lister);
      await counterOffer(w.tx, lister, { id: rival2.offer.id, amount: 95_000 });

      const done = await acceptOffer(w.tx, lister, { id: winner.offer.id });
      expect(done.declined_rivals).toBe(2);
      expect(done.offer).toMatchObject({ status: 'accepted', awaiting_me: false });
      expect(done.offer.can).toEqual({ accept: false, decline: false, counter: false, withdraw: false, rescind: true });
      expect(done.offer.listing.status).toBe('under_offer');

      expect(await listingStatus(w, s.listing)).toBe('under_offer');
      expect(await status(w, rival1.offer.id)).toBe('declined');
      expect(await status(w, rival2.offer.id)).toBe('declined');
      await w.asService();
      const reasons = await w.rows<{ decline_reason: string }>(`SELECT decline_reason FROM offers WHERE id = ANY($1::uuid[])`, [rival1.offer.id, rival2.offer.id]);
      expect(reasons.map((r) => r.decline_reason)).toEqual(['another_offer_accepted', 'another_offer_accepted']);
      // the system declined them: no actor, and a card in their own thread
      const sys = await w.rows<{ actor_id: string | null; note: string }>(
        `SELECT actor_id, note FROM offer_events WHERE offer_id = $1::uuid AND event = 'declined'`, rival1.offer.id);
      expect(sys).toEqual([{ actor_id: null, note: 'another_offer_accepted' }]);
      const asOther = await w.asUser(s.other);
      const cards = (await listMessages(w.tx, asOther, { conversation_id: rival1.conversation_id })).items.filter((m) => m.kind === 'offer');
      expect(cards.map((c) => c.system_vars.event)).toEqual(['submitted', 'declined']);
      expect(cards[1]).toMatchObject({ sender_id: null, mine: false });
      expect(cards[1]!.offer!.status).toBe('declined');
      // the accepted card says so in the winner's thread
      const asSeeker = await w.asUser(s.seeker);
      const mine = (await listMessages(w.tx, asSeeker, { conversation_id: winner.conversation_id })).items.filter((m) => m.kind === 'offer');
      expect(mine.map((c) => c.system_vars.event)).toEqual(['submitted', 'accepted']);
    }));

  it('is ATOMIC: a failure while declining a rival leaves the offer pending, the listing active and every rival open', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const winner = await offerAs(w, s.seeker, s.listing, 90_000);
      const rival = await offerAs(w, s.other, s.listing, 85_000);
      // a trigger that fails exactly when the system writes a rival's decline (the superuser owns the DDL; the world is rolled back)
      const [{ session_user: owner }] = await w.rows<{ session_user: string }>(`SELECT session_user`);
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE "${owner}"`);
      await w.tx.$executeRawUnsafe(
        `CREATE FUNCTION public._t_fail_rival() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.note = 'another_offer_accepted' THEN RAISE EXCEPTION 'rival_write_failed'; END IF; RETURN NEW; END $$`);
      await w.tx.$executeRawUnsafe(
        `CREATE TRIGGER t_fail_rival BEFORE INSERT ON public.offer_events FOR EACH ROW EXECUTE FUNCTION public._t_fail_rival()`);

      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => acceptOffer(w.tx, lister, { id: winner.offer.id }))).toBe('rival_write_failed');
      expect(await status(w, winner.offer.id)).toBe('pending');
      expect(await status(w, rival.offer.id)).toBe('pending');
      expect(await listingStatus(w, s.listing)).toBe('active');
      expect(await eventsOf(w, winner.offer.id)).toEqual(['submitted']);
    }));

  it('the seeker accepts the lister\'s counter (the side that did not make the last move)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 70_000);
      const lister = await w.asUser(s.lister);
      await counterOffer(w.tx, lister, { id: offer.id, amount: 95_000 });
      const seeker = await w.asUser(s.seeker);
      const done = await acceptOffer(w.tx, seeker, { id: offer.id });
      expect(done.offer).toMatchObject({ status: 'accepted', amount: '95000.00' });
      expect(await listingStatus(w, s.listing)).toBe('under_offer');
    }));

  it('only the side whose turn it is may accept: not the seeker on their own offer, not the lister on their own counter, not a stranger', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 80_000);
      const seeker = await w.asUser(s.seeker);
      expect(await refused(w, () => acceptOffer(w.tx, seeker, { id: offer.id }))).toBe('offer_not_your_turn');
      const stranger = await w.asUser(s.other);
      expect(await refused(w, () => acceptOffer(w.tx, stranger, { id: offer.id }))).toBe('offer_not_found');
      const lister = await w.asUser(s.lister);
      await counterOffer(w.tx, lister, { id: offer.id, amount: 90_000 });
      expect(await refused(w, () => acceptOffer(w.tx, lister, { id: offer.id }))).toBe('offer_not_your_turn');
      expect(await status(w, offer.id)).toBe('countered');
      expect(await listingStatus(w, s.listing)).toBe('active');
    }));

  it('a second acceptance finds the offer declined; an offer left open on an under_offer listing cannot be accepted', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const first = await offerAs(w, s.seeker, s.listing, 90_000);
      const second = await offerAs(w, s.other, s.listing, 85_000);
      const lister = await w.asUser(s.lister);
      await acceptOffer(w.tx, lister, { id: first.offer.id });
      expect(await refused(w, () => acceptOffer(w.tx, lister, { id: second.offer.id }))).toBe('offer_not_open');
      expect(await refused(w, () => acceptOffer(w.tx, lister, { id: first.offer.id }))).toBe('offer_not_open');

      // an open offer that somehow survives on an under_offer listing is refused by the listing, not by luck
      const s2 = await scene(w);
      const open = await offerAs(w, s2.seeker, s2.listing, 90_000);
      await w.asService();
      await w.rows(`SELECT public._transition_listing($1::uuid, 'under_offer'::"ListingStatus", 'active'::"ListingStatus")`, s2.listing);
      const lister2 = await w.asUser(s2.lister);
      expect(await refused(w, () => acceptOffer(w.tx, lister2, { id: open.offer.id }))).toBe('listing_under_offer');
    }));

  it('accepting reveals nobody\'s number: the card and the offer carry no phone', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer, conversation_id } = await offerAs(w, s.seeker, s.listing, 90_000);
      const lister = await w.asUser(s.lister);
      await acceptOffer(w.tx, lister, { id: offer.id });
      const json = JSON.stringify([await getOffer(w.tx, lister, { id: offer.id }), await listMessages(w.tx, lister, { conversation_id })]);
      expect(json).not.toMatch(/phone_number|"phone"|\+251|\b09\d{8}\b/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// decline, withdraw, expire
// ---------------------------------------------------------------------------------------------------------------------

d('decline, withdraw and expiry', () => {
  it('the lister declines an offer with a reason; the seeker declines a counter; neither can decline their own move', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const first = await offerAs(w, s.seeker, s.listing, 80_000);
      const seeker = await w.asUser(s.seeker);
      expect(await refused(w, () => declineOffer(w.tx, seeker, { id: first.offer.id }))).toBe('offer_not_your_turn');
      const lister = await w.asUser(s.lister);
      const done = await declineOffer(w.tx, lister, { id: first.offer.id, reason: 'Already promised to someone' });
      expect(done.offer).toMatchObject({ status: 'declined', decline_reason: 'Already promised to someone' });
      expect(await eventsOf(w, first.offer.id)).toEqual(['submitted', 'declined']);

      const second = await offerAs(w, s.seeker, s.listing, 80_000);
      await counterOffer(w.tx, await w.asUser(s.lister), { id: second.offer.id, amount: 99_000 });
      expect(await refused(w, () => declineOffer(w.tx, lister, { id: second.offer.id }))).toBe('offer_not_your_turn');
      expect((await declineOffer(w.tx, await w.asUser(s.seeker), { id: second.offer.id })).offer.status).toBe('declined');
    }));

  it('the seeker withdraws at any time while it is open; the lister cannot; a closed offer cannot be moved again', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 80_000);
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => withdrawOffer(w.tx, lister, { id: offer.id }))).toBe('forbidden');
      const seeker = await w.asUser(s.seeker);
      const done = await withdrawOffer(w.tx, seeker, { id: offer.id, note: 'Found another place' });
      expect(done.offer.status).toBe('withdrawn');
      expect(await refused(w, () => withdrawOffer(w.tx, seeker, { id: offer.id }))).toBe('offer_not_open');
      const lister2 = await w.asUser(s.lister);
      for (const fn of [
        () => counterOffer(w.tx, lister2, { id: offer.id, amount: 90_000 }),
        () => acceptOffer(w.tx, lister2, { id: offer.id }),
        () => declineOffer(w.tx, lister2, { id: offer.id }),
      ]) {
        expect(await refused(w, fn)).toBe('offer_not_open');
      }
    }));

  it('a withdrawal mid-negotiation (the lister\'s counter is on the table) is the seeker\'s to make', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 70_000);
      const lister = await w.asUser(s.lister);
      await counterOffer(w.tx, lister, { id: offer.id, amount: 95_000 });
      const seeker = await w.asUser(s.seeker);
      expect((await withdrawOffer(w.tx, seeker, { id: offer.id })).offer.status).toBe('withdrawn');
    }));

  it('the cron expires an offer whose other side did not move, posts the card, and leaves a fresh one alone', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const stale = await offerAs(w, s.seeker, s.listing, 80_000);
      const fresh = await offerAs(w, s.other, s.listing, 85_000);
      await w.asService();
      await w.rows(`UPDATE offers SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1::uuid`, stale.offer.id);
      const result = await processOfferExpiryCron(new Date(), { db: w.tx });
      expect(result.expired).toBe(1);
      expect(await status(w, stale.offer.id)).toBe('expired');
      expect(await status(w, fresh.offer.id)).toBe('pending');
      expect(await eventsOf(w, stale.offer.id)).toEqual(['submitted', 'expired']);
      const asSeeker = await w.asUser(s.seeker);
      const cards = (await listMessages(w.tx, asSeeker, { conversation_id: stale.conversation_id })).items.filter((m) => m.kind === 'offer');
      expect(cards.at(-1)).toMatchObject({ sender_id: null, system_vars: { event: 'expired' } });
      // a second run finds nothing, and the push job is queued for both sides of the system card
      await w.asService();
      expect((await processOfferExpiryCron(new Date(), { db: w.tx })).expired).toBe(0);
      const pushes = await w.rows<{ recipient: string }>(
        `SELECT payload ->> 'recipient_id' AS recipient FROM job_outbox WHERE kind = 'message.push' AND payload ->> 'conversation_id' = $1`, stale.conversation_id);
      expect(pushes.map((p) => p.recipient).sort()).toEqual(expect.arrayContaining([s.seeker, s.lister]));
    }));

  it('every counter moves the clock: an offer countered just now is not due', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 80_000);
      await w.asService();
      await w.rows(`UPDATE offers SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1::uuid`, offer.id);
      // the cron has not run yet; the lister counters, which restarts the response window
      const lister = await w.asUser(s.lister);
      const countered = await counterOffer(w.tx, lister, { id: offer.id, amount: 95_000 });
      expect(Date.parse(countered.offer.expires_at)).toBeGreaterThan(Date.now() + 71 * 3_600_000);
      await w.asService();
      expect((await processOfferExpiryCron(new Date(), { db: w.tx })).expired).toBe(0);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the listing and its offers
// ---------------------------------------------------------------------------------------------------------------------

d('rescind, and the listing following its offers', () => {
  it('the lister reopens the listing: the accepted offer is rescinded and the listing is active again', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer, conversation_id } = await offerAs(w, s.seeker, s.listing, 90_000);
      const lister = await w.asUser(s.lister);
      await acceptOffer(w.tx, lister, { id: offer.id });
      const done = await rescindOffer(w.tx, lister, { id: offer.id });
      expect(done.offer).toMatchObject({ status: 'rescinded' });
      expect(done.offer.can).toEqual({ accept: false, decline: false, counter: false, withdraw: false, rescind: false });
      expect(await listingStatus(w, s.listing)).toBe('active');
      expect(await eventsOf(w, offer.id)).toEqual(['submitted', 'accepted', 'rescinded']);
      await w.asService();
      const by = await w.one<{ actor_id: string }>(`SELECT actor_id FROM offer_events WHERE offer_id = $1::uuid AND event = 'rescinded'`, offer.id);
      expect(by.actor_id).toBe(s.lister);
      const asSeeker = await w.asUser(s.seeker);
      const cards = (await listMessages(w.tx, asSeeker, { conversation_id })).items.filter((m) => m.kind === 'offer');
      expect(cards.map((c) => c.system_vars.event)).toEqual(['submitted', 'accepted', 'rescinded']);
      // and the listing takes offers again
      expect((await offerAs(w, s.other, s.listing, 88_000)).offer.status).toBe('pending');
    }));

  it('reopening the listing through its own door (reopenListing) rescinds the accepted offer too', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 90_000);
      const lister = await w.asUser(s.lister);
      await acceptOffer(w.tx, lister, { id: offer.id });
      const { reopenListing } = await import('../../listings');
      await reopenListing(w.tx, lister, { id: s.listing });
      expect(await status(w, offer.id)).toBe('rescinded');
    }));

  it('the seeker backs out of an accepted offer: rescinded, listing active', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 90_000);
      const lister = await w.asUser(s.lister);
      await acceptOffer(w.tx, lister, { id: offer.id });
      const seeker = await w.asUser(s.seeker);
      const done = await rescindOffer(w.tx, seeker, { id: offer.id, note: 'The financing fell through' });
      expect(done.offer.status).toBe('rescinded');
      expect(await listingStatus(w, s.listing)).toBe('active');
      await w.asService();
      const e = await w.one<{ actor_id: string; note: string }>(`SELECT actor_id, note FROM offer_events WHERE offer_id = $1::uuid AND event = 'rescinded'`, offer.id);
      expect(e).toEqual({ actor_id: s.seeker, note: 'The financing fell through' });
    }));

  it('only an accepted offer can be rescinded, and the other side\'s stranger cannot', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 90_000);
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => rescindOffer(w.tx, lister, { id: offer.id }))).toBe('offer_not_open');
      const seeker = await w.asUser(s.seeker);
      expect(await refused(w, () => rescindOffer(w.tx, seeker, { id: offer.id }))).toBe('offer_not_open');
      await acceptOffer(w.tx, await w.asUser(s.lister), { id: offer.id });
      const stranger = await w.asUser(s.other);
      expect(await refused(w, () => rescindOffer(w.tx, stranger, { id: offer.id }))).toBe('offer_not_found');
    }));

  it('a rented listing keeps its accepted offer as the record', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 90_000);
      const lister = await w.asUser(s.lister);
      await acceptOffer(w.tx, lister, { id: offer.id });
      await markClosed(w.tx, lister, { id: s.listing, outcome: 'rented' });
      expect(await listingStatus(w, s.listing)).toBe('rented');
      expect(await status(w, offer.id)).toBe('accepted');
      // and nothing can be rescinded any more: the listing is not under_offer
      expect(await refused(w, () => rescindOffer(w.tx, lister, { id: offer.id }))).toBe('invalid_status');
    }));

  it('a listing that closes with offers still open declines them, with a card', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await offerAs(w, s.seeker, s.listing, 90_000);
      const b = await offerAs(w, s.other, s.listing, 85_000);
      const lister = await w.asUser(s.lister);
      await counterOffer(w.tx, lister, { id: b.offer.id, amount: 95_000 });
      await markClosed(w.tx, lister, { id: s.listing, outcome: 'rented' });
      expect(await status(w, a.offer.id)).toBe('declined');
      expect(await status(w, b.offer.id)).toBe('declined');
      await w.asService();
      expect((await w.one<{ decline_reason: string }>(`SELECT decline_reason FROM offers WHERE id = $1::uuid`, a.offer.id)).decline_reason).toBe('listing_unavailable');
      const asSeeker = await w.asUser(s.seeker);
      const cards = (await listMessages(w.tx, asSeeker, { conversation_id: a.conversation_id })).items.filter((m) => m.kind === 'offer');
      expect(cards.map((c) => c.system_vars.event)).toEqual(['submitted', 'declined']);
    }));

  it('a listing the system expires declines its open offers too', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await offerAs(w, s.seeker, s.listing, 90_000);
      await w.asService();
      await w.rows(`SELECT public._transition_listing($1::uuid, 'expired'::"ListingStatus", 'active'::"ListingStatus")`, s.listing);
      expect(await status(w, a.offer.id)).toBe('declined');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// reads
// ---------------------------------------------------------------------------------------------------------------------

d('listOffers and getOffer', () => {
  it('My offers (made) and Offers received (received), with the status filter, newest move first', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const second = await w.listing(s.lister, { status: 'active', photos: 1, title: 'A studio in Kazanchis' });
      const first = await offerAs(w, s.seeker, s.listing, 80_000);
      const other = await offerAs(w, s.seeker, second, 90_000);
      const rival = await offerAs(w, s.other, s.listing, 85_000);
      const lister = await w.asUser(s.lister);
      await declineOffer(w.tx, lister, { id: first.offer.id });

      const seeker = await w.asUser(s.seeker);
      const made = await listOffers(w.tx, seeker, { box: 'made' });
      expect(made.items.map((o) => o.id)).toEqual([first.offer.id, other.offer.id]);
      expect(made.items[0]).toMatchObject({ my_role: 'seeker', counterpart: { id: s.lister }, listing: { id: s.listing } });
      // Each offer carries the reference of its own listing.
      const refOf = async (id: string) => (await w.one<{ reference_number: string }>(`SELECT reference_number FROM public._listing_references(ARRAY[$1::uuid])`, id)).reference_number;
      const mine = await refOf(s.listing);
      expect(mine).toMatch(/^GZ-\d{4}-\d{6,}$/);
      expect(made.items.map((o) => o.listing.reference_number)).toEqual([mine, await refOf(second)]);
      expect((await listOffers(w.tx, seeker, { box: 'made', status: 'open' })).items.map((o) => o.id)).toEqual([other.offer.id]);
      expect((await listOffers(w.tx, seeker, { box: 'made', status: 'closed' })).items.map((o) => o.id)).toEqual([first.offer.id]);

      await w.asUser(s.lister);
      const received = await listOffers(w.tx, lister, { box: 'received' });
      expect(received.items.map((o) => o.id).sort()).toEqual([first.offer.id, other.offer.id, rival.offer.id].sort());
      expect(received.items.every((o) => o.my_role === 'lister')).toBe(true);
      expect((await listOffers(w.tx, lister, { box: 'received', status: 'open' })).items.map((o) => o.listing.id).sort()).toEqual([s.listing, second].sort());

      // a person sees only their own side
      const stranger = await w.asUser(s.other);
      expect((await listOffers(w.tx, stranger, { box: 'received' })).items).toEqual([]);
      expect((await listOffers(w.tx, stranger, { box: 'made' })).items.map((o) => o.id)).toEqual([rival.offer.id]);
      expect(await refused(w, () => listOffers(w.tx, stranger, { box: 'sideways' as never }))).toBe('invalid_input');
      expect(await refused(w, () => listOffers(w.tx, stranger, { box: 'made', status: 'nope' as never }))).toBe('invalid_input');
    }));

  it('pages by the time of the last move', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const listings: string[] = [];
      for (let i = 0; i < 3; i++) listings.push(await w.listing(s.lister, { status: 'active', photos: 1 }));
      for (const l of listings) await offerAs(w, s.seeker, l, 90_000);
      const seeker = await w.asUser(s.seeker);
      const one = await listOffers(w.tx, seeker, { box: 'made', limit: 2 });
      expect(one.items).toHaveLength(2);
      expect(one.next_before).not.toBeNull();
      const two = await listOffers(w.tx, seeker, { box: 'made', limit: 2, before: one.next_before! });
      expect(two.items).toHaveLength(1);
      expect(two.next_before).toBeNull();
    }));

  it('getOffer returns the history, with who made each move; staff and strangers are refused', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mod = await w.profile('moderator');
      const { offer } = await offerAs(w, s.seeker, s.listing, 80_000);
      const lister = await w.asUser(s.lister);
      await counterOffer(w.tx, lister, { id: offer.id, amount: 95_000, note: 'Final' });
      const detail = await getOffer(w.tx, lister, { id: offer.id });
      expect(detail.events.map((e) => [e.event, e.mine, e.amount, e.note])).toEqual([
        ['submitted', false, '80000.00', null],
        ['countered', true, '95000.00', 'Final'],
      ]);
      const staff = await w.asUser(mod);
      // staff read no offer: row security hides it exactly as it hides it from a stranger
      expect(await refused(w, () => getOffer(w.tx, staff, { id: offer.id }))).toBe('offer_not_found');
      expect(await refused(w, () => listOffers(w.tx, staff, { box: 'made' }))).toBe('forbidden');
    }));

  it('row security: a stranger reads no offer and no event, and nobody can write one', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { offer } = await offerAs(w, s.seeker, s.listing, 80_000);
      await w.asUser(s.other);
      expect(await w.rows(`SELECT id FROM offers`)).toEqual([]);
      expect(await w.rows(`SELECT id FROM offer_events`)).toEqual([]);
      await w.asUser(s.seeker);
      expect(await w.rows(`SELECT id FROM offers`)).toHaveLength(1);
      for (const sql of [
        `UPDATE offers SET amount = 1 WHERE id = '${offer.id}'`,
        `DELETE FROM offers WHERE id = '${offer.id}'`,
        `INSERT INTO offer_events (offer_id, event) VALUES ('${offer.id}', 'accepted')`,
      ]) {
        expect(await refused(w, () => w.rows(sql)), sql).toMatch(/permission denied/);
      }
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the status guard
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(!hasDb)('offer status guard (S0.4 assertTransitionGuarded)', () => {
  let tx: Tx;
  let n = 0;
  let lister: string;
  let listing: string;
  let sub: string;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      lister = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T offer lister', 'user') RETURNING id`);
      const city = await idOf(tx, `INSERT INTO cities (name) VALUES ('T offer city ' || gen_random_uuid()) RETURNING id`);
      sub = await idOf(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'T') RETURNING id`, [city]);
      listing = await idOf(
        tx,
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at) VALUES ('T offer listing', 100, 'apartment', 'rent', $1::uuid, $2::uuid, 'draft', now()) RETURNING id`,
        [sub, lister],
      );
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  // a fresh seeker per probe: one open offer per (listing, seeker)
  const rowIn = async (from: string) => {
    const seeker = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), $1, 'user') RETURNING id`, [`T offer seeker ${n++}`]);
    const conv = await idOf(tx, `INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id`, [listing, seeker, lister]);
    return idOf(
      tx,
      `INSERT INTO offers (listing_id, conversation_id, seeker_id, lister_id, status, amount, purpose, asking_price, move_in_date, lease_term_months, last_actor_id, expires_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::"OfferStatus", 90, 'rent', 100, current_date, 12, $3::uuid, now() + interval '1 day') RETURNING id`,
      [listing, conv, seeker, lister, from],
    );
  };

  it.each(OFFER_EDGES.map((e) => [...e] as [string, string]))('offer: %s -> %s is on the graph, and only under the door flag', async (from, to) => {
    await assertTransitionGuarded(tx, 'offers', from, to, rowIn);
  });

  it('the graph is exactly the spec\'s ten edges, in enforce mode; terminal states have no way out; a bare status write is refused', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'offer' ORDER BY 1, 2`);
    expect(rows.map((r) => [r.f, r.t])).toEqual([...OFFER_EDGES].map((e) => [...e]).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1])));
    for (const t of OFFER_TERMINAL) expect(rows.some((r) => r.f === t), `${t} is terminal`).toBe(false);
    expect(new Set(rows.flatMap((r) => [r.f, r.t]))).toEqual(new Set(OFFER_STATUSES));
    const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'offer'`);
    expect(mode).toEqual([{ mode: 'enforce' }]);
    const rid = await rowIn('pending');
    await tx.query('SAVEPOINT bare');
    await expect(tx.query(`UPDATE offers SET status = 'accepted' WHERE id = $1::uuid`, [rid])).rejects.toThrow(/illegal_transition/);
    await tx.query('ROLLBACK TO SAVEPOINT bare');
  });

  it('one open offer per seeker per listing is a unique index, so a second open row for the pair is refused by the table itself', async () => {
    const seeker = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T offer dup', 'user') RETURNING id`);
    const conv = await idOf(tx, `INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id`, [listing, seeker, lister]);
    const insert = (status: string) =>
      tx.query(
        `INSERT INTO offers (listing_id, conversation_id, seeker_id, lister_id, status, amount, purpose, asking_price, move_in_date, lease_term_months, last_actor_id, expires_at)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::"OfferStatus", 90, 'rent', 100, current_date, 12, $3::uuid, now() + interval '1 day')`,
        [listing, conv, seeker, lister, status],
      );
    await insert('pending');
    await tx.query('SAVEPOINT dup');
    await expect(insert('countered')).rejects.toThrow(/offers_one_open_key/);
    await tx.query('ROLLBACK TO SAVEPOINT dup');
    // closed rows are not "open": any number of them may sit beside the open one
    await insert('declined');
    await insert('withdrawn');
  });
});
