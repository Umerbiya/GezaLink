/**
 * `engagement` — status transitions.
 *
 * The one status column owned so far is `conversations.status` (open, closed, blocked), and it has NO TypeScript writer on purpose: it is
 * derived from two facts (a block between the pair, the listing no longer being discoverable) by the SQL function `_conversation_sync`, which
 * a block door and a trigger on `listings` call. Nothing here can set it, and the guard trigger (entity `conversation`, mode `enforce`)
 * refuses any other writer, Prisma and psql included.
 *
 * The offer (S5.2) and viewing (S5.3) doors join this file with their phases.
 */

export const CONVERSATION_STATUSES = ['open', 'closed', 'blocked'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

/** Spec `engagement.md` §1: a thread accepts messages only while it is open. */
export function canSendIn(status: ConversationStatus): boolean {
  return status === 'open';
}
