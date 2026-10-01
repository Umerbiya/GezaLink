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
 * `leads:<someone else's id>` must be silently refused, not answered with an
 * empty stream that looks like "no leads yet".
 *
 * Every topic below is checked against `identity`, never trusted from the
 * request. Unrecognised topics and topics the caller does not own are dropped
 * rather than erroring, so a client that mixes one bad topic into a list of
 * good ones still gets the good ones.
 */

import { prisma } from '@Gezalink/database';

/** Mirrors `apps/portal/lib/route-rules.ts`'s `/admin/finance/verifications` rule. */
const VERIFICATIONS_ROLES = new Set(['super_admin', 'city_finance']);

/** Only `id` is ever read — narrower than `RequestIdentity` on purpose, so a
 * caller (or a test) never has to fabricate an email/phone to authorize a topic. */
export type TopicIdentity = { id: string } | null;

export async function authorizeTopics(
  identity: TopicIdentity,
  requestedTopics: string[],
): Promise<string[]> {
  if (!identity) return [];

  let isFinance: boolean | null = null;
  const allowed: string[] = [];

  for (const topic of requestedTopics) {
    // Per-recipient: NotificationBell.tsx. Only ever your own topic.
    if (topic === `notifications:${identity.id}`) {
      allowed.push(topic);
      continue;
    }

    // Per assigned sub-city admin: LeadsTable.tsx. `identity.id` here is the
    // admin's own profile id — the same id the original Realtime filter
    // (`assigned_subcity_admin_id=eq.<adminProfileId>`) compared against, so
    // "is this your own id" is the whole check.
    if (topic === `leads:${identity.id}`) {
      allowed.push(topic);
      continue;
    }

    // Global, finance-only: VerificationsTable.tsx.
    if (topic === 'verifications:all') {
      if (isFinance === null) {
        const profile = await prisma.profile
          .findUnique({ where: { id: identity.id }, select: { role: true } })
          .catch(() => null);
        isFinance = Boolean(profile && VERIFICATIONS_ROLES.has(profile.role));
      }
      if (isFinance) allowed.push(topic);
      continue;
    }

    // Anything else: deny-by-default.
  }

  return allowed;
}
