'use server';

import { prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { validateCallLog, dispositionToActionOutcome } from './call-disposition';

/**
 * §4 ghost resolution (Phase 5). The call-center queue of ghosted offers plus the
 * two resolution paths that are NOT on-behalf offer responses:
 *   • off-platform close (organic vs matched), and
 *   • the ghost call-attempt log (attempt count → terminal exit at 3).
 * Outcomes 2 & 3 (decline / accept / counter on-behalf) go through
 * respondToOfferOnBehalf (§11) — not here. Ghost is platform-wide, so this queue
 * is role-gated but NOT advisor-scoped.
 */

const GHOST_ROLES = ['call_center_agent', 'super_admin'];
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
 * Log a call-center dial on a ghosted offer that did NOT itself drive the offer
 * (no answer, left a message, advised them to update the app, …). Recorded as a
 * CallCenterOnBehalfAction (`ghost_call_attempt`) so the attempt count is
 * COUNT-derived from one source of truth. At the 3rd attempt the offer
 * terminal-exits immediately (mirrors the SLA cron's 5-day backstop): tenant gets
 * the §5b recovery deep-link and the listing is flagged for re-verification.
 */
export async function logGhostCallAttempt(
  offerId: string,
  disposition: unknown,
  dispositionNote?: string | null,
  callReference?: string,
): Promise<ServerActionResult<{ attempts: number; expired: boolean }>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!GHOST_ROLES.includes(actor.role)) return err('FORBIDDEN', 'Call center only.');

  // Phase 6 (C5.2): the four dial outcomes replace this action's free-text-only
  // form. The ladder still counts what it always counted — one row per attempt —
  // and still stores the coarse reached/unreachable value in `call_outcome`; the
  // finer disposition rides in the note the same column always held.
  const call = validateCallLog({ disposition, note: dispositionNote });
  if (!call.ok) return err('VALIDATION_ERROR', call.message);
  const callOutcome = dispositionToActionOutcome(call.disposition);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const offer = await tx.offer.findUnique({
        where: { id: offerId },
        select: { status: true, tenant_id: true, listing_id: true },
      });
      if (!offer) return { ok: false as const, error: appError('NOT_FOUND', 'Offer not found.') };
      if (offer.status !== 'ghost') return { ok: false as const, error: appError('CONFLICT', 'This offer is no longer in the ghost queue.') };

      await tx.callCenterOnBehalfAction.create({
        data: {
          agent_id: actor.id,
          offer_id: offerId,
          action_type: 'ghost_call_attempt',
          on_behalf_of: 'tenant', // documentation row; the represented party isn't acted on
          call_outcome: callOutcome,
          verbal_consent_note: call.description,
          call_reference: callReference?.trim() || null,
        },
      });

      const attempts = await tx.callCenterOnBehalfAction.count({
        where: { offer_id: offerId, action_type: 'ghost_call_attempt' },
      });

      if (attempts < GHOST_EXIT_ATTEMPTS) {
        return { ok: true as const, data: { attempts, expired: false } };
      }

      // Terminal exit — same effect as the cron's 5-day path.
      const updated = await tx.offer.updateMany({ where: { id: offerId, status: 'ghost' }, data: { status: 'expired' } });
      if (updated.count === 0) return { ok: true as const, data: { attempts, expired: false } };

      await tx.inAppNotification.create({
        data: {
          recipient_id: offer.tenant_id,
          template_id: 'offer_ghost_expired',
          payload: { offer_id: offerId, listing_id: offer.listing_id },
          title: 'Offer closed — send a new one',
          body: 'We couldn’t reach the other party on your offer. Send a new offer or explore similar listings.',
          deep_link: `/offers/${offerId}`,
        },
      });
      await tx.listing.updateMany({
        where: { id: offer.listing_id, reverification_flagged_at: null },
        data: { reverification_flagged_at: new Date() },
      });
      await tx.auditLog.createMany({
        data: [
          { action: 'offer_ghost_expired', entity_type: 'offer', entity_id: offerId, actor_id: actor.id, note: `Terminal ghost exit (${attempts} call attempts).` },
          { action: 'listing_flagged_reverification', entity_type: 'listing', entity_id: offer.listing_id, actor_id: actor.id, note: 'Lister unreachable after 3 call attempts — flagged for re-verification.' },
        ],
      });
      return { ok: true as const, data: { attempts, expired: true } };
    });

    if (!result.ok) return { data: null, error: result.error };
    revalidatePath('/admin/call-center/ghost');
    return ok(result.data);
  } catch (e) {
    console.error('[logGhostCallAttempt]', e);
    return err('INTERNAL', 'Failed to log the call attempt.');
  }
}

/**
 * Straightforward identity lookup to help the agent decide organic vs matched on
 * an off-platform close (§4 outcome 1) — NOT an algorithm. Returns on-platform
 * offers/leads on the SAME listing whose tenant name or contact matches the
 * incoming tenant's. The agent reads these and chooses; nothing is auto-decided.
 */
export interface GhostIdentityMatch {
  kind: 'offer' | 'lead';
  id: string;
  name: string | null;
  contact: string | null;
}

export async function findGhostIdentityMatches(
  listingId: string,
  query: { name?: string; phone?: string },
): Promise<ServerActionResult<GhostIdentityMatch[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!GHOST_ROLES.includes(actor.role)) return err('FORBIDDEN', 'Call center only.');

  const name = query.name?.trim();
  const phone = query.phone?.trim();
  if (!name && !phone) return ok([]);

  const nameFilter = name ? { contains: name, mode: 'insensitive' as const } : undefined;

  const [offers, leads] = await Promise.all([
    prisma.offer.findMany({
      where: {
        listing_id: listingId,
        tenant: {
          OR: [
            ...(nameFilter ? [{ full_name: nameFilter }] : []),
            ...(phone ? [{ phone_number: { contains: phone } }] : []),
          ],
        },
      },
      select: { id: true, tenant: { select: { full_name: true, phone_number: true } } },
      take: 20,
    }),
    prisma.lead.findMany({
      where: {
        listing_id: listingId,
        OR: [
          ...(nameFilter ? [{ prospect_name: nameFilter }] : []),
          ...(phone ? [{ prospect_contact: { contains: phone } }] : []),
        ],
      },
      select: { id: true, prospect_name: true, prospect_contact: true },
      take: 20,
    }),
  ]);

  return ok([
    ...offers.map((o) => ({ kind: 'offer' as const, id: o.id, name: o.tenant.full_name, contact: o.tenant.phone_number })),
    ...leads.map((l) => ({ kind: 'lead' as const, id: l.id, name: l.prospect_name, contact: l.prospect_contact })),
  ]);
}

/**
 * §4 outcome 1 — the lister closed off-platform. Closes the ghost offer and takes
 * the listing to its outside-platform terminal status. `matched` additionally
 * writes a distinct leakage-review audit action; `organic` writes the neutral one
 * (a soft per-lister signal, never an automatic accusation). The organic/matched
 * decision is the agent's — this action records it, it does not compute it.
 */
export async function resolveGhostOffPlatform(
  offerId: string,
  kind: 'organic' | 'matched',
  note: string,
  matchedRef?: { kind: 'offer' | 'lead'; id: string },
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!GHOST_ROLES.includes(actor.role)) return err('FORBIDDEN', 'Call center only.');
  if (!note?.trim()) return err('VALIDATION_ERROR', 'A resolution note is required.');

  try {
    const result = await prisma.$transaction(async (tx) => {
      const offer = await tx.offer.findUnique({
        where: { id: offerId },
        select: { status: true, listing_id: true, listing: { select: { purpose: true } } },
      });
      if (!offer) return { ok: false as const, error: appError('NOT_FOUND', 'Offer not found.') };
      if (offer.status !== 'ghost') return { ok: false as const, error: appError('CONFLICT', 'This offer is no longer in the ghost queue.') };

      // Close the offer (terminal — no terms were rejected) and take the listing
      // to the matching outside-platform status.
      await tx.offer.updateMany({ where: { id: offerId, status: 'ghost' }, data: { status: 'expired' } });
      const listingStatus = offer.listing.purpose === 'sale' ? 'sold_outside_platform' : 'rented_outside_platform';
      await tx.listing.update({ where: { id: offer.listing_id }, data: { status: listingStatus } });

      await tx.auditLog.create({
        data: {
          action: kind === 'matched' ? 'offer_closed_off_platform_matched' : 'offer_closed_off_platform_organic',
          entity_type: 'offer',
          entity_id: offerId,
          actor_id: actor.id,
          new_value: kind === 'matched' && matchedRef ? { matched: matchedRef } : undefined,
          note: `${kind === 'matched' ? 'Off-platform close MATCHED an on-platform party — flagged for leakage review' : 'Off-platform close (organic, no match)'}: ${note.trim()}`,
        },
      });
      return { ok: true as const, data: { id: offerId } };
    });

    if (!result.ok) return { data: null, error: result.error };
    revalidatePath('/admin/call-center/ghost');
    return ok(result.data);
  } catch (e) {
    console.error('[resolveGhostOffPlatform]', e);
    return err('INTERNAL', 'Failed to resolve the off-platform close.');
  }
}
