'use server';

import { prisma, type OfferStatus } from '@Gezalink/database';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

/**
 * Call Center HUB read model (Phase 6 — third-order review §17 Phase 6; first
 * audit stage C0.2 + C5.1; Sep-22 audit §A.1 "merge all 4 queues" and §D.1
 * "Unified Operator Workstation Dashboard").
 *
 * WHAT THE PHASE FIXES. The call center was five separate top-level screens, each
 * knowing only its own count, and an agent had no way to see the shape of their
 * shift: how much work is waiting anywhere, what is about to breach, and what they
 * have actually cleared today. The sidebar answered the first question by listing
 * four routes and the other two not at all.
 *
 * ONE ACTION, NOT FIVE. Every hub page renders the same banner + tab strip, so the
 * counts behind them come from one call rather than each page fanning out to the
 * five queue actions (which would load rows to count them — `getGhostOfferQueue`
 * alone selects up to 500 offers with their listings). Everything here is a
 * `count`, and the SLA numbers are pure DB predicates.
 *
 * SCOPING IS COPIED, NOT REINVENTED. The attempt/request scopes are the same
 * per-agent city scoping those two modules apply (through the listing relation for
 * attempts, through the denormalized `city_id` for requests) — deliberately
 * duplicated as small local clauses rather than exported from there, because a
 * shared helper across four modules would have to know all four row shapes. The
 * ghost and lister-verification queues are platform-wide by design (see their own
 * modules), so they are counted unscoped here too: a tab badge that disagreed with
 * the list it opens is worse than no badge.
 */

/** Both roles that get the hub chrome. Advisors and the two admin roles reach the
 *  offer queue directly and never see this banner — see the offers page. */
const HUB_ROLES = ['super_admin', 'call_center_agent'];

/** Mirrors offers.ts's own SLA bucketing: an owner turn idle ≥48h is `breached`. */
const OFFER_BREACH_HOURS = 48;
/** Mirrors contact-attempts.ts's stat tile: the 30-minute expiry warning. */
const ATTEMPT_EXPIRY_WARNING_MINUTES = 30;
/** Mirrors property-requests.ts's AGING_HOURS: a brief waiting a day is starving. */
const REQUEST_AGING_HOURS = 24;

export interface CallCenterQueueCounts {
  /** Pending, unexpired "Call GezaLink" attempts. */
  attempts: number;
  /** Pending find-me briefs. */
  requests: number;
  /** Live managed offers this actor advises (platform-wide for super_admin). */
  offers: number;
  /** Ghosted offers awaiting a chase — platform-wide. */
  ghost: number;
  /** Open lister-verification chases — platform-wide. */
  listerVerification: number;
}

export interface CallCenterWorkstation {
  counts: CallCenterQueueCounts;
  /**
   * What THIS operator cleared today: attempts converted, briefs matched or
   * closed, and on-behalf/ghost call records filed. Deliberately actor-scoped —
   * it is the agent's own shift tally, not the team's.
   */
  handledToday: number;
  handled: { conversions: number; requests: number; calls: number };
  /** Everything above that is waiting on somebody picking up a phone. */
  waitingOnCall: number;
  sla: {
    total: number;
    attemptsExpiring: number;
    requestsAging: number;
    offersBreached: number;
    chasesOverdue: number;
  };
}

export async function getCallCenterWorkstation(): Promise<ServerActionResult<CallCenterWorkstation>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !HUB_ROLES.includes(actor.role)) return err('UNAUTHORIZED', 'Call Center only.');

  const cityIds =
    actor.role === 'super_admin'
      ? null
      : (await prisma.callCenterAssignment.findMany({
          where: { profile_id: actor.id },
          select: { city_id: true },
        })).map((r) => r.city_id);

  // Attempts reach their city through the listing; requests carry their own.
  const attemptScope = cityIds === null ? {} : { listing: { sub_city: { city_id: { in: cityIds } } } };
  const requestScope =
    cityIds === null ? {} : { OR: [{ city_id: { in: cityIds } }, { city_id: null }] };
  // Same rule offers.ts applies: an agent sees the offers assigned to them, a
  // super_admin sees every assigned offer platform-wide.
  const offerScope =
    actor.role === 'super_admin'
      ? { assigned_advisor_id: { not: null } }
      : { assigned_advisor_id: actor.id };

  const now = new Date();
  const expiringBy = new Date(now.getTime() + ATTEMPT_EXPIRY_WARNING_MINUTES * 60 * 1000);
  const agingBefore = new Date(now.getTime() - REQUEST_AGING_HOURS * 60 * 60 * 1000);
  const breachedBefore = new Date(now.getTime() - OFFER_BREACH_HOURS * 60 * 60 * 1000);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  const liveOffers = { status: { in: ['awaiting_owner', 'awaiting_tenant'] as OfferStatus[] }, backup_queued_at: null, ...offerScope };

  try {
    const [
      attempts, attemptsExpiring,
      requests, requestsAging,
      offers, offersBreached,
      ghost,
      chases, chasesOverdue,
      conversions, requestsMatched, requestsClosed, calls,
    ] = await Promise.all([
      prisma.contactAttempt.count({ where: { status: 'pending', expires_at: { gt: now }, ...attemptScope } }),
      prisma.contactAttempt.count({ where: { status: 'pending', expires_at: { gt: now, lte: expiringBy }, ...attemptScope } }),
      prisma.propertyRequest.count({ where: { status: 'pending', ...requestScope } }),
      prisma.propertyRequest.count({ where: { status: 'pending', created_at: { lt: agingBefore }, ...requestScope } }),
      prisma.offer.count({ where: liveOffers }),
      prisma.offer.count({ where: { ...liveOffers, status: 'awaiting_owner', updated_at: { lte: breachedBefore } } }),
      prisma.offer.count({ where: { status: 'ghost' } }),
      prisma.listerVerificationTask.count({ where: { status: 'open' } }),
      prisma.listerVerificationTask.count({ where: { status: 'open', sla_due_at: { lt: now } } }),
      prisma.contactAttempt.count({ where: { converted_by_id: actor.id, converted_at: { gte: startOfToday } } }),
      prisma.propertyRequest.count({ where: { matched_by_id: actor.id, matched_at: { gte: startOfToday } } }),
      prisma.propertyRequest.count({ where: { closed_by_id: actor.id, closed_at: { gte: startOfToday } } }),
      prisma.callCenterOnBehalfAction.count({ where: { agent_id: actor.id, created_at: { gte: startOfToday } } }),
    ]);

    const handledRequests = requestsMatched + requestsClosed;
    return ok({
      counts: { attempts, requests, offers, ghost, listerVerification: chases },
      handledToday: conversions + handledRequests + calls,
      handled: { conversions, requests: handledRequests, calls },
      waitingOnCall: attempts + requests + ghost + chases,
      sla: {
        total: attemptsExpiring + requestsAging + offersBreached + chasesOverdue,
        attemptsExpiring,
        requestsAging,
        offersBreached,
        chasesOverdue,
      },
    });
  } catch (e) {
    console.error('[getCallCenterWorkstation]', e);
    return err('INTERNAL', 'Failed to load the workstation summary.');
  }
}

export interface CallCenterSubCity {
  id: string;
  name: string;
  city: string;
}

/**
 * Sub-city options for the queue filters (C5.3). Scoped to the agent's assigned
 * cities so the dropdown can never offer a filter that would return nothing —
 * an agent filtering by a sub-city they don't serve looks like an empty queue,
 * not like a scoping rule.
 */
export async function getCallCenterSubCities(): Promise<{ data: CallCenterSubCity[] | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor || !HUB_ROLES.includes(actor.role)) return { data: null, error: appError('UNAUTHORIZED', 'Call Center only.') };

  const cityIds =
    actor.role === 'super_admin'
      ? null
      : (await prisma.callCenterAssignment.findMany({
          where: { profile_id: actor.id },
          select: { city_id: true },
        })).map((r) => r.city_id);

  const rows = await prisma.subCity.findMany({
    where: { is_active: true, ...(cityIds === null ? {} : { city_id: { in: cityIds } }) },
    orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
    select: { id: true, name: true, city: { select: { name: true } } },
  });

  return { data: rows.map((s) => ({ id: s.id, name: s.name, city: s.city.name })), error: null };
}
