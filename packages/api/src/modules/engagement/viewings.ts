/**
 * `engagement` — viewings (S5.3, spec `engagement.md` §3).
 *
 * A seeker asks to see a listing and proposes one to three times (each 15 minutes to 3 hours, none overlapping, starting 2 hours to 30 days
 * from now). The lister confirms one, or proposes other times (`rescheduled`), which the seeker then confirms; either side may cancel while
 * the viewing is open; the lister records the outcome (completed or no-show) once the slot has ended. A request nobody can confirm any more
 * (every time has started) and a confirmed viewing with no recorded outcome seven days after its slot are closed by the cron as `expired`.
 *
 * The status has no TypeScript writer: it moves only through the SQL doors of migration `20261208100000_v2_viewings` (`_request_viewing`,
 * `_confirm_viewing`, `_decline_viewing`, `_reschedule_viewing`, `_cancel_viewing`, `_finish_viewing`, the cron's `_viewing_tick` and a
 * trigger on `listings`), under the guard entity `viewing` in `enforce`. Every step also writes a `viewing_events` row and posts a `viewing`
 * card into the thread, in the same transaction. This file authorizes with the matrix, applies the Redis limit that opens a thread, calls
 * the door and shapes the answer.
 *
 * THE LOCATION GATE: the exact pin and the lister's meeting note come out of SQL (`_my_viewing(s)`) only while the viewing is confirmed or
 * completed. Before that the seeker sees the listing's obfuscated map location and nothing here can widen it. The `.ics` file is built from
 * the same read, so it exists only for a confirmed viewing.
 *
 * Authorization (`docs/architecture/permission-matrix.md` note 13, no new key): request is `viewing.request` (the seeker side: not the
 * listing's lister); the seeker's cancel is `viewing.cancel`; confirm and decline and reschedule are `viewing.confirm` / `viewing.decline` /
 * `viewing.reschedule` (the lister); the lister cancelling is `viewing.decline` (the lister's side of "turn this down"); recording the outcome
 * is `viewing.confirm` (the lister's key: it is the second half of the same act); the seeker confirming the lister's new times is
 * `viewing.request` (the seeker side of the same negotiation: the matrix has no seeker cell for confirm). Reading your own viewings is
 * `conversation.read` (a viewing lives in a thread). A person who is not one of a viewing's two sides gets `viewing_not_found`, never
 * `forbidden`; row security says the same one layer down.
 */

import { buildViewingIcs } from '@Gezalink/core-sdk/viewings';

import { DomainError } from '../../core/errors';
import { withListingReferences } from '../../listing-reference';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import type { Counterpart } from './conversations';
import { defaultConversationDeps, door, type ConversationDeps } from './plumbing';
import { RATE_WINDOWS, rateKeys, viewingActionsFor, type ViewingActions, type ViewingSlot } from './rules';

// ---------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------

export type ViewingStatusValue = 'requested' | 'rescheduled' | 'confirmed' | 'declined' | 'cancelled' | 'completed' | 'no_show' | 'expired';
export type ViewingEventValue = ViewingStatusValue;
export type ViewingBox = 'made' | 'received';
export type ViewingFilter = 'open' | 'done' | 'closed';

/** The viewing as a card in a thread shows it. */
export interface ViewingCore {
  id: string;
  conversation_id: string;
  status: ViewingStatusValue;
  my_role: 'seeker' | 'lister';
  slots: ViewingSlot[];
  proposed_by: string;
  awaiting_me: boolean;
  confirmed_slot: ViewingSlot | null;
  seeker_note: string | null;
  meeting_note: string | null;
  decline_reason: string | null;
  cancel_reason: string | null;
  cancelled_by: string | null;
  /** The exact pin; present only while the viewing is confirmed or completed. */
  location: { lat: number; lng: number; area: string } | null;
  can: ViewingActions;
  confirmed_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A viewing with its listing and the other person: a row of "My viewings" and of the lister's list. */
export interface ViewingView extends ViewingCore {
  listing: { id: string; reference_number: string; title: string; price: string; purpose: string; status: string; photo: string | null; area: string };
  counterpart: Counterpart;
}

export interface ViewingEventView {
  id: string;
  event: ViewingEventValue;
  actor_id: string | null;
  mine: boolean;
  note: string | null;
  at: string;
}

export interface ViewingDetail extends ViewingView {
  events: ViewingEventView[];
}

export interface RequestViewingInput {
  listing_id: string;
  slots: ViewingSlot[];
  note?: string | null;
}

export interface ListViewingsInput {
  box: ViewingBox;
  status?: ViewingFilter;
  limit?: number;
  /** The `next_before` of the page before. */
  before?: string;
}

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

interface ViewingRow {
  viewing_id: string;
  conversation_id: string;
  listing_id: string;
  listing_reference?: string;
  listing_title: string;
  listing_price: unknown;
  listing_purpose: string;
  listing_status: string;
  listing_photo: string | null;
  listing_area: string;
  my_role: 'seeker' | 'lister';
  status: ViewingStatusValue;
  slots: Array<{ starts_at: string; ends_at: string }>;
  proposed_by: string;
  confirmed_start: Date | null;
  confirmed_end: Date | null;
  seeker_note: string | null;
  meeting_note: string | null;
  decline_reason: string | null;
  cancel_reason: string | null;
  cancelled_by: string | null;
  confirmed_at: Date | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
  location_revealed: boolean;
  pin_lat: unknown;
  pin_lng: unknown;
  counterpart_id: string;
  counterpart_name: string;
  counterpart_avatar: string | null;
  counterpart_trust_badges: string[] | null;
  counterpart_status_badges: string[] | null;
}

/** `numeric(15,2)` as the two-decimal string the contract promises. */
const money = (v: unknown): string => Number(String(v)).toFixed(2);
const iso = (v: string | Date): string => new Date(v).toISOString();
const isoOrNull = (d: Date | null): string | null => (d ? d.toISOString() : null);

function toCore(r: ViewingRow, viewer: string, now: Date = new Date()): ViewingCore {
  const slots = (r.slots ?? []).map((s) => ({ starts_at: iso(s.starts_at), ends_at: iso(s.ends_at) }));
  const open = r.status === 'requested' || r.status === 'rescheduled' || r.status === 'confirmed';
  const awaitingMe = (r.status === 'requested' || r.status === 'rescheduled') && r.proposed_by !== viewer;
  const lat = r.pin_lat === null ? null : Number(String(r.pin_lat));
  const lng = r.pin_lng === null ? null : Number(String(r.pin_lng));
  return {
    id: r.viewing_id,
    conversation_id: r.conversation_id,
    status: r.status,
    my_role: r.my_role,
    slots,
    proposed_by: r.proposed_by,
    awaiting_me: awaitingMe,
    confirmed_slot: r.confirmed_start && r.confirmed_end ? { starts_at: r.confirmed_start.toISOString(), ends_at: r.confirmed_end.toISOString() } : null,
    seeker_note: r.seeker_note,
    meeting_note: r.meeting_note,
    decline_reason: r.decline_reason,
    cancel_reason: r.cancel_reason,
    cancelled_by: r.cancelled_by,
    // The gate is in SQL (pin_lat / pin_lng are NULL unless confirmed or completed); a listing with no coordinates has no pin to show.
    location: r.location_revealed && lat !== null && lng !== null ? { lat, lng, area: r.listing_area } : null,
    can: viewingActionsFor({
      status: r.status,
      myRole: r.my_role,
      awaitingMe: open && awaitingMe,
      hasFutureSlot: slots.some((s) => Date.parse(s.starts_at) > now.getTime()),
      slotEnded: r.confirmed_end !== null && r.confirmed_end.getTime() <= now.getTime(),
      listingStatus: r.listing_status,
    }),
    confirmed_at: isoOrNull(r.confirmed_at),
    completed_at: isoOrNull(r.completed_at),
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
  };
}

function toView(r: ViewingRow, viewer: string): ViewingView {
  return {
    ...toCore(r, viewer),
    listing: {
      id: r.listing_id,
      reference_number: r.listing_reference ?? '',
      title: r.listing_title,
      price: money(r.listing_price),
      purpose: r.listing_purpose,
      status: r.listing_status,
      photo: r.listing_photo,
      area: r.listing_area,
    },
    counterpart: {
      id: r.counterpart_id,
      name: r.counterpart_name,
      avatar: r.counterpart_avatar,
      trust_badges: r.counterpart_trust_badges ?? [],
      status_badges: r.counterpart_status_badges ?? [],
    },
  };
}

/**
 * The live viewings behind the cards of a page of a thread, as the reader sees them. A card whose viewing the reader cannot read (it cannot
 * happen inside their own thread) is simply missing from the map.
 */
export async function loadViewingCores(tx: Tx, viewer: string, ids: string[]): Promise<Map<string, ViewingCore>> {
  const out = new Map<string, ViewingCore>();
  if (!ids.length) return out;
  const rows = await tx.$queryRaw<ViewingRow[]>`SELECT * FROM public._my_viewings_by_ids(${ids}::uuid[])`;
  for (const r of rows) out.set(r.viewing_id, toCore(r, viewer));
  return out;
}

async function loadViewingView(tx: Tx, viewer: string, id: string): Promise<ViewingView> {
  const rows = await tx.$queryRaw<ViewingRow[]>`SELECT * FROM public._my_viewing(${id}::uuid)`;
  if (!rows[0]) throw new DomainError('viewing_not_found');
  return toView((await withListingReferences(tx, rows))[0]!, viewer);
}

interface ViewingSides {
  id: string;
  listing_id: string;
  seeker_id: string;
  lister_id: string;
  status: ViewingStatusValue;
}

/** The viewing, if the caller is one of its two sides (row security); `viewing_not_found` otherwise, whether or not it exists. */
async function loadSides(tx: Tx, id: string): Promise<ViewingSides> {
  const rows = await tx.$queryRaw<ViewingSides[]>`
    SELECT id, listing_id, seeker_id, lister_id, status::text AS status FROM public.viewings WHERE id = ${id}::uuid`;
  if (!rows[0]) throw new DomainError('viewing_not_found');
  return rows[0];
}

const sidesScope = (v: Pick<ViewingSides, 'seeker_id' | 'lister_id'>) => ({
  listingOwnerId: v.lister_id,
  participantIds: [v.seeker_id, v.lister_id] as const,
});

/** The two parallel arrays the doors take, sorted by start. */
function slotArrays(slots: ViewingSlot[]): { starts: string[]; ends: string[] } {
  if (!Array.isArray(slots)) throw new DomainError('viewing_slots_invalid');
  const sorted = [...slots].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const starts: string[] = [];
  const ends: string[] = [];
  for (const s of sorted) {
    const a = Date.parse(s?.starts_at);
    const b = Date.parse(s?.ends_at);
    if (Number.isNaN(a) || Number.isNaN(b)) throw new DomainError('viewing_slots_invalid');
    starts.push(new Date(a).toISOString());
    ends.push(new Date(b).toISOString());
  }
  return { starts, ends };
}

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

/**
 * "My viewings" (`box = made`) or the lister's list (`box = received`). `status = open` is what is still to happen, soonest first (a
 * confirmed time, else the next proposed one); the other filters and the unfiltered list are most recently moved first.
 */
export async function listViewings(
  tx: Tx,
  actor: Actor,
  input: ListViewingsInput,
): Promise<{ items: ViewingView[]; next_before: string | null }> {
  assertCan(actor, 'conversation.read', { participantIds: [actor.id] });
  if (input.box !== 'made' && input.box !== 'received') throw new DomainError('invalid_input');
  if (input.status && !['open', 'done', 'closed'].includes(input.status)) throw new DomainError('invalid_input');
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 30), 1), 100);
  const before = input.before ? new Date(input.before) : null;
  if (before && Number.isNaN(before.getTime())) throw new DomainError('invalid_input');

  const rows = await tx.$queryRaw<ViewingRow[]>`
    SELECT * FROM public._my_viewings(${input.box}, ${input.status ?? null}, ${limit}, ${before}::timestamptz)`;
  const last = rows[rows.length - 1];
  // The open list is ordered by time, not by move, so it has no cursor: it is one page of up to 100.
  const next = input.status !== 'open' && rows.length === limit && last ? last.updated_at.toISOString() : null;
  return { items: (await withListingReferences(tx, rows)).map((r) => toView(r, actor.id)), next_before: next };
}

/** One viewing with its history. */
export async function getViewing(tx: Tx, actor: Actor, input: { id: string }): Promise<ViewingDetail> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, 'conversation.read', sidesScope(sides));
  const view = await loadViewingView(tx, actor.id, input.id);
  const events = await tx.$queryRaw<Array<{ id: string; event: ViewingEventValue; actor_id: string | null; note: string | null; at: Date }>>`
    SELECT id, event::text AS event, actor_id, note, at FROM public.viewing_events WHERE viewing_id = ${input.id}::uuid ORDER BY at, id`;
  return {
    ...view,
    events: events.map((e) => ({ id: e.id, event: e.event, actor_id: e.actor_id, mine: e.actor_id === actor.id, note: e.note, at: e.at.toISOString() })),
  };
}

/**
 * The `.ics` file of a confirmed viewing: the slot, the area, the exact pin and the meeting note (all of which the caller may see by now).
 * Any other status is `viewing_not_confirmed`: a request has no time yet, and a cancelled one should not land in a calendar.
 */
export async function getViewingCalendar(
  tx: Tx,
  actor: Actor,
  input: { id: string },
  origin: string = process.env.PORTAL_ORIGIN ?? process.env.NEXT_PUBLIC_PORTAL_ORIGIN ?? 'https://gezalink.com',
): Promise<{ filename: string; content_type: 'text/calendar'; ics: string }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, 'conversation.read', sidesScope(sides));
  const v = await loadViewingView(tx, actor.id, input.id);
  if (v.status !== 'confirmed' || !v.confirmed_slot) throw new DomainError('viewing_not_confirmed');
  const ics = buildViewingIcs({
    uid: v.id,
    title: `${v.listing.title} (${v.listing.reference_number})`,
    startsAt: v.confirmed_slot.starts_at,
    endsAt: v.confirmed_slot.ends_at,
    area: v.listing.area,
    geo: v.location ? { lat: v.location.lat, lng: v.location.lng } : null,
    meetingNote: v.meeting_note,
    url: `${origin.replace(/\/+$/, '')}/listings/${v.listing.id}`,
  });
  const day = v.confirmed_slot.starts_at.slice(0, 10).replace(/-/g, '');
  return { filename: `gezalink-viewing-${day}.ics`, content_type: 'text/calendar', ics };
}

// ---------------------------------------------------------------------------------------------
// Doors
// ---------------------------------------------------------------------------------------------

/**
 * Ask to see a listing. The lister of the listing is refused (matrix), a listing nobody can see is `listing_unavailable`, the times must
 * pass the slot rules, and a seeker has one open viewing per listing. A seeker with no thread yet gets one (the same idempotent open as
 * "message the lister", and the same 10 an hour and 50 a day limit on new threads).
 */
export async function requestViewing(
  tx: Tx,
  actor: Actor,
  input: RequestViewingInput,
  deps: ConversationDeps = defaultConversationDeps,
): Promise<{ viewing: ViewingView; conversation_id: string }> {
  const lister = await tx.$queryRaw<Array<{ owner_id: string | null }>>`SELECT public._listing_lister(${input.listing_id}::uuid) AS owner_id`;
  if (!lister[0]?.owner_id) throw new DomainError('listing_not_found');
  assertCan(actor, 'viewing.request', { listingOwnerId: lister[0].owner_id });
  const { starts, ends } = slotArrays(input.slots);

  const thread = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM public.conversations WHERE listing_id = ${input.listing_id}::uuid AND seeker_id = ${actor.id}::uuid`;
  if (!thread[0]) {
    if (!(await deps.allow(rateKeys.conversationsHour(actor.id), RATE_WINDOWS.conversationsHour.limit, RATE_WINDOWS.conversationsHour.windowMs))) {
      throw new DomainError('conversation_limit_reached');
    }
    if (!(await deps.allow(rateKeys.conversationsDay(actor.id), RATE_WINDOWS.conversationsDay.limit, RATE_WINDOWS.conversationsDay.windowMs))) {
      throw new DomainError('conversation_limit_reached');
    }
  }

  // S7.1: the request posts a card into the thread, so it spends the sender's message allowance (30 a minute). A withdraw-and-resubmit
  // loop on one listing is otherwise bounded by nothing but the one-open-per-listing index.
  if (!(await deps.allow(rateKeys.messages(actor.id), RATE_WINDOWS.messages.limit, RATE_WINDOWS.messages.windowMs))) {
    throw new DomainError('rate_limited');
  }

  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ viewing_id: string; conversation_id: string }>>`
      SELECT viewing_id, conversation_id FROM public._request_viewing(
        ${input.listing_id}::uuid, ${starts}::timestamptz[], ${ends}::timestamptz[], ${input.note ?? null}::text)`,
  );
  return { viewing: await loadViewingView(tx, actor.id, rows[0]!.viewing_id), conversation_id: rows[0]!.conversation_id };
}

/**
 * Confirm one of the times on the table, named by its `starts_at`. The lister confirms a seeker's request (`viewing.confirm`) and may attach a
 * meeting note; the seeker confirms the lister's new times (the seeker side of the same negotiation, `viewing.request`). The exact location
 * is revealed to the seeker by this.
 */
export async function confirmViewing(
  tx: Tx,
  actor: Actor,
  input: { id: string; starts_at: string; meeting_note?: string | null },
): Promise<{ viewing: ViewingView }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, actor.id === sides.lister_id ? 'viewing.confirm' : 'viewing.request', sidesScope(sides));
  const at = Date.parse(input.starts_at);
  if (Number.isNaN(at)) throw new DomainError('viewing_slot_not_offered');
  const startsAt = new Date(at).toISOString();
  await door(tx, () =>
    tx.$executeRaw`SELECT public._confirm_viewing(${input.id}::uuid, ${startsAt}::timestamptz, ${input.meeting_note ?? null}::text)`,
  );
  return { viewing: await loadViewingView(tx, actor.id, input.id) };
}

/** The lister turns a requested viewing down. */
export async function declineViewing(tx: Tx, actor: Actor, input: { id: string; reason?: string | null }): Promise<{ viewing: ViewingView }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, 'viewing.decline', sidesScope(sides));
  await door(tx, () => tx.$executeRaw`SELECT public._decline_viewing(${input.id}::uuid, ${input.reason ?? null}::text)`);
  return { viewing: await loadViewingView(tx, actor.id, input.id) };
}

/** The lister proposes other times (one to three) for a requested or confirmed viewing; the seeker confirms one. */
export async function rescheduleViewing(
  tx: Tx,
  actor: Actor,
  input: { id: string; slots: ViewingSlot[]; meeting_note?: string | null; note?: string | null },
): Promise<{ viewing: ViewingView }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, 'viewing.reschedule', sidesScope(sides));
  const { starts, ends } = slotArrays(input.slots);
  await door(tx, () =>
    tx.$executeRaw`
      SELECT public._reschedule_viewing(${input.id}::uuid, ${starts}::timestamptz[], ${ends}::timestamptz[], ${input.meeting_note ?? null}::text, ${input.note ?? null}::text)`,
  );
  return { viewing: await loadViewingView(tx, actor.id, input.id) };
}

/** Either side cancels an open viewing. The seeker asks `viewing.cancel`, the lister `viewing.decline` (the matrix has no lister cancel cell). */
export async function cancelViewing(tx: Tx, actor: Actor, input: { id: string; reason?: string | null }): Promise<{ viewing: ViewingView }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, actor.id === sides.lister_id ? 'viewing.decline' : 'viewing.cancel', sidesScope(sides));
  await door(tx, () => tx.$executeRaw`SELECT public._cancel_viewing(${input.id}::uuid, ${input.reason ?? null}::text)`);
  return { viewing: await loadViewingView(tx, actor.id, input.id) };
}

async function finish(tx: Tx, actor: Actor, id: string, outcome: 'completed' | 'no_show'): Promise<{ viewing: ViewingView }> {
  const sides = await loadSides(tx, id);
  assertCan(actor, 'viewing.confirm', sidesScope(sides));
  await door(tx, () => tx.$executeRaw`SELECT public._finish_viewing(${id}::uuid, ${outcome}::text)`);
  return { viewing: await loadViewingView(tx, actor.id, id) };
}

/** The lister records that a confirmed viewing took place, once its slot has ended. */
export const completeViewing = (tx: Tx, actor: Actor, input: { id: string }) => finish(tx, actor, input.id, 'completed');

/** The lister records that the seeker did not come, once the slot has ended. */
export const markViewingNoShow = (tx: Tx, actor: Actor, input: { id: string }) => finish(tx, actor, input.id, 'no_show');
