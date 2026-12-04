/**
 * `authorizeTopics` — migration plan §8, and risk 6 in §16's table:
 *
 * > **SSE topic authorization** — a new surface replacing RLS-filtered
 * > realtime | High | Medium | Server-side `authorizeTopics`; deny-by-default;
 * > test cross-user subscription attempts
 *
 * Supabase Realtime decided what a subscriber saw via RLS, evaluated per row on
 * the way out of the WAL. SSE has no WAL and no per-row filter — the server
 * decides *before* the connection is even opened which topics a caller may
 * hear about, from the query string alone. A client asking for
 * `requirements:<someone else's id>` must be silently refused, not answered with an
 * empty stream that looks like "no requirements yet".
 *
 * Every topic below is checked against `identity`, never trusted from the
 * request. Unrecognised topics and topics the caller does not own are dropped
 * rather than erroring, so a client that mixes one bad topic into a list of
 * good ones still gets the good ones.
 */

import { withUser } from '@Gezalink/api/rpc-core';

/** Only `id` is ever read — narrower than `RequestIdentity` on purpose, so a
 * caller (or a test) never has to fabricate an email/phone to authorize a topic. */
export type TopicIdentity = { id: string } | null;

export type TopicDeps = {
  /** Is the caller in this conversation? Asked as the caller (`withUser`), so row security answers, not this file. */
  isParticipant(identity: { id: string }, conversationId: string): Promise<boolean>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const defaultTopicDeps: TopicDeps = {
  async isParticipant(identity, conversationId) {
    try {
      return await withUser({ id: identity.id }, async (tx) => {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.conversations WHERE id = ${conversationId}::uuid`;
        return rows.length > 0;
      });
    } catch {
      // Deny by default: a failed lookup must never read as "yes".
      return false;
    }
  },
};

export async function authorizeTopics(
  identity: TopicIdentity,
  requestedTopics: string[],
  deps: TopicDeps = defaultTopicDeps,
): Promise<string[]> {
  if (!identity) return [];

  const allowed: string[] = [];

  for (const topic of requestedTopics) {
    // Per-recipient: NotificationBell.tsx. Only ever your own topic.
    if (topic === `notifications:${identity.id}`) {
      allowed.push(topic);
      continue;
    }

    // v2 S5.1: your own inbox (the list and the unread badge).
    if (topic === `inbox:${identity.id}`) {
      allowed.push(topic);
      continue;
    }

    // v2 S5.1: one thread, for its two participants only. The check is the same row security that guards the table.
    if (topic.startsWith('conversation:')) {
      const conversationId = topic.slice('conversation:'.length);
      if (UUID.test(conversationId) && (await deps.isParticipant(identity, conversationId))) allowed.push(topic);
      continue;
    }

    // Anything else: deny-by-default. That includes `requirements:<id>` and `verifications:all`,
    // the staff-queue topics retired in v2 S1.5. Their SQL triggers still notify until Stage 2 drops
    // them, but no caller can subscribe, and `bus.ts` drops a topic with no subscriber.
  }

  return allowed;
}
