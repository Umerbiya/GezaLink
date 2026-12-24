/**
 * `engagement` — offers (S5.2, spec `engagement.md` §2, decisions D12, Q6, Q7).
 *
 * A seeker offers on an `active` listing from their thread with the lister; the two counter each other (each side up to
 * `offer_counter_cap` times, default 3); the side that did NOT make the last move accepts, declines or counters. Accepting is one SQL
 * transaction: the offer is accepted, the listing becomes `under_offer`, and every other open offer on the listing is declined by the system,
 * each with a card in its own thread. The lister later marks the listing rented or sold (`markClosed`) or reopens it (`reopenListing`), which
 * rescinds the accepted offer; the seeker may rescind it too.
 *
 * The status has no TypeScript writer: it moves only through the SQL doors of migration `20261207100000_v2_offers` (`_submit_offer`,
 * `_counter_offer`, `_accept_offer`, `_decline_offer`, `_withdraw_offer`, `_rescind_offer`, the cron's `_expire_offers` and a trigger on
 * `listings`), under the guard entity `offer` in `enforce`. Every step also writes an `offer_events` row and posts an `offer` card into the
 * thread, in the same transaction. This file authorizes with the matrix, applies the Redis limit that opens a thread, calls the door and
 * shapes the answer.
 *
 * Authorization (`docs/architecture/permission-matrix.md` note 12): submit and withdraw are `offer.submit` / `offer.withdraw` (the seeker
 * side: not the listing's lister); counter is `offer.counter` for either side; accept and decline are `offer.accept` / `offer.decline`
 * (the lister) and, when the SEEKER answers the lister's counter, `offer.counter` (the seeker side of the same negotiation: the matrix
 * has no seeker cell for accept). Reading your own offers is `conversation.read` (an offer lives in a thread). A person who is not one of
 * an offer's two sides gets `offer_not_found`, never `forbidden`; row security says the same one layer down.
 *
 * The amount band (-50% .. +20% of the listing's price) and every refusal live in SQL; `@Gezalink/core-sdk/offers` carries the same band
 * for the composers, held equal by a fixture.
 */

import { DomainError } from '../../core/errors';
import { withListingReferences } from '../../listing-reference';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { reopenListing } from '../listings';
import type { Counterpart } from './conversations';
import { defaultConversationDeps, door, type ConversationDeps } from './plumbing';
import { offerActionsFor, RATE_WINDOWS, rateKeys, type OfferActions } from './rules';

// ---------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------

export type OfferStatusValue = 'pending' | 'countered' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'rescinded';
export type OfferEventValue = 'submitted' | 'countered' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'rescinded';
export type OfferBox = 'made' | 'received';
export type OfferFilter = 'open' | 'accepted' | 'closed';

/** The offer as a card in a thread shows it. */
export interface OfferCore {
  id: string;
  conversation_id: string;
  status: OfferStatusValue;
  purpose: 'rent' | 'sale';
  amount: string;
  currency: 'ETB';
  asking_price: string;
  move_in_date: string | null;
  lease_term_months: number | null;
  financing_note: string | null;
  message: string | null;
  decline_reason: string | null;
  counter_count: number;
  my_counters: number;
  counter_cap: number;
  my_role: 'seeker' | 'lister';
  awaiting_me: boolean;
  can: OfferActions;
  last_actor_id: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

/** An offer with its listing and the other person: a row of "My offers" and "Offers received". */
export interface OfferView extends OfferCore {
  listing: { id: string; reference_number: string; title: string; price: string; purpose: string; status: string; photo: string | null };
  counterpart: Counterpart;
}

export interface OfferEventView {
  id: string;
  event: OfferEventValue;
  actor_id: string | null;
  mine: boolean;
  amount: string | null;
  note: string | null;
  at: string;
}

export interface OfferDetail extends OfferView {
  events: OfferEventView[];
}

export interface SubmitOfferInput {
  listing_id: string;
  amount: number;
  move_in_date?: string | null;
  lease_term_months?: number | null;
  financing_note?: string | null;
  message?: string | null;
}

export interface ListOffersInput {
  box: OfferBox;
  status?: OfferFilter;
  limit?: number;
  /** The `next_before` of the page before. */
  before?: string;
}

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

interface OfferRow {
  offer_id: string;
  conversation_id: string;
  listing_id: string;
  listing_reference?: string;
  listing_title: string;
  listing_price: unknown;
  listing_purpose: string;
  listing_status: string;
  listing_photo: string | null;
  my_role: 'seeker' | 'lister';
  status: OfferStatusValue;
  amount: unknown;
  asking_price: unknown;
  purpose: 'rent' | 'sale';
  move_in_date: Date | null;
  lease_term_months: number | null;
  financing_note: string | null;
  message: string | null;
  counter_count: number;
  last_actor_id: string;
  decline_reason: string | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
  counterpart_id: string;
  counterpart_name: string;
  counterpart_avatar: string | null;
  counterpart_trust_badges: string[] | null;
  counterpart_status_badges: string[] | null;
  my_counters: number;
  counter_cap: number;
}

/** `numeric(15,2)` as the two-decimal string the contract promises. */
const money = (v: unknown): string => Number(String(v)).toFixed(2);
const day = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

function toCore(r: OfferRow, viewer: string): OfferCore {
  const awaitingMe = (r.status === 'pending' || r.status === 'countered') && r.last_actor_id !== viewer;
  return {
    id: r.offer_id,
    conversation_id: r.conversation_id,
    status: r.status,
    purpose: r.purpose,
    amount: money(r.amount),
    currency: 'ETB',
    asking_price: money(r.asking_price),
    move_in_date: day(r.move_in_date),
    lease_term_months: r.lease_term_months,
    financing_note: r.financing_note,
    message: r.message,
    decline_reason: r.decline_reason,
    counter_count: r.counter_count,
    my_counters: r.my_counters,
    counter_cap: r.counter_cap,
    my_role: r.my_role,
    awaiting_me: awaitingMe,
    can: offerActionsFor({
      status: r.status,
      myRole: r.my_role,
      awaitingMe,
      myCounters: r.my_counters,
      counterCap: r.counter_cap,
      listingStatus: r.listing_status,
    }),
    last_actor_id: r.last_actor_id,
    expires_at: r.expires_at.toISOString(),
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
  };
}

function toView(r: OfferRow, viewer: string): OfferView {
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
 * The live offers behind the cards of a page of a thread, as the reader sees them. A card whose offer the reader cannot read (it cannot
 * happen inside their own thread) is simply missing from the map.
 */
export async function loadOfferCores(tx: Tx, viewer: string, ids: string[]): Promise<Map<string, OfferCore>> {
  const out = new Map<string, OfferCore>();
  if (!ids.length) return out;
  const rows = await tx.$queryRaw<OfferRow[]>`SELECT * FROM public._my_offers_by_ids(${ids}::uuid[])`;
  for (const r of rows) out.set(r.offer_id, toCore(r, viewer));
  return out;
}

async function loadOfferView(tx: Tx, viewer: string, id: string): Promise<OfferView> {
  const rows = await tx.$queryRaw<OfferRow[]>`SELECT * FROM public._my_offer(${id}::uuid)`;
  if (!rows[0]) throw new DomainError('offer_not_found');
  return toView((await withListingReferences(tx, rows))[0]!, viewer);
}

interface OfferSides {
  id: string;
  listing_id: string;
  seeker_id: string;
  lister_id: string;
  status: OfferStatusValue;
}

/** The offer, if the caller is one of its two sides (row security); `offer_not_found` otherwise, whether or not it exists. */
async function loadSides(tx: Tx, id: string): Promise<OfferSides> {
  const rows = await tx.$queryRaw<OfferSides[]>`
    SELECT id, listing_id, seeker_id, lister_id, status::text AS status FROM public.offers WHERE id = ${id}::uuid`;
  if (!rows[0]) throw new DomainError('offer_not_found');
  return rows[0];
}

const sidesScope = (o: Pick<OfferSides, 'seeker_id' | 'lister_id'>) => ({
  listingOwnerId: o.lister_id,
  participantIds: [o.seeker_id, o.lister_id] as const,
});

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

/** "My offers" (`box = made`) or "Offers received" (`box = received`), most recently moved first. */
export async function listOffers(
  tx: Tx,
  actor: Actor,
  input: ListOffersInput,
): Promise<{ items: OfferView[]; next_before: string | null }> {
  assertCan(actor, 'conversation.read', { participantIds: [actor.id] });
  if (input.box !== 'made' && input.box !== 'received') throw new DomainError('invalid_input');
  if (input.status && !['open', 'accepted', 'closed'].includes(input.status)) throw new DomainError('invalid_input');
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 30), 1), 100);
  const before = input.before ? new Date(input.before) : null;
  if (before && Number.isNaN(before.getTime())) throw new DomainError('invalid_input');

  const rows = await tx.$queryRaw<OfferRow[]>`
    SELECT * FROM public._my_offers(${input.box}, ${input.status ?? null}, ${limit}, ${before}::timestamptz)`;
  const last = rows[rows.length - 1];
  return { items: (await withListingReferences(tx, rows)).map((r) => toView(r, actor.id)), next_before: rows.length === limit && last ? last.updated_at.toISOString() : null };
}

/** One offer with its history. */
export async function getOffer(tx: Tx, actor: Actor, input: { id: string }): Promise<OfferDetail> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, 'conversation.read', sidesScope(sides));
  const view = await loadOfferView(tx, actor.id, input.id);
  const events = await tx.$queryRaw<Array<{ id: string; event: OfferEventValue; actor_id: string | null; amount: unknown; note: string | null; at: Date }>>`
    SELECT id, event::text AS event, actor_id, amount, note, at FROM public.offer_events WHERE offer_id = ${input.id}::uuid ORDER BY at, id`;
  return {
    ...view,
    events: events.map((e) => ({
      id: e.id,
      event: e.event,
      actor_id: e.actor_id,
      mine: e.actor_id === actor.id,
      amount: e.amount === null ? null : money(e.amount),
      note: e.note,
      at: e.at.toISOString(),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Doors
// ---------------------------------------------------------------------------------------------

/**
 * Make an offer. The lister of the listing is refused (matrix), a listing that is not `active` is `listing_under_offer` or
 * `listing_unavailable`, the amount must sit in the band, a rent offer needs a move-in date and a lease term, and a seeker has one open
 * offer per listing. A seeker with no thread yet gets one (the same idempotent open as "message the lister", and the same 10 an hour and 50 a
 * day limit on new threads).
 */
export async function submitOffer(
  tx: Tx,
  actor: Actor,
  input: SubmitOfferInput,
  deps: ConversationDeps = defaultConversationDeps,
): Promise<{ offer: OfferView; conversation_id: string }> {
  const lister = await tx.$queryRaw<Array<{ owner_id: string | null }>>`SELECT public._listing_lister(${input.listing_id}::uuid) AS owner_id`;
  if (!lister[0]?.owner_id) throw new DomainError('listing_not_found');
  assertCan(actor, 'offer.submit', { listingOwnerId: lister[0].owner_id });
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new DomainError('invalid_offer');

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

  const amount = input.amount.toFixed(2);
  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ offer_id: string; conversation_id: string }>>`
      SELECT offer_id, conversation_id FROM public._submit_offer(
        ${input.listing_id}::uuid, ${amount}::numeric, ${input.move_in_date ?? null}::date, ${input.lease_term_months ?? null}::integer,
        ${input.financing_note ?? null}::text, ${input.message ?? null}::text)`,
  );
  return { offer: await loadOfferView(tx, actor.id, rows[0]!.offer_id), conversation_id: rows[0]!.conversation_id };
}

/** Counter with a new amount, when it is the caller's turn. Either side, each up to `offer_counter_cap` times. */
export async function counterOffer(tx: Tx, actor: Actor, input: { id: string; amount: number; note?: string | null }): Promise<{ offer: OfferView }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, 'offer.counter', sidesScope(sides));
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new DomainError('invalid_offer');
  const amount = input.amount.toFixed(2);
  await door(tx, () => tx.$executeRaw`SELECT public._counter_offer(${input.id}::uuid, ${amount}::numeric, ${input.note ?? null}::text)`);
  return { offer: await loadOfferView(tx, actor.id, input.id) };
}

/**
 * Accept the offer on the table. In one transaction the offer is accepted, the listing becomes `under_offer` and every other open offer on
 * the listing is declined (reason `another_offer_accepted`). The lister accepts a seeker's offer or counter (`offer.accept`); the seeker
 * accepts the lister's counter (the seeker side of `offer.counter`). Nobody's phone number is revealed.
 */
export async function acceptOffer(tx: Tx, actor: Actor, input: { id: string }): Promise<{ offer: OfferView; declined_rivals: number }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, actor.id === sides.lister_id ? 'offer.accept' : 'offer.counter', sidesScope(sides));
  const rows = await door(tx, () => tx.$queryRaw<Array<{ declined_rivals: number }>>`SELECT declined_rivals FROM public._accept_offer(${input.id}::uuid)`);
  return { offer: await loadOfferView(tx, actor.id, input.id), declined_rivals: rows[0]?.declined_rivals ?? 0 };
}

/** Decline the offer on the table: the lister a new offer or a counter, the seeker a counter. */
export async function declineOffer(tx: Tx, actor: Actor, input: { id: string; reason?: string | null }): Promise<{ offer: OfferView }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, actor.id === sides.lister_id ? 'offer.decline' : 'offer.counter', sidesScope(sides));
  await door(tx, () => tx.$executeRaw`SELECT public._decline_offer(${input.id}::uuid, ${input.reason ?? null}::text)`);
  return { offer: await loadOfferView(tx, actor.id, input.id) };
}

/** The seeker takes an open offer back, whoever's turn it is. */
export async function withdrawOffer(tx: Tx, actor: Actor, input: { id: string; note?: string | null }): Promise<{ offer: OfferView }> {
  const sides = await loadSides(tx, input.id);
  assertCan(actor, 'offer.withdraw', sidesScope(sides));
  await door(tx, () => tx.$executeRaw`SELECT public._withdraw_offer(${input.id}::uuid, ${input.note ?? null}::text)`);
  return { offer: await loadOfferView(tx, actor.id, input.id) };
}

/**
 * Back out of an accepted offer. The lister goes through `reopenListing` (`listing.reopen`, the one door that moves `under_offer` back to
 * `active`), and the trigger on `listings` rescinds the accepted offer in the same transaction; the seeker's door is `_rescind_offer`,
 * which moves the listing the same way. Either way the offer ends `rescinded` and the listing is `active` again.
 */
export async function rescindOffer(tx: Tx, actor: Actor, input: { id: string; note?: string | null }): Promise<{ offer: OfferView }> {
  const sides = await loadSides(tx, input.id);
  if (actor.id === sides.lister_id) {
    if (sides.status !== 'accepted') throw new DomainError('offer_not_open');
    await reopenListing(tx, actor, { id: sides.listing_id });
  } else {
    assertCan(actor, 'offer.withdraw', sidesScope(sides));
    await door(tx, () => tx.$executeRaw`SELECT public._rescind_offer(${input.id}::uuid, ${input.note ?? null}::text)`);
  }
  const view = await loadOfferView(tx, actor.id, input.id);
  if (view.status !== 'rescinded') throw new DomainError('offer_not_open');
  return { offer: view };
}
