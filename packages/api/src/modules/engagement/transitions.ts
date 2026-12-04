/**
 * `engagement` — status transitions.
 *
 * The one status column owned so far is `conversations.status` (open, closed, blocked), and it has NO TypeScript writer on purpose: it is
 * derived from two facts (a block between the pair, the listing no longer being discoverable) by the SQL function `_conversation_sync`, which
 * a block door and a trigger on `listings` call. Nothing here can set it, and the guard trigger (entity `conversation`, mode `enforce`)
 * refuses any other writer, Prisma and psql included.
 *
 * The second status column is `offers.status` (S5.2, guard entity `offer`, `enforce`), and it has no TypeScript writer either: the doors are
 * SQL functions (`_submit_offer`, `_counter_offer`, `_accept_offer`, `_decline_offer`, `_withdraw_offer`, `_rescind_offer`), the cron's
 * `_expire_offers` and the trigger `fn_offers_follow_listing`, each of which writes the event and posts the card in the same transaction.
 * What is here is the shape of the graph, which `offers.db.test.ts` pins against `workflow_transitions` row for row.
 *
 * The viewing (S5.3) door joins this file with its phase.
 */

export const CONVERSATION_STATUSES = ['open', 'closed', 'blocked'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

/** Spec `engagement.md` §1: a thread accepts messages only while it is open. */
export function canSendIn(status: ConversationStatus): boolean {
  return status === 'open';
}

export const OFFER_STATUSES = ['pending', 'countered', 'accepted', 'declined', 'withdrawn', 'expired', 'rescinded'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/** Spec §2. A counter of a counter keeps the status (`countered`), so it is not an edge. */
export const OFFER_EDGES: ReadonlyArray<readonly [OfferStatus, OfferStatus]> = [
  ['pending', 'countered'],
  ['pending', 'accepted'],
  ['pending', 'declined'],
  ['pending', 'withdrawn'],
  ['pending', 'expired'],
  ['countered', 'accepted'],
  ['countered', 'declined'],
  ['countered', 'withdrawn'],
  ['countered', 'expired'],
  ['accepted', 'rescinded'],
];

/** No way out of these. An accepted offer is not terminal: it can be rescinded, and otherwise stays as the record of a rented or sold listing. */
export const OFFER_TERMINAL: readonly OfferStatus[] = ['declined', 'withdrawn', 'expired', 'rescinded'];
