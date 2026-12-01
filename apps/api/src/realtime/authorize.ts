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

/** Only `id` is ever read — narrower than `RequestIdentity` on purpose, so a
 * caller (or a test) never has to fabricate an email/phone to authorize a topic. */
export type TopicIdentity = { id: string } | null;

export async function authorizeTopics(
  identity: TopicIdentity,
  requestedTopics: string[],
): Promise<string[]> {
  if (!identity) return [];

  const allowed: string[] = [];

  for (const topic of requestedTopics) {
    // Per-recipient: NotificationBell.tsx. Only ever your own topic.
    if (topic === `notifications:${identity.id}`) {
      allowed.push(topic);
      continue;
    }

    // Anything else: deny-by-default. That includes `requirements:<id>` and `verifications:all`,
    // the staff-queue topics retired in v2 S1.5. Their SQL triggers still notify until Stage 2 drops
    // them, but no caller can subscribe, and `bus.ts` drops a topic with no subscriber.
  }

  return allowed;
}
