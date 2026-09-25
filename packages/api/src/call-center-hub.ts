'use server';

import { prisma, type OfferStatus } from '@Gezalink/database';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { attemptExpiryWarningCutoff, requestAgingCutoff, offerBreachCutoff } from './call-center-sla';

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
  /** This actor's own open callbacks (ASSIGNED, not pooled — see callbacks.ts). */
  callbacks: number;
}

export interface CallCenterWorkstation {
  counts: CallCenterQueueCounts;
  /**
   * What THIS operator cleared today: attempts converted, briefs matched or
   * closed, and on-behalf/ghost call records filed. Deliberately actor-scoped —
   * it is the agent's own shift tally, not the team's.
   */
  handledToday: number;
  handled: {
    conversions: number;
    requests: number;
    calls: number;
    /** Phase 5 — attempts this actor gave up on today (§2.8's real value for
     *  ContactAttemptStatus.unreachable), kept out of handledToday: giving up
     *  on a customer is not a conversion to tally as if it were. */
    unreachable: number;
    /** Phase 5 — this actor's OWN assigned callbacks completed today. No
     *  `completed_by_id` column exists on Callback, so this is scoped by
     *  `assigned_to_id` the same way the `callbacks` count above is — it can
     *  undercount a super_admin completing someone else's callback. */
    callbacksCompleted: number;
  };
  /** Everything above that is waiting on somebody picking up a phone. */
  waitingOnCall: number;
  sla: {
    total: number;
    attemptsExpiring: number;
    requestsAging: number;
    offersBreached: number;
    chasesOverdue: number;
    /** Assigned-to-this-actor callbacks past their due_at (platform-wide for super_admin). */
    callbacksOverdue: number;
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
  const expiringBy = attemptExpiryWarningCutoff(now);
  const agingBefore = requestAgingCutoff(now);
  const breachedBefore = offerBreachCutoff(now);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  const liveOffers = { status: { in: ['awaiting_owner', 'awaiting_tenant'] as OfferStatus[] }, backup_queued_at: null, ...offerScope };
  // Assigned, not pooled (§5 Phase 4) — a callback is a promise ONE agent made,
  // so it is scoped by assigned_to_id like offers, never by city like
  // attempts/requests.
  const callbackScope = actor.role === 'super_admin' ? {} : { assigned_to_id: actor.id };

  try {
    const [
      attempts, attemptsExpiring,
      requests, requestsAging,
      offers, offersBreached,
      ghost,
      chases, chasesOverdue,
      callbacks, callbacksOverdue,
      conversions, requestsMatched, requestsClosed, calls,
      unreachable, callbacksCompleted,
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
      prisma.callback.count({ where: { status: 'scheduled', ...callbackScope } }),
      prisma.callback.count({ where: { status: 'scheduled', due_at: { lt: now }, ...callbackScope } }),
      prisma.contactAttempt.count({ where: { converted_by_id: actor.id, converted_at: { gte: startOfToday } } }),
      prisma.propertyRequest.count({ where: { matched_by_id: actor.id, matched_at: { gte: startOfToday } } }),
      prisma.propertyRequest.count({ where: { closed_by_id: actor.id, closed_at: { gte: startOfToday } } }),
      prisma.callCenterOnBehalfAction.count({ where: { agent_id: actor.id, created_at: { gte: startOfToday } } }),
      prisma.auditLog.count({
        where: { action: 'contact_attempt_marked_unreachable', actor_id: actor.id, created_at: { gte: startOfToday } },
      }),
      prisma.callback.count({
        where: { assigned_to_id: actor.id, status: 'completed', completed_at: { gte: startOfToday } },
      }),
    ]);

    const handledRequests = requestsMatched + requestsClosed;
    return ok({
      counts: { attempts, requests, offers, ghost, listerVerification: chases, callbacks },
      handledToday: conversions + handledRequests + calls,
      handled: { conversions, requests: handledRequests, calls, unreachable, callbacksCompleted },
      waitingOnCall: attempts + requests + ghost + chases + callbacks,
      sla: {
        total: attemptsExpiring + requestsAging + offersBreached + chasesOverdue + callbacksOverdue,
        attemptsExpiring,
        requestsAging,
        offersBreached,
        chasesOverdue,
        callbacksOverdue,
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
  // 'advisor' admitted here (not via HUB_ROLES, which gates the hub chrome
  // itself and stays call-center-only) so the case workspace's "find me
  // something else" bridge (FindMeBridgePanel) has sub-cities to offer
  // (Phase 2 — plan §2.3's reuse of LeadQualification).
  if (!actor || ![...HUB_ROLES, 'advisor'].includes(actor.role)) {
    return { data: null, error: appError('UNAUTHORIZED', 'Call Center only.') };
  }

  // An advisor has no CallCenterAssignment rows (that table is call-center
  // geography, not theirs) — scope by their own AdvisorProfile city instead,
  // so the picker isn't emptied by a `city_id IN ()` match-nothing filter.
  let cityIds: string[] | null;
  if (actor.role === 'super_admin') {
    cityIds = null;
  } else if (actor.role === 'advisor') {
    const advisor = await prisma.advisorProfile.findUnique({
      where: { id: actor.id },
      select: { assigned_sub_city: { select: { city_id: true } } },
    });
    cityIds = advisor ? [advisor.assigned_sub_city.city_id] : [];
  } else {
    const assignments = await prisma.callCenterAssignment.findMany({
      where: { profile_id: actor.id },
      select: { city_id: true },
    });
    cityIds = assignments.map((r) => r.city_id);
  }

  const rows = await prisma.subCity.findMany({
    where: { is_active: true, ...(cityIds === null ? {} : { city_id: { in: cityIds } }) },
    orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
    select: { id: true, name: true, city: { select: { name: true } } },
  });

  return { data: rows.map((s) => ({ id: s.id, name: s.name, city: s.city.name })), error: null };
}
