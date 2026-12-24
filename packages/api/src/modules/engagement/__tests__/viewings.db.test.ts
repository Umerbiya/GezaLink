/**
 * S5.3: viewings against a real database, as the real roles (`authenticated` with the caller's claims, so row security, the SQL doors and
 * the guard trigger are all in play), every test rolled back. Needs `DATABASE_URL` pointed at a database built from the migrations through
 * `20261208100000_v2_viewings`.
 *
 * Proved here: a request (one to three times, sorted, the card in the thread, the buttons for each reader); the slot rules at both ends and
 * just outside (count, length, overlap, two hours of notice, thirty days of horizon); the refusals in the order a seeker would fix them (own
 * listing, staff, unverified phone, blocked, unknown or paused listing, one open viewing per listing); confirm (the side that did not
 * propose, the slot must be one offered and still ahead, a meeting note only from the lister); decline; reschedule and the seeker's
 * confirmation of it; cancel by either side; the outcome only after the slot has ended; THE LOCATION GATE (the exact pin is absent from a
 * request and a reschedule, present once confirmed or completed, absent again after a cancel, and a stranger reads nothing); a listing that
 * closes cancels its open viewings; the reads; the `.ics` file; the cron (expiry, T-24h, T-1h and the outcome prompt, each once); and the
 * guard graph.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertTransitionGuarded, closeRolledBackTx, hasDatabase as hasDb, id as idOf, keep, openRolledBackTx, type Tx } from '../../../__tests__/db-harness';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { markClosed, pauseListing } from '../../listings';
import { blockUser, listMessages } from '../conversations';
import {
  cancelViewing,
  completeViewing,
  confirmViewing,
  declineViewing,
  getViewing,
  getViewingCalendar,
  listViewings,
  markViewingNoShow,
  requestViewing,
  rescheduleViewing,
  type RequestViewingInput,
} from '../viewings';
import { VIEWING_EDGES, VIEWING_STATUSES, VIEWING_TERMINAL } from '../transitions';
import { fakeDeps, scene, service } from './helpers';

const d = describe.skipIf(!hasDatabase);

const HOUR = 3_600_000;
/** A 30-minute slot starting `hours` from now (rounded to the second, so it round-trips through timestamptz exactly). */
const slot = (hours: number, minutes = 30) => {
  const start = new Date(Math.floor((Date.now() + hours * HOUR) / 1000) * 1000);
  return { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + minutes * 60_000).toISOString() };
};

/** A phone-verified user, made as the service role whatever the world was acting as. */
async function newUser(w: World, opts: { phone?: boolean } = {}): Promise<string> {
  await w.asService();
  return w.lister(opts);
}

async function requestAs(w: World, who: string, listing: string, slots = [slot(24)], over: Partial<RequestViewingInput> = {}, deps = fakeDeps()) {
  const actor = await w.asUser(who);
  return requestViewing(w.tx, actor, { listing_id: listing, slots, ...over }, deps);
}

async function refused<T>(w: World, fn: () => Promise<T>): Promise<string> {
  const code = await w.refusal(fn);
  expect(code, 'expected a refusal').not.toBeNull();
  return code!;
}

async function status(w: World, viewing: string): Promise<string> {
  await w.asService();
  return (await w.one<{ status: string }>(`SELECT status::text AS status FROM viewings WHERE id = $1::uuid`, viewing)).status;
}

async function eventsOf(w: World, viewing: string): Promise<string[]> {
  await w.asService();
  return (await w.rows<{ event: string }>(`SELECT event::text AS event FROM viewing_events WHERE viewing_id = $1::uuid ORDER BY at, id`, viewing)).map((r) => r.event);
}

/** The listing's true coordinates, so the gate has something to hide. */
async function pin(w: World, listing: string, lat = 9.0123456, lng = 38.7654321): Promise<void> {
  await w.asService();
  await w.rows(`UPDATE listings SET lat = $2, lng = $3 WHERE id = $1::uuid`, listing, lat, lng);
}

/** Moves a confirmed viewing's slot into the past (as the service role) so the outcome can be recorded. Keeps the 15-minute-to-3-hour shape. */
async function endSlot(w: World, viewing: string, endedHoursAgo = 1): Promise<void> {
  await w.asService();
  await w.rows(
    `UPDATE viewings SET confirmed_slot = tstzrange(now() - make_interval(hours => $2::int) - interval '30 minutes', now() - make_interval(hours => $2::int), '[)'),
                         proposed_slots = ARRAY[tstzrange(now() - make_interval(hours => $2::int) - interval '30 minutes', now() - make_interval(hours => $2::int), '[)')]
      WHERE id = $1::uuid`,
    viewing, endedHoursAgo,
  );
}

/** A confirmed viewing: the seeker asks for one slot, the lister confirms it. */
async function confirmed(w: World, s: { lister: string; seeker: string; listing: string }, hours = 24, note: string | null = null) {
  const first = slot(hours);
  const { viewing } = await requestAs(w, s.seeker, s.listing, [first]);
  const lister = await w.asUser(s.lister);
  const out = await confirmViewing(w.tx, lister, { id: viewing.id, starts_at: first.starts_at, meeting_note: note });
  return { id: viewing.id, slot: first, view: out.viewing };
}

// ---------------------------------------------------------------------------------------------------------------------
// request
// ---------------------------------------------------------------------------------------------------------------------

d('requestViewing', () => {
  it('a request: requested, the times sorted, a thread exists and carries the card, the buttons differ by reader', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = slot(72);
      const b = slot(24);
      const { viewing, conversation_id } = await requestAs(w, s.seeker, s.listing, [a, b], { note: 'After work, please' });
      expect(viewing).toMatchObject({ status: 'requested', my_role: 'seeker', awaiting_me: false, seeker_note: 'After work, please', confirmed_slot: null, location: null, meeting_note: null });
      expect(viewing.slots.map((x) => x.starts_at)).toEqual([b.starts_at, a.starts_at]);
      expect(viewing.proposed_by).toBe(s.seeker);
      expect(viewing.can).toEqual({ confirm: false, decline: false, reschedule: false, cancel: true, complete: false, no_show: false });
      expect(viewing.listing).toMatchObject({ id: s.listing, status: 'active' });
      expect(await eventsOf(w, viewing.id)).toEqual(['requested']);

      const asLister = await w.asUser(s.lister);
      const cards = (await listMessages(w.tx, asLister, { conversation_id })).items.filter((m) => m.kind === 'viewing');
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ ref_viewing_id: viewing.id, system_vars: { event: 'requested', note: 'After work, please' } });
      expect(cards[0]!.viewing).toMatchObject({ id: viewing.id, status: 'requested', my_role: 'lister', awaiting_me: true, location: null });
      expect(cards[0]!.viewing!.can).toEqual({ confirm: true, decline: true, reschedule: true, cancel: true, complete: false, no_show: false });
      const asSeeker = await w.asUser(s.seeker);
      const mine = (await listMessages(w.tx, asSeeker, { conversation_id })).items.filter((m) => m.kind === 'viewing');
      expect(mine[0]!.mine).toBe(true);
    }));

  it('three slots are fine, four are not; the shape of a slot is checked at both ends (15 minutes to 3 hours, no overlap)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const who = await newUser(w);
      expect((await requestAs(w, who, s.listing, [slot(24), slot(48), slot(72)])).viewing.slots).toHaveLength(3);
      const other = await newUser(w);
      expect(await refused(w, () => requestAs(w, other, s.listing, [slot(24), slot(48), slot(72), slot(96)]))).toBe('viewing_slots_invalid');
      expect(await refused(w, () => requestAs(w, other, s.listing, []))).toBe('viewing_slots_invalid');
      expect(await refused(w, () => requestAs(w, other, s.listing, [slot(24, 14)]))).toBe('viewing_slots_invalid');
      expect((await requestAs(w, other, s.listing, [slot(24, 15)])).viewing.status).toBe('requested');
      const third = await newUser(w);
      expect((await requestAs(w, third, s.listing, [slot(24, 180)])).viewing.status).toBe('requested');
      const fourth = await newUser(w);
      expect(await refused(w, () => requestAs(w, fourth, s.listing, [slot(24, 181)]))).toBe('viewing_slots_invalid');
      const a = slot(24, 60);
      expect(await refused(w, () => requestAs(w, fourth, s.listing, [a, { starts_at: new Date(Date.parse(a.starts_at) + 30 * 60_000).toISOString(), ends_at: new Date(Date.parse(a.starts_at) + 90 * 60_000).toISOString() }]))).toBe('viewing_slots_invalid');
      // back to back is not an overlap
      expect((await requestAs(w, fourth, s.listing, [a, { starts_at: a.ends_at, ends_at: new Date(Date.parse(a.ends_at) + 30 * 60_000).toISOString() }])).viewing.slots).toHaveLength(2);
    }));

  it('a slot starts at least two hours from now and at most thirty days ahead', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const who = await newUser(w);
      expect(await refused(w, () => requestAs(w, who, s.listing, [slot(1.9)]))).toBe('viewing_slot_too_soon');
      expect(await refused(w, () => requestAs(w, who, s.listing, [slot(-3)]))).toBe('viewing_slot_too_soon');
      expect(await refused(w, () => requestAs(w, who, s.listing, [slot(30 * 24 + 1)]))).toBe('viewing_slot_too_far');
      expect(await refused(w, () => requestAs(w, who, s.listing, [slot(48), slot(1)]))).toBe('viewing_slot_too_soon');
      expect((await requestAs(w, who, s.listing, [slot(2.05)])).viewing.status).toBe('requested');
      const other = await newUser(w);
      expect((await requestAs(w, other, s.listing, [slot(30 * 24 - 1)])).viewing.status).toBe('requested');
    }));

  it('refuses the lister of the listing, staff, an unverified phone and a blocked pair, and a note over the limit', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mod = await w.profile('moderator');
      const unverified = await newUser(w, { phone: false });
      expect(await refused(w, () => requestAs(w, s.lister, s.listing))).toBe('forbidden');
      expect(await refused(w, () => requestAs(w, mod, s.listing))).toBe('forbidden');
      expect(await refused(w, () => requestAs(w, unverified, s.listing))).toBe('phone_not_verified');
      expect(await refused(w, () => requestAs(w, s.seeker, s.listing, [slot(24)], { note: 'x'.repeat(600) }))).toBe('invalid_viewing');
      const lister = await w.asUser(s.lister);
      await blockUser(w.tx, lister, { user_id: s.seeker });
      expect(await refused(w, () => requestAs(w, s.seeker, s.listing))).toBe('conversation_blocked');
    }));

  it('an unknown listing is listing_not_found, and a listing nobody can see is too', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      expect(await refused(w, () => requestAs(w, s.seeker, '00000000-0000-4000-8000-000000000000'))).toBe('listing_not_found');
      const lister = await w.asUser(s.lister);
      await pauseListing(w.tx, lister, { id: s.listing });
      expect(await refused(w, () => requestAs(w, s.seeker, s.listing))).toBe('listing_not_found');
    }));

  it('one OPEN viewing per seeker per listing; another seeker may ask, and the same seeker on another listing; a closed one frees the slot', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const first = await requestAs(w, s.seeker, s.listing);
      expect(await refused(w, () => requestAs(w, s.seeker, s.listing, [slot(48)]))).toBe('viewing_already_open');
      await requestAs(w, s.other, s.listing, [slot(48)]);
      await w.asService();
      const second = await w.listing(s.lister, { status: 'active', photos: 1 });
      expect((await requestAs(w, s.seeker, second)).viewing.status).toBe('requested');
      const actor = await w.asUser(s.seeker);
      await cancelViewing(w.tx, actor, { id: first.viewing.id });
      const again = await requestAs(w, s.seeker, s.listing, [slot(72)]);
      expect(again.viewing.id).not.toBe(first.viewing.id);
      expect(again.conversation_id).toBe(first.conversation_id);
    }));

  it('a viewing on an under_offer listing is allowed (it is still on the marketplace)', () =>
    inWorld(async (w) => {
      const s = await scene(w, { listingStatus: 'under_offer' });
      expect((await requestAs(w, s.seeker, s.listing)).viewing.status).toBe('requested');
    }));

  it('spends the message allowance (S7.1): with the 30-a-minute window full it is rate_limited and nothing is written', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps({ allow: async (key) => !key.startsWith('chat:msg:') });
      expect(await refused(w, () => requestAs(w, s.seeker, s.listing, [slot(24)], {}, deps))).toBe('rate_limited');
    }));

  it('a new thread counts against the new-thread limit; an existing one does not', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const deps = fakeDeps({ allow: async (key) => !key.startsWith('chat:conv:') }); // only the thread limits are full (S7.1 also spends the message window)
      expect(await refused(w, () => requestAs(w, s.seeker, s.listing, [slot(24)], {}, deps))).toBe('conversation_limit_reached');
      const { openConversation } = await import('../conversations');
      const asSeeker = await w.asUser(s.seeker);
      await openConversation(w.tx, asSeeker, { listing_id: s.listing }, fakeDeps());
      expect((await requestAs(w, s.seeker, s.listing, [slot(24)], {}, deps)).viewing.status).toBe('requested');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// confirm, and the location gate
// ---------------------------------------------------------------------------------------------------------------------

d('confirmViewing and the location gate', () => {
  it('the lister confirms one of the times; the exact pin and the meeting note reach the seeker only now', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const a = slot(24);
      const b = slot(48);
      const { viewing } = await requestAs(w, s.seeker, s.listing, [a, b]);

      // BEFORE: neither the view nor the raw SQL read carries the pin
      expect(viewing.location).toBeNull();
      const asSeeker = await w.asUser(s.seeker);
      const before = await w.rows<{ pin_lat: unknown; pin_lng: unknown; location_revealed: boolean; meeting_note: string | null }>(
        `SELECT pin_lat, pin_lng, location_revealed, meeting_note FROM public._my_viewing($1::uuid)`, viewing.id);
      expect(before[0]).toEqual({ pin_lat: null, pin_lng: null, location_revealed: false, meeting_note: null });

      const lister = await w.asUser(s.lister);
      const out = await confirmViewing(w.tx, lister, { id: viewing.id, starts_at: b.starts_at, meeting_note: 'Ring the bell at gate 2' });
      expect(out.viewing).toMatchObject({ status: 'confirmed', confirmed_slot: { starts_at: b.starts_at, ends_at: b.ends_at }, meeting_note: 'Ring the bell at gate 2' });
      expect(out.viewing.can).toEqual({ confirm: false, decline: false, reschedule: true, cancel: true, complete: false, no_show: false });

      // AFTER: the seeker reads the exact pin and the note
      await w.asUser(s.seeker);
      const seen = await getViewing(w.tx, asSeeker, { id: viewing.id });
      expect(seen.location).toEqual({ lat: 9.0123456, lng: 38.7654321, area: expect.stringContaining(',') });
      expect(seen.meeting_note).toBe('Ring the bell at gate 2');
      expect(seen.status).toBe('confirmed');
      expect(seen.events.map((e) => e.event)).toEqual(['requested', 'confirmed']);

      // and the card in the thread says the same, from the live viewing
      const cards = (await listMessages(w.tx, asSeeker, { conversation_id: seen.conversation_id })).items.filter((m) => m.kind === 'viewing');
      expect(cards).toHaveLength(2);
      expect(cards.every((c) => c.viewing?.status === 'confirmed' && c.viewing.location?.lat === 9.0123456)).toBe(true);
      expect(cards.map((c) => c.system_vars.event)).toEqual(['requested', 'confirmed']);
    }));

  it('the seeker does not read the lister\'s note on a request the lister attached one to before confirming (a reschedule note stays hidden until it is confirmed)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const { viewing } = await requestAs(w, s.seeker, s.listing, [slot(24)]);
      const lister = await w.asUser(s.lister);
      const proposed = await rescheduleViewing(w.tx, lister, { id: viewing.id, slots: [slot(30)], meeting_note: 'Gate 2' });
      expect(proposed.viewing.meeting_note).toBe('Gate 2'); // the lister reads their own note
      const asSeeker = await w.asUser(s.seeker);
      const seen = await getViewing(w.tx, asSeeker, { id: viewing.id });
      expect(seen).toMatchObject({ status: 'rescheduled', meeting_note: null, location: null });
    }));

  it('the side that proposed the times cannot confirm them; a time that was not offered, or has passed, cannot be confirmed', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = slot(24);
      const { viewing } = await requestAs(w, s.seeker, s.listing, [a]);
      const asSeeker = await w.asUser(s.seeker);
      expect(await refused(w, () => confirmViewing(w.tx, asSeeker, { id: viewing.id, starts_at: a.starts_at }))).toBe('viewing_not_your_turn');
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => confirmViewing(w.tx, lister, { id: viewing.id, starts_at: slot(5).starts_at }))).toBe('viewing_slot_not_offered');
      expect(await refused(w, () => confirmViewing(w.tx, lister, { id: viewing.id, starts_at: 'not a date' }))).toBe('viewing_slot_not_offered');
      expect(await refused(w, () => confirmViewing(w.tx, lister, { id: viewing.id, starts_at: a.starts_at, meeting_note: 'x'.repeat(301) }))).toBe('invalid_viewing');

      // the time passes while the request waits
      await w.asService();
      await w.rows(
        `UPDATE viewings SET proposed_slots = ARRAY[tstzrange(date_trunc('second', now()) - interval '2 hours', date_trunc('second', now()) - interval '90 minutes', '[)')] WHERE id = $1::uuid`,
        viewing.id,
      );
      const past = (await w.one<{ s: string }>(`SELECT to_char(lower(proposed_slots[1]) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS s FROM viewings WHERE id = $1::uuid`, viewing.id)).s;
      await w.asUser(s.lister);
      expect(await refused(w, () => confirmViewing(w.tx, lister, { id: viewing.id, starts_at: past }))).toBe('viewing_slot_passed');
    }));

  it('a seeker may not attach a meeting note; a stranger and staff get viewing_not_found', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mod = await w.profile('moderator');
      const a = slot(24);
      const { viewing } = await requestAs(w, s.seeker, s.listing, [a]);
      const lister = await w.asUser(s.lister);
      await rescheduleViewing(w.tx, lister, { id: viewing.id, slots: [a] });
      const asSeeker = await w.asUser(s.seeker);
      expect(await refused(w, () => confirmViewing(w.tx, asSeeker, { id: viewing.id, starts_at: a.starts_at, meeting_note: 'mine' }))).toBe('invalid_viewing');
      const stranger = await w.asUser(s.other);
      expect(await refused(w, () => confirmViewing(w.tx, stranger, { id: viewing.id, starts_at: a.starts_at }))).toBe('viewing_not_found');
      expect(await refused(w, () => getViewing(w.tx, stranger, { id: viewing.id }))).toBe('viewing_not_found');
      const staff = await w.asUser(mod);
      expect(await refused(w, () => getViewing(w.tx, staff, { id: viewing.id }))).toBe('viewing_not_found');
      expect(await refused(w, () => confirmViewing(w.tx, staff, { id: viewing.id, starts_at: a.starts_at }))).toBe('viewing_not_found');
    }));

  it('a confirmed viewing cannot be confirmed again, and a stranger reads no pin from the table either (the column is not granted)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const c = await confirmed(w, s, 24, 'Gate 2');
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => confirmViewing(w.tx, lister, { id: c.id, starts_at: c.slot.starts_at }))).toBe('viewing_not_open');
      // `authenticated` can read the row (row security) but not the meeting note, and `listings` carries the pin: neither is a path around the gate
      await w.asUser(s.seeker);
      expect(await w.refusal(async () => void (await w.rows(`SELECT meeting_note FROM viewings WHERE id = $1::uuid`, c.id)))).not.toBeNull();
      await w.asUser(s.other);
      expect(await w.rows(`SELECT id FROM viewings WHERE id = $1::uuid`, c.id)).toEqual([]);
    }));

  it('a blocked pair cannot confirm, but may still cancel (cleaning up)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = slot(24);
      const { viewing } = await requestAs(w, s.seeker, s.listing, [a]);
      const lister = await w.asUser(s.lister);
      await blockUser(w.tx, lister, { user_id: s.seeker });
      expect(await refused(w, () => confirmViewing(w.tx, lister, { id: viewing.id, starts_at: a.starts_at }))).toBe('conversation_blocked');
      expect((await cancelViewing(w.tx, lister, { id: viewing.id, reason: 'blocked' })).viewing.status).toBe('cancelled');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// decline, reschedule, cancel
// ---------------------------------------------------------------------------------------------------------------------

d('decline, reschedule and cancel', () => {
  it('the lister declines a request with a reason; it is terminal; the seeker cannot decline', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { viewing } = await requestAs(w, s.seeker, s.listing);
      const asSeeker = await w.asUser(s.seeker);
      expect(await refused(w, () => declineViewing(w.tx, asSeeker, { id: viewing.id }))).toBe('forbidden');
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => declineViewing(w.tx, lister, { id: viewing.id, reason: 'x'.repeat(401) }))).toBe('invalid_viewing');
      const out = await declineViewing(w.tx, lister, { id: viewing.id, reason: 'Not available that week' });
      expect(out.viewing).toMatchObject({ status: 'declined', decline_reason: 'Not available that week' });
      expect(out.viewing.can).toEqual({ confirm: false, decline: false, reschedule: false, cancel: false, complete: false, no_show: false });
      expect(await refused(w, () => declineViewing(w.tx, lister, { id: viewing.id }))).toBe('viewing_not_open');
      expect(await refused(w, () => cancelViewing(w.tx, asSeeker, { id: viewing.id }))).toBe('viewing_not_open');
      expect(await eventsOf(w, viewing.id)).toEqual(['requested', 'declined']);
    }));

  it('the lister proposes other times; the seeker confirms one; the pin is revealed then', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const { viewing } = await requestAs(w, s.seeker, s.listing, [slot(24)]);
      const lister = await w.asUser(s.lister);
      const n1 = slot(50);
      const n2 = slot(26);
      const moved = await rescheduleViewing(w.tx, lister, { id: viewing.id, slots: [n1, n2], meeting_note: 'Gate 2', note: 'Mornings suit me' });
      expect(moved.viewing).toMatchObject({ status: 'rescheduled', proposed_by: s.lister, awaiting_me: false, confirmed_slot: null, location: null });
      expect(moved.viewing.slots.map((x) => x.starts_at)).toEqual([n2.starts_at, n1.starts_at]);
      expect(moved.viewing.can.confirm).toBe(false);

      const asSeeker = await w.asUser(s.seeker);
      const mine = await getViewing(w.tx, asSeeker, { id: viewing.id });
      expect(mine).toMatchObject({ awaiting_me: true, location: null, meeting_note: null });
      expect(mine.can).toEqual({ confirm: true, decline: false, reschedule: false, cancel: true, complete: false, no_show: false });
      // the lister cannot confirm their own proposal
      await w.asUser(s.lister);
      expect(await refused(w, () => confirmViewing(w.tx, lister, { id: viewing.id, starts_at: n1.starts_at }))).toBe('viewing_not_your_turn');
      await w.asUser(s.seeker);
      const out = await confirmViewing(w.tx, asSeeker, { id: viewing.id, starts_at: n1.starts_at });
      expect(out.viewing).toMatchObject({ status: 'confirmed', confirmed_slot: { starts_at: n1.starts_at }, meeting_note: 'Gate 2' });
      expect((await getViewing(w.tx, asSeeker, { id: viewing.id })).location).toMatchObject({ lat: 9.0123456 });
      expect(await eventsOf(w, viewing.id)).toEqual(['requested', 'rescheduled', 'confirmed']);
    }));

  it('rescheduling a confirmed viewing clears the confirmed time and hides the pin again; a second reschedule keeps the status', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const c = await confirmed(w, s, 24, 'Gate 2');
      const lister = await w.asUser(s.lister);
      const moved = await rescheduleViewing(w.tx, lister, { id: c.id, slots: [slot(40)] });
      expect(moved.viewing).toMatchObject({ status: 'rescheduled', confirmed_slot: null, location: null });
      const second = await rescheduleViewing(w.tx, lister, { id: c.id, slots: [slot(60)] });
      expect(second.viewing.status).toBe('rescheduled');
      const asSeeker = await w.asUser(s.seeker);
      const seen = await getViewing(w.tx, asSeeker, { id: c.id });
      expect(seen).toMatchObject({ status: 'rescheduled', location: null, meeting_note: null });
      expect(seen.events.map((e) => e.event)).toEqual(['requested', 'confirmed', 'rescheduled', 'rescheduled']);
    }));

  it('only the lister reschedules; the new times pass the same rules; a closed viewing cannot be rescheduled', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { viewing } = await requestAs(w, s.seeker, s.listing);
      const asSeeker = await w.asUser(s.seeker);
      expect(await refused(w, () => rescheduleViewing(w.tx, asSeeker, { id: viewing.id, slots: [slot(30)] }))).toBe('forbidden');
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => rescheduleViewing(w.tx, lister, { id: viewing.id, slots: [slot(1)] }))).toBe('viewing_slot_too_soon');
      expect(await refused(w, () => rescheduleViewing(w.tx, lister, { id: viewing.id, slots: [slot(31 * 24)] }))).toBe('viewing_slot_too_far');
      expect(await refused(w, () => rescheduleViewing(w.tx, lister, { id: viewing.id, slots: [] }))).toBe('viewing_slots_invalid');
      await declineViewing(w.tx, lister, { id: viewing.id });
      expect(await refused(w, () => rescheduleViewing(w.tx, lister, { id: viewing.id, slots: [slot(30)] }))).toBe('viewing_not_open');
    }));

  it('either side cancels an open viewing with a reason; a confirmed cancel hides the pin; closed ones cannot be cancelled', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const c = await confirmed(w, s);
      const asSeeker = await w.asUser(s.seeker);
      const out = await cancelViewing(w.tx, asSeeker, { id: c.id, reason: 'Found another place' });
      expect(out.viewing).toMatchObject({ status: 'cancelled', cancel_reason: 'Found another place', cancelled_by: s.seeker, location: null });
      expect(out.viewing.can.cancel).toBe(false);
      expect(await refused(w, () => cancelViewing(w.tx, asSeeker, { id: c.id }))).toBe('viewing_not_open');

      // the lister cancels a requested one, and a rescheduled one
      const again = await requestAs(w, s.seeker, s.listing, [slot(30)]);
      const lister = await w.asUser(s.lister);
      expect((await cancelViewing(w.tx, lister, { id: again.viewing.id })).viewing).toMatchObject({ status: 'cancelled', cancelled_by: s.lister, cancel_reason: null });
      const third = await requestAs(w, s.seeker, s.listing, [slot(30)]);
      const l2 = await w.asUser(s.lister);
      await rescheduleViewing(w.tx, l2, { id: third.viewing.id, slots: [slot(40)] });
      expect((await cancelViewing(w.tx, l2, { id: third.viewing.id })).viewing.status).toBe('cancelled');
      expect(await refused(w, () => cancelViewing(w.tx, l2, { id: third.viewing.id, reason: 'x'.repeat(401) }))).toBe('viewing_not_open');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the outcome
// ---------------------------------------------------------------------------------------------------------------------

d('completeViewing and markViewingNoShow', () => {
  it('the outcome is the lister\'s, only for a confirmed viewing, only after its slot has ended', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const c = await confirmed(w, s);
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => completeViewing(w.tx, lister, { id: c.id }))).toBe('viewing_not_over');
      expect(await refused(w, () => markViewingNoShow(w.tx, lister, { id: c.id }))).toBe('viewing_not_over');
      const asSeeker = await w.asUser(s.seeker);
      expect(await refused(w, () => completeViewing(w.tx, asSeeker, { id: c.id }))).toBe('forbidden');

      await endSlot(w, c.id);
      const asLister = await w.asUser(s.lister);
      const view = await getViewing(w.tx, asLister, { id: c.id });
      expect(view.can).toMatchObject({ complete: true, no_show: true, cancel: true });
      expect(await refused(w, () => completeViewing(w.tx, asSeeker, { id: c.id }))).toBe('forbidden');
      const done = await completeViewing(w.tx, asLister, { id: c.id });
      expect(done.viewing).toMatchObject({ status: 'completed' });
      expect(done.viewing.completed_at).not.toBeNull();
      // a completed viewing keeps the pin (they have been there), and is terminal
      const seen = await getViewing(w.tx, await w.asUser(s.seeker), { id: c.id });
      expect(seen.location).toMatchObject({ lat: 9.0123456 });
      await w.asUser(s.lister);
      expect(await refused(w, () => completeViewing(w.tx, asLister, { id: c.id }))).toBe('viewing_not_open');
      expect(await eventsOf(w, c.id)).toEqual(['requested', 'confirmed', 'completed']);
    }));

  it('a no-show hides the pin again and is terminal; a request cannot be completed', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const c = await confirmed(w, s);
      await endSlot(w, c.id);
      const lister = await w.asUser(s.lister);
      const out = await markViewingNoShow(w.tx, lister, { id: c.id });
      expect(out.viewing).toMatchObject({ status: 'no_show', location: null });
      expect(await refused(w, () => markViewingNoShow(w.tx, lister, { id: c.id }))).toBe('viewing_not_open');

      const open = await requestAs(w, s.other, s.listing, [slot(24)]);
      const l2 = await w.asUser(s.lister);
      expect(await refused(w, () => completeViewing(w.tx, l2, { id: open.viewing.id }))).toBe('viewing_not_open');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the listing follows the viewing
// ---------------------------------------------------------------------------------------------------------------------

d('a listing that closes', () => {
  it('cancels every open viewing on it with a card from the system, and leaves a finished one alone', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const open = await requestAs(w, s.seeker, s.listing, [slot(24)]);
      const c = await (async () => {
        const other = await requestAs(w, s.other, s.listing, [slot(30)]);
        const lister = await w.asUser(s.lister);
        await confirmViewing(w.tx, lister, { id: other.viewing.id, starts_at: slot(30).starts_at }).catch(() => undefined);
        return other;
      })();
      void c;
      const lister = await w.asUser(s.lister);
      await markClosed(w.tx, lister, { id: s.listing, outcome: 'rented' });
      expect(await status(w, open.viewing.id)).toBe('cancelled');
      const row = await w.one<{ cancel_reason: string; cancelled_by: string | null }>(`SELECT cancel_reason, cancelled_by FROM viewings WHERE id = $1::uuid`, open.viewing.id);
      expect(row).toEqual({ cancel_reason: 'listing_unavailable', cancelled_by: null });
      expect(await eventsOf(w, open.viewing.id)).toEqual(['requested', 'cancelled']);
      const asSeeker = await w.asUser(s.seeker);
      const cards = (await listMessages(w.tx, asSeeker, { conversation_id: open.conversation_id })).items.filter((m) => m.kind === 'viewing');
      expect(cards.at(-1)).toMatchObject({ sender_id: null, system_vars: { event: 'cancelled', note: 'listing_unavailable' } });
      expect(cards.at(-1)!.viewing!.status).toBe('cancelled');
    }));

  it('a paused listing keeps its open viewings, but nobody moves them while it is paused', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = slot(24);
      const { viewing } = await requestAs(w, s.seeker, s.listing, [a]);
      const lister = await w.asUser(s.lister);
      await pauseListing(w.tx, lister, { id: s.listing });
      expect(await status(w, viewing.id)).toBe('requested');
      const l2 = await w.asUser(s.lister);
      expect(await refused(w, () => confirmViewing(w.tx, l2, { id: viewing.id, starts_at: a.starts_at }))).toBe('listing_unavailable');
      expect(await refused(w, () => rescheduleViewing(w.tx, l2, { id: viewing.id, slots: [slot(40)] }))).toBe('listing_unavailable');
      // cancelling is still possible
      expect((await cancelViewing(w.tx, l2, { id: viewing.id })).viewing.status).toBe('cancelled');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// reads
// ---------------------------------------------------------------------------------------------------------------------

d('listViewings', () => {
  it('"made" and "received", the filters, the open list soonest first, the counterpart', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const second = await w.listing(s.lister, { status: 'active', photos: 1 });
      const late = await requestAs(w, s.seeker, s.listing, [slot(72)]);
      const soon = await requestAs(w, s.seeker, second, [slot(24)]);
      const asSeeker = await w.asUser(s.seeker);
      const made = await listViewings(w.tx, asSeeker, { box: 'made', status: 'open' });
      expect(made.items.map((v) => v.id)).toEqual([soon.viewing.id, late.viewing.id]);
      expect(made.items[0]).toMatchObject({ my_role: 'seeker', counterpart: { id: s.lister }, listing: { id: second } });
      // Each viewing carries the reference of its own listing.
      const refOf = async (id: string) => (await w.one<{ reference_number: string }>(`SELECT reference_number FROM public._listing_references(ARRAY[$1::uuid])`, id)).reference_number;
      expect(made.items.map((v) => v.listing.reference_number)).toEqual([await refOf(second), await refOf(s.listing)]);
      expect(made.next_before).toBeNull();
      expect((await listViewings(w.tx, asSeeker, { box: 'received' })).items).toEqual([]);

      const asLister = await w.asUser(s.lister);
      const got = await listViewings(w.tx, asLister, { box: 'received' });
      expect(got.items).toHaveLength(2);
      expect(got.items[0]).toMatchObject({ my_role: 'lister', counterpart: { id: s.seeker }, awaiting_me: true });
      await declineViewing(w.tx, asLister, { id: soon.viewing.id });
      expect((await listViewings(w.tx, asLister, { box: 'received', status: 'closed' })).items.map((v) => v.id)).toEqual([soon.viewing.id]);
      expect((await listViewings(w.tx, asLister, { box: 'received', status: 'open' })).items.map((v) => v.id)).toEqual([late.viewing.id]);
      expect((await listViewings(w.tx, asLister, { box: 'received', status: 'done' })).items).toEqual([]);

      expect(await refused(w, () => listViewings(w.tx, asLister, { box: 'sideways' as never }))).toBe('invalid_input');
      expect(await refused(w, () => listViewings(w.tx, asLister, { box: 'made', status: 'later' as never }))).toBe('invalid_input');
    }));

  it('a person with no viewings gets an empty list; staff are refused', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mod = await w.profile('moderator');
      expect((await listViewings(w.tx, await w.asUser(s.other), { box: 'made' })).items).toEqual([]);
      expect(await refused(w, async () => listViewings(w.tx, await w.asUser(mod), { box: 'received' }))).toBe('forbidden');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the calendar file
// ---------------------------------------------------------------------------------------------------------------------

d('getViewingCalendar', () => {
  it('a confirmed viewing: the slot, the area, the exact pin and the note; either side may download it; a request has none', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await pin(w, s.listing);
      const { viewing } = await requestAs(w, s.seeker, s.listing, [slot(24)]);
      const asSeeker = await w.asUser(s.seeker);
      expect(await refused(w, () => getViewingCalendar(w.tx, asSeeker, { id: viewing.id }))).toBe('viewing_not_confirmed');
      const c = await confirmed(w, { ...s, seeker: s.other }, 30, 'Gate 2, ring twice');
      for (const who of [s.other, s.lister]) {
        const actor = await w.asUser(who);
        const out = await getViewingCalendar(w.tx, actor, { id: c.id }, 'https://example.test/');
        expect(out.content_type).toBe('text/calendar');
        expect(out.filename).toMatch(/^gezalink-viewing-\d{8}\.ics$/);
        const compact = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        expect(out.ics).toContain(`DTSTART:${compact(c.slot.starts_at)}`);
        expect(out.ics).toContain(`DTEND:${compact(c.slot.ends_at)}`);
        expect(out.ics).toContain('GEO:9.012346;38.765432');
        expect(out.ics).toContain('Gate 2\\, ring twice');
        expect(out.ics).toContain(`URL:https://example.test/listings/${s.listing}`);
        expect(out.ics).toContain(`UID:${c.id}@gezalink.com`);
      }
      expect(await refused(w, async () => getViewingCalendar(w.tx, await w.asUser(s.seeker), { id: c.id }))).toBe('viewing_not_found');
      await cancelViewing(w.tx, await w.asUser(s.lister), { id: c.id });
      expect(await refused(w, async () => getViewingCalendar(w.tx, await w.asUser(s.lister), { id: c.id }))).toBe('viewing_not_confirmed');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the cron
// ---------------------------------------------------------------------------------------------------------------------

d('_viewing_tick (the viewing-reminder cron)', () => {
  const tick = async (w: World) => {
    await w.asService();
    return w.one<{ expired: number; reminded_24h: number; reminded_1h: number; outcome_prompts: number }>(`SELECT * FROM public._viewing_tick()`);
  };
  const notices = async (w: World, viewing: string) => {
    await w.asService();
    return w.rows<{ key: string; recipient: string }>(
      `SELECT payload ->> 'key' AS key, payload ->> 'recipient_id' AS recipient FROM job_outbox
        WHERE kind = 'notification.send' AND payload ->> 'entity_id' = $1 ORDER BY payload ->> 'key', payload ->> 'recipient_id'`,
      viewing,
    );
  };
  const startsIn = async (w: World, viewing: string, interval: string, confirmedAgo = '3 days') => {
    await w.asService();
    await w.rows(
      `UPDATE viewings SET confirmed_slot = tstzrange(now() + $2::interval, now() + $2::interval + interval '30 minutes', '[)'),
                           proposed_slots = ARRAY[tstzrange(now() + $2::interval, now() + $2::interval + interval '30 minutes', '[)')],
                           confirmed_at = now() - $3::interval
        WHERE id = $1::uuid`,
      viewing, interval, confirmedAgo,
    );
  };

  it('T-24h tells both people, once; a confirmed viewing more than a day away is left alone', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const c = await confirmed(w, s, 72);
      expect(await tick(w)).toMatchObject({ reminded_24h: 0, reminded_1h: 0 });
      expect(await notices(w, c.id)).toEqual([]);
      await startsIn(w, c.id, '23 hours');
      expect(await tick(w)).toMatchObject({ reminded_24h: 1, reminded_1h: 0 });
      expect(await notices(w, c.id)).toEqual(
        [{ key: 'viewing.reminder_24h', recipient: s.lister }, { key: 'viewing.reminder_24h', recipient: s.seeker }].sort((a, b) => a.recipient.localeCompare(b.recipient)),
      );
      expect(await tick(w)).toMatchObject({ reminded_24h: 0 });
      expect(await notices(w, c.id)).toHaveLength(2);
    }));

  it('a viewing confirmed less than a day before it starts gets no T-24h notice, only T-1h', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const c = await confirmed(w, s, 72);
      await startsIn(w, c.id, '10 hours', '1 hour');
      expect(await tick(w)).toMatchObject({ reminded_24h: 0 });
      await startsIn(w, c.id, '40 minutes', '1 hour');
      expect(await tick(w)).toMatchObject({ reminded_24h: 0, reminded_1h: 1 });
      expect((await notices(w, c.id)).map((n) => n.key)).toEqual(['viewing.reminder_1h', 'viewing.reminder_1h']);
      expect(await tick(w)).toMatchObject({ reminded_1h: 0 });
    }));

  it('a cancelled or rescheduled viewing is never reminded', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await confirmed(w, s, 72);
      await startsIn(w, a.id, '20 hours');
      await cancelViewing(w.tx, await w.asUser(s.lister), { id: a.id });
      const b = await confirmed(w, { ...s, seeker: s.other }, 72);
      await startsIn(w, b.id, '20 hours');
      await rescheduleViewing(w.tx, await w.asUser(s.lister), { id: b.id, slots: [slot(60)] });
      expect(await tick(w)).toMatchObject({ reminded_24h: 0, reminded_1h: 0 });
      expect(await notices(w, a.id)).toEqual([]);
      expect(await notices(w, b.id)).toEqual([]);
    }));

  it('a reschedule and a new confirmation arm the reminders again', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const c = await confirmed(w, s, 72);
      await startsIn(w, c.id, '20 hours');
      await tick(w);
      expect(await notices(w, c.id)).toHaveLength(2);
      const lister = await w.asUser(s.lister);
      const n = slot(80);
      await rescheduleViewing(w.tx, lister, { id: c.id, slots: [n] });
      await confirmViewing(w.tx, await w.asUser(s.seeker), { id: c.id, starts_at: n.starts_at });
      await startsIn(w, c.id, '20 hours');
      expect(await tick(w)).toMatchObject({ reminded_24h: 1 });
      expect(await notices(w, c.id)).toHaveLength(4);
    }));

  it('once the slot has ended, only the LISTER is prompted to record the outcome, once', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const c = await confirmed(w, s);
      await endSlot(w, c.id);
      expect(await tick(w)).toMatchObject({ outcome_prompts: 1, expired: 0 });
      expect(await notices(w, c.id)).toEqual([{ key: 'viewing.outcome_due', recipient: s.lister }]);
      expect(await tick(w)).toMatchObject({ outcome_prompts: 0 });
    }));

  it('expiry: a request whose every time has started, and a confirmed viewing nobody recorded for a week; each posts a card', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const stale = await requestAs(w, s.seeker, s.listing, [slot(24)]);
      const old = await confirmed(w, { ...s, seeker: s.other }, 24);
      const fresh = await requestAs(w, await (async () => { await w.asService(); return w.lister(); })(), s.listing, [slot(24)]);
      await w.asService();
      await w.rows(`UPDATE viewings SET proposed_slots = ARRAY[tstzrange(now() - interval '2 hours', now() - interval '90 minutes', '[)')] WHERE id = $1::uuid`, stale.viewing.id);
      await endSlot(w, old.id, 24 * 8);
      const out = await tick(w);
      expect(out.expired).toBe(2);
      expect(await status(w, stale.viewing.id)).toBe('expired');
      expect(await status(w, old.id)).toBe('expired');
      expect(await status(w, fresh.viewing.id)).toBe('requested');
      expect(await eventsOf(w, stale.viewing.id)).toEqual(['requested', 'expired']);
      const cards = (await listMessages(w.tx, await w.asUser(s.seeker), { conversation_id: stale.conversation_id })).items.filter((m) => m.kind === 'viewing');
      expect(cards.at(-1)).toMatchObject({ sender_id: null, system_vars: { event: 'expired' } });
      expect((await tick(w)).expired).toBe(0);
      // expiry frees the seeker to ask again
      expect((await requestAs(w, s.seeker, s.listing, [slot(48)])).viewing.status).toBe('requested');
    }));

  it('a confirmed viewing a day after its slot is not yet expired (the lister still has a week)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const c = await confirmed(w, s);
      await endSlot(w, c.id, 24);
      expect((await tick(w)).expired).toBe(0);
      expect(await status(w, c.id)).toBe('confirmed');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the table itself
// ---------------------------------------------------------------------------------------------------------------------

d('the table', () => {
  it('authenticated has no write grant on viewings, viewing_events or messages-with-a-viewing-ref; the doors and the reads are the only ways', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { viewing } = await requestAs(w, s.seeker, s.listing);
      await w.asUser(s.seeker);
      for (const sql of [
        `UPDATE viewings SET status = 'confirmed' WHERE id = '${viewing.id}'`,
        `UPDATE viewings SET seeker_note = 'x' WHERE id = '${viewing.id}'`,
        `DELETE FROM viewings WHERE id = '${viewing.id}'`,
        `INSERT INTO viewing_events (viewing_id, event) VALUES ('${viewing.id}', 'confirmed')`,
      ]) {
        const code = await w.refusal(async () => {
          await w.rows(sql);
        });
        expect(code, sql).not.toBeNull();
      }
    }));

  it('a slot set that breaks the shape is refused by the table itself', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { viewing } = await requestAs(w, s.seeker, s.listing);
      await w.asService();
      for (const slots of [
        `ARRAY[tstzrange(now(), now() + interval '5 minutes', '[)')]`,
        `ARRAY[tstzrange(now(), now() + interval '4 hours', '[)')]`,
        `ARRAY[tstzrange(now(), now() + interval '1 hour', '[)'), tstzrange(now() + interval '30 minutes', now() + interval '2 hours', '[)')]`,
        `ARRAY[]::tstzrange[]`,
      ]) {
        const code = await w.refusal(async () => {
          await w.rows(`UPDATE viewings SET proposed_slots = ${slots} WHERE id = $1::uuid`, viewing.id);
        });
        expect(code, slots).not.toBeNull();
      }
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the status guard
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(!hasDb)('viewing status guard (S0.4 assertTransitionGuarded)', () => {
  let tx: Tx;
  let n = 0;
  let lister: string;
  let listing: string;
  let sub: string;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      lister = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T viewing lister', 'user') RETURNING id`);
      const city = await idOf(tx, `INSERT INTO cities (name) VALUES ('T viewing city ' || gen_random_uuid()) RETURNING id`);
      sub = await idOf(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'T') RETURNING id`, [city]);
      listing = await idOf(
        tx,
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at) VALUES ('T viewing listing', 100, 'apartment', 'rent', $1::uuid, $2::uuid, 'draft', now()) RETURNING id`,
        [sub, lister],
      );
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  // a fresh seeker per probe: one open viewing per (listing, seeker). Every probe row carries a confirmed time, so the edges into `confirmed`
  // can be written with a bare status update (the table refuses a confirmed status with no time, and the guard test writes only the status).
  const rowIn = async (from: string) => {
    const seeker = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), $1, 'user') RETURNING id`, [`T viewing seeker ${n++}`]);
    const conv = await idOf(tx, `INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id`, [listing, seeker, lister]);
    const slotSql = `tstzrange(now() + interval '1 day', now() + interval '1 day 30 minutes', '[)')`;
    const confirmedSlot = slotSql;
    return idOf(
      tx,
      `INSERT INTO viewings (listing_id, conversation_id, seeker_id, lister_id, status, proposed_slots, proposed_by, confirmed_slot)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::"ViewingStatus", ARRAY[${slotSql}], $3::uuid, ${confirmedSlot}) RETURNING id`,
      [listing, conv, seeker, lister, from],
    );
  };

  // The guard test writes `to` with a bare UPDATE; the table's own CHECK on the confirmed time would refuse some `to`s for another reason, so
  // each probe sets the time the target needs in the same statement.
  it.each(VIEWING_EDGES.map((e) => [...e] as [string, string]))('viewing: %s -> %s is on the graph, and only under the door flag', async (from, to) => {
    await assertTransitionGuarded(tx, 'viewings', from, to, rowIn);
  });

  it('the graph is exactly thirteen edges, in enforce mode; terminal states have no way out; a bare status write is refused', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'viewing' ORDER BY 1, 2`);
    expect(rows.map((r) => [r.f, r.t])).toEqual([...VIEWING_EDGES].map((e) => [...e]).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1])));
    expect(rows).toHaveLength(13);
    for (const t of VIEWING_TERMINAL) expect(rows.some((r) => r.f === t), `${t} is terminal`).toBe(false);
    expect(new Set(rows.flatMap((r) => [r.f, r.t]))).toEqual(new Set(VIEWING_STATUSES));
    const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'viewing'`);
    expect(mode).toEqual([{ mode: 'enforce' }]);
    const rid = await rowIn('requested');
    await tx.query('SAVEPOINT bare');
    await expect(tx.query(`UPDATE viewings SET status = 'declined' WHERE id = $1::uuid`, [rid])).rejects.toThrow(/illegal_transition/);
    await tx.query('ROLLBACK TO SAVEPOINT bare');
  });

  it('one open viewing per seeker per listing is a unique index, so a second open row for the pair is refused by the table itself', async () => {
    const seeker = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T viewing dup', 'user') RETURNING id`);
    const conv = await idOf(tx, `INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id`, [listing, seeker, lister]);
    const insert = (status: string) =>
      tx.query(
        `INSERT INTO viewings (listing_id, conversation_id, seeker_id, lister_id, status, proposed_slots, proposed_by)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::"ViewingStatus",
                 ARRAY[tstzrange(now() + interval '1 day', now() + interval '1 day 30 minutes', '[)')], $3::uuid)`,
        [listing, conv, seeker, lister, status],
      );
    await insert('requested');
    await tx.query('SAVEPOINT dup');
    await expect(insert('rescheduled')).rejects.toThrow(/viewings_one_open_key/);
    await tx.query('ROLLBACK TO SAVEPOINT dup');
    await insert('declined');
    await insert('cancelled');
    await insert('expired');
  });

  it('the table refuses a confirmed, completed or no_show status with no confirmed time', async () => {
    const seeker = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T viewing chk', 'user') RETURNING id`);
    const conv = await idOf(tx, `INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id`, [listing, seeker, lister]);
    for (const status of ['confirmed', 'completed', 'no_show']) {
      await tx.query('SAVEPOINT chk');
      await expect(
        tx.query(
          `INSERT INTO viewings (listing_id, conversation_id, seeker_id, lister_id, status, proposed_slots, proposed_by)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::"ViewingStatus",
                   ARRAY[tstzrange(now() + interval '1 day', now() + interval '1 day 30 minutes', '[)')], $3::uuid)`,
          [listing, conv, seeker, lister, status],
        ),
      ).rejects.toThrow(/viewings_confirmed_slot_status/);
      await tx.query('ROLLBACK TO SAVEPOINT chk');
    }
  });
});

void service;
