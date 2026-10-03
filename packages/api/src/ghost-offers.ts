'use server';

import { prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { assertActiveAssignment } from './session-security';
import { resolveActor } from './domain/actor';
import { domainFailure } from './domain/errors';
import {
  findGhostIdentityMatches as findMatchesDomain,
  logGhostCallAttempt as logGhostCallDomain,
  resolveGhostOffPlatform as resolveOffPlatformDomain,
  type GhostIdentityMatch as DomainGhostIdentityMatch,
} from './domain/offers';

/**
 * §4 ghost resolution (Phase 5). The call-center queue of ghosted offers plus the
 * two resolution paths that are NOT on-behalf offer responses:
 *   • off-platform close (organic vs matched), and
 *   • the ghost call-attempt log (attempt count → terminal exit at 3).
 * Outcomes 2 & 3 (decline / accept / counter on-behalf) go through
 * respondToOfferOnBehalf (§11) — not here.
 *
 * PHASE 2.7: the three WRITES (and the identity lookup) now live in
 * `domain/offers.ts` — a ghost is `offers.ghost_at`, not a status, and an exit is
 * `_transition_offer(→expired, 'ghost_exit')`, never a write to `offers.status`
 * (which `trg_offer_legacy_status` now derives, so such a write would be silently
 * overridden). They stay exported here, with their legacy signatures, only because
 * the call-center screens (Stage 3.2) still import them from this module; each is a
 * thin wrapper. The QUEUE read below is the legacy shape those screens render;
 * `getOffersQueue` is its replacement.
 */

const GHOST_ROLES = ['intake_agent', 'call_center_agent', 'super_admin'];
const GHOST_EXIT_ATTEMPTS = 3;

export interface GhostOfferRow {
  id: string;
  listing: { id: string; title: string; sub_city: string; city: string };
  tenant_name: string;
  current_amount: string;
  /** Who the ladder is awaiting (the party the call center must chase). */
  awaiting: 'tenant' | 'owner';
  ghost_at: string | null;
  call_attempts: number;
  attempts_remaining: number;
  /**
   * Who to ring, resolved for the awaited side (Phase 6, C5.2): the broker for a
   * broker-sourced listing, else the owner; the buyer when the ladder awaits the
   * tenant. The screen told the agent to "dial the party we're awaiting" without
   * ever showing a number — this is a staff-only view, the same one that already
   * prints the lister's number on the availability step.
   */
  contact: { name: string; phone: string | null };
}

export async function getGhostOfferQueue(): Promise<ServerActionResult<GhostOfferRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!GHOST_ROLES.includes(actor.role)) return err('FORBIDDEN', 'Call center only.');

  const offers = await prisma.offer.findMany({
    where: { status: 'ghost' },
    orderBy: { ghost_at: 'asc' }, // oldest ghost first — closest to terminal exit
    take: 500,
    select: {
      id: true, current_amount: true, last_actor_role: true, ghost_at: true,
      tenant: { select: { full_name: true, phone_number: true } },
      listing: {
        select: {
          id: true, title: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          owner: { select: { full_name: true, phone_number: true } },
          local_broker: { select: { profile: { select: { full_name: true, phone_number: true } } } },
        },
      },
      _count: { select: { on_behalf_actions: { where: { action_type: 'ghost_call_attempt' } } } },
    },
  });

  return ok(
    offers.map((o) => {
      // The awaited party is the opposite of the last actor (who is the one waiting).
      const awaiting: 'tenant' | 'owner' = o.last_actor_role === 'tenant' ? 'owner' : 'tenant';
      const attempts = o._count.on_behalf_actions;
      const lister = o.listing.local_broker?.profile ?? o.listing.owner;
      const contact = awaiting === 'tenant' ? o.tenant : lister;
      return {
        id: o.id,
        listing: { id: o.listing.id, title: o.listing.title, sub_city: o.listing.sub_city.name, city: o.listing.sub_city.city.name },
        tenant_name: o.tenant.full_name,
        current_amount: o.current_amount.toString(),
        awaiting,
        ghost_at: o.ghost_at?.toISOString() ?? null,
        call_attempts: attempts,
        attempts_remaining: Math.max(0, GHOST_EXIT_ATTEMPTS - attempts),
        contact: { name: contact.full_name, phone: contact.phone_number },
      };
    }),
  );
}

/**
 * Log a dial on a ghosted offer that did NOT itself drive the offer (no answer,
 * left a message, …). The third attempt closes it. Wrapper over the domain.
 */
export async function logGhostCallAttempt(
  offerId: string,
  disposition: unknown,
  dispositionNote?: string | null,
  callReference?: string,
): Promise<ServerActionResult<{ attempts: number; expired: boolean }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  try {
    const data = await logGhostCallDomain(offerId, { disposition, note: dispositionNote }, callReference, actor);
    revalidatePath('/admin/call-center/ghost');
    return ok(data);
  } catch (e) {
    return domainFailure(e, 'logGhostCallAttempt');
  }
}

export type GhostIdentityMatch = DomainGhostIdentityMatch;

/** On-platform offers and inquiries on the same listing that look like the incoming party. Wrapper over the domain. */
export async function findGhostIdentityMatches(
  listingId: string,
  query: { name?: string; phone?: string },
): Promise<ServerActionResult<GhostIdentityMatch[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  try {
    return ok(await findMatchesDomain(listingId, query, actor));
  } catch (e) {
    return domainFailure(e, 'findGhostIdentityMatches');
  }
}

/** §4 outcome 1 — the lister closed off-platform. Wrapper over the domain. */
export async function resolveGhostOffPlatform(
  offerId: string,
  kind: 'organic' | 'matched',
  note: string,
  matchedRef?: { kind: 'offer' | 'inquiry'; id: string },
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  try {
    const data = await resolveOffPlatformDomain(offerId, kind, note, matchedRef, actor);
    revalidatePath('/admin/call-center/ghost');
    return ok(data);
  } catch (e) {
    return domainFailure(e, 'resolveGhostOffPlatform');
  }
}
