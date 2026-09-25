'use server';

import type { PropertyType } from '@Gezalink/database';

import { appError } from './errors';
import { getMyProfile } from './profile';
import { getPendingContactAttempts, type ContactAttemptRow } from './contact-attempts';
import { getPendingPropertyRequests, type PropertyRequestRow } from './property-requests';
import { getAdvisorOfferQueue, type AdvisorOfferRow } from './offers';
import { getGhostOfferQueue, type GhostOfferRow } from './ghost-offers';
import { getListerVerificationQueue, type ListerVerificationRow } from './lister-verification';
import {
  type SlaState as SharedSlaState,
  attemptSlaState,
  requestSlaState,
  offerSlaStateFromBucket,
  listerChaseSlaState,
} from './call-center-sla';

/**
 * Unified inbox read model (Phase 2 — docs/callcenter/sep_25_implementationplan.md
 * §5 Phase 2, scope item 1).
 *
 * A NORMALIZED PROJECTION, not a table and not a new entity — exactly the shape
 * the plan specifies: `{kind, id, customer, subject, received_at, priority,
 * status, assigned_to, sla_state, href}`. Every field is read straight off the
 * FIVE ALREADY-SHIPPED, ALREADY-SCOPED queue actions
 * (getPendingContactAttempts, getPendingPropertyRequests, getAdvisorOfferQueue,
 * getGhostOfferQueue, getListerVerificationQueue) — this is why Phase 2 is "the
 * cheapest big win" per the plan's own words. Nothing here re-derives scoping,
 * re-derives SLA thresholds, or re-implements a query those five already run.
 * The five per-queue tabs and pages are completely untouched; `All` is an
 * addition that reads through them, never a replacement.
 *
 * SUB-CITY / PROPERTY-TYPE SCOPE ONLY APPLIES TO TWO OF THE FIVE. Attempts and
 * requests already accept `QueueScopeFilter`'s `{subCityIds, propertyTypes}`
 * shape and narrow correctly. Offers, ghost offers and the lister-verification
 * chase are PLATFORM-WIDE BY DESIGN — call-center-hub.ts's own comment says so,
 * and none of their three dedicated queue pages offer that filter either. This
 * mirrors that existing posture rather than inventing scoping those three rows
 * have never had.
 *
 * NO KEYSET CURSOR ACROSS FIVE HETEROGENEOUS SOURCES. Each source is fetched
 * bounded (the same caps its own queue already uses — up to 100 attempts/
 * requests, up to 500 each of offers/ghost/lister, matching ADVISOR_QUEUE_CAP
 * in offers.ts and the two 500-row takes in ghost-offers.ts / lister-
 * verification.ts), merged, sorted in application code, and paginated with a
 * plain numeric offset. A true keyset cursor spanning five different id spaces
 * would need every source's own bounding column threaded through the cursor for
 * a merge that never exceeds ~1700 rows — the same cap-instead-of-keyset
 * trade-off getAdvisorOfferQueue already made for its own single-source case.
 */

export type InboxKind = 'attempt' | 'request' | 'offer' | 'ghost' | 'lister_chase';
/** The shared three-value vocabulary from call-center-sla.ts (Phase 5) — kept
 *  as its own exported name here since this is the type call-center callers
 *  actually import, but it is not a second declaration of it. */
export type InboxSlaState = SharedSlaState;
export type InboxSort = 'newest' | 'urgent';

/** Both roles that get the hub chrome — mirrors HUB_ROLES in call-center-hub.ts. */
const HUB_ROLES = ['super_admin', 'call_center_agent'];

/**
 * Warmth ranking across all five row kinds — the plan's "source rank (offer >
 * find_me > contact, the SOURCE_RANK map already in getLeads)" extended to the
 * two operational-chase kinds getLeads never had to rank, because they aren't
 * Lead sources at all:
 *   0 offer  — a live negotiation, closest to a closed deal.
 *   1 ghost  — the SAME live offer, just idle; still closest to money.
 *   2 request — a qualified customer with no listing yet (find_me).
 *   3 lister_chase — blocks an EXISTING Path-A lead at the availability step
 *     (§2.3's "the thing that unblocks a stalled Path-A lead"), but the party on
 *     the other end of the call is the lister, not a customer.
 *   4 attempt — a fresh, unqualified tap (contact).
 * Lower is warmer. An unrecognised kind is impossible (the union is exhaustive)
 * but would sort last if the compiler is ever wrong about that.
 */
const SOURCE_RANK: Record<InboxKind, number> = {
  offer: 0,
  ghost: 1,
  request: 2,
  lister_chase: 3,
  attempt: 4,
};

const SLA_WEIGHT: Record<InboxSlaState, number> = { breached: 0, warning: 1, normal: 2 };

/** Bounded per-source fetch size — see the file header for why this isn't keyset. */
const SOURCE_CAP = 100;

export interface InboxRow {
  kind: InboxKind;
  id: string;
  /** The named party this row is about — the customer for four kinds, the
   *  LISTER for `lister_chase` (that queue's whole job is chasing the lister,
   *  not the tenant). */
  customer: string;
  subject: string;
  received_at: Date;
  status: string;
  /** Advisor name for `offer` rows; null for the four pooled kinds, which have
   *  no owner field — any agent in scope works any of them. */
  assigned_to: string | null;
  sla_state: InboxSlaState;
  priority: { bucket: 'urgent' | 'elevated' | 'normal'; source_rank: number };
  /** Deep-link to the row's real detail screen. `offer`/`ghost`/`lister_chase`
   *  have no per-row route — their "detail screen" IS the queue page (inline
   *  row cards/actions) — so these three link to that queue, anchored to the
   *  row where the page renders one. */
  href: string;
  /** Known only for `ghost`/`lister_chase` (their own queues already surface
   *  it for the party being chased). Null elsewhere — surfacing a raw phone for
   *  a pre-capture `attempt` would break the anti-leakage rule those rows are
   *  built around, and `request`/`offer` never show one on their own queues
   *  either. */
  phone: string | null;
}

function priorityBucket(sla: InboxSlaState, rank: number): InboxRow['priority']['bucket'] {
  if (sla === 'breached') return 'urgent';
  if (sla === 'warning' || rank <= 1) return 'elevated';
  return 'normal';
}

function fromAttempt(a: ContactAttemptRow): InboxRow {
  const sla = attemptSlaState(new Date(a.expires_at));
  return {
    kind: 'attempt',
    id: a.id,
    customer: `#${a.tenant_tag}`,
    subject: a.listing.title,
    received_at: new Date(a.created_at),
    status: 'pending',
    assigned_to: null,
    sla_state: sla,
    priority: { bucket: priorityBucket(sla, SOURCE_RANK.attempt), source_rank: SOURCE_RANK.attempt },
    href: `/admin/call-center/${a.id}`,
    phone: null,
  };
}

function fromRequest(r: PropertyRequestRow): InboxRow {
  const sla = requestSlaState(new Date(r.created_at));
  return {
    kind: 'request',
    id: r.id,
    customer: `#${r.tenant_tag}`,
    subject: r.summary,
    received_at: new Date(r.created_at),
    status: r.status,
    assigned_to: null,
    sla_state: sla,
    priority: { bucket: priorityBucket(sla, SOURCE_RANK.request), source_rank: SOURCE_RANK.request },
    href: `/admin/call-center/requests/${r.id}`,
    phone: null,
  };
}

function fromOffer(o: AdvisorOfferRow): InboxRow {
  // Reuses getAdvisorOfferQueue's OWN priority bucket rather than re-deriving
  // its hours-waiting formula — that bucketing is business logic (offers.ts's
  // computeOfferPriority), not the kind of small per-module SCOPE clause the
  // codebase deliberately duplicates elsewhere. offerSlaStateFromBucket (from
  // call-center-sla.ts) just collapses its four values onto the shared
  // vocabulary.
  const sla = offerSlaStateFromBucket(o.priority.bucket);
  return {
    kind: 'offer',
    id: o.id,
    customer: o.tenant_name,
    subject: o.listing.title,
    received_at: new Date(o.created_at),
    status: o.status,
    assigned_to: o.advisor_name,
    sla_state: sla,
    priority: { bucket: priorityBucket(sla, SOURCE_RANK.offer), source_rank: SOURCE_RANK.offer },
    href: '/admin/call-center/offers',
    phone: null,
  };
}

function fromGhost(g: GhostOfferRow): InboxRow {
  const sla: InboxSlaState = g.attempts_remaining === 0 ? 'breached' : g.call_attempts > 0 ? 'warning' : 'normal';
  return {
    kind: 'ghost',
    id: g.id,
    customer: g.tenant_name,
    subject: g.listing.title,
    // ghost_at is set the instant an offer enters the ladder, but stays typed
    // nullable on the row — fall back to "now" so a null never sorts a ghost
    // row to the front as if it just arrived.
    received_at: g.ghost_at ? new Date(g.ghost_at) : new Date(),
    status: 'ghost',
    assigned_to: null,
    sla_state: sla,
    priority: { bucket: priorityBucket(sla, SOURCE_RANK.ghost), source_rank: SOURCE_RANK.ghost },
    href: `/admin/call-center/ghost#ghost-row-${g.id}`,
    phone: g.contact.phone,
  };
}

function fromLister(t: ListerVerificationRow): InboxRow {
  // t.overdue is itself derived from sla_due_at (see getListerVerificationQueue) —
  // re-deriving from the raw timestamp here keeps this row's state coming from
  // the same function the dashboard's SLA matrix uses, not a second formula.
  const sla = listerChaseSlaState(new Date(t.sla_due_at), t.attempt_count);
  return {
    kind: 'lister_chase',
    id: t.id,
    customer: t.lister.name,
    subject: t.listing.title,
    received_at: new Date(t.created_at),
    status: 'open',
    assigned_to: null,
    sla_state: sla,
    priority: { bucket: priorityBucket(sla, SOURCE_RANK.lister_chase), source_rank: SOURCE_RANK.lister_chase },
    href: `/admin/call-center/lister-verification#lister-row-${t.id}`,
    phone: t.lister.phone,
  };
}

function sortRows(rows: InboxRow[], sort: InboxSort): InboxRow[] {
  if (sort === 'newest') {
    return [...rows].sort((a, b) => b.received_at.getTime() - a.received_at.getTime());
  }
  return [...rows].sort((a, b) => {
    const slaDiff = SLA_WEIGHT[a.sla_state] - SLA_WEIGHT[b.sla_state];
    if (slaDiff !== 0) return slaDiff;
    const rankDiff = a.priority.source_rank - b.priority.source_rank;
    if (rankDiff !== 0) return rankDiff;
    // Oldest first within the same urgency/warmth — the one waiting longest.
    return a.received_at.getTime() - b.received_at.getTime();
  });
}

export interface InboxFilters {
  subCityIds?: string[];
  propertyTypes?: PropertyType[];
}

export async function getUnifiedInboxRows(
  opts?: InboxFilters & { cursor?: string; pageSize?: number; sort?: InboxSort },
): Promise<{ data: InboxRow[] | null; nextCursor: string | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor || !HUB_ROLES.includes(actor.role)) {
    return { data: null, nextCursor: null, error: appError('UNAUTHORIZED', 'Call Center only.') };
  }

  const pageSize = Math.min(Math.max(opts?.pageSize ?? 30, 1), 100);
  const offset = Math.max(parseInt(opts?.cursor ?? '0', 10) || 0, 0);
  const sort = opts?.sort ?? 'newest';

  const [attemptsRes, requestsRes, offersRes, ghostRes, listerRes] = await Promise.all([
    getPendingContactAttempts({
      sort: 'newest', pageSize: SOURCE_CAP,
      subCityIds: opts?.subCityIds, propertyTypes: opts?.propertyTypes,
    }),
    getPendingPropertyRequests({
      pageSize: SOURCE_CAP,
      subCityIds: opts?.subCityIds, propertyTypes: opts?.propertyTypes,
    }),
    // Platform-wide by design (see file header) — no sub-city/type filter.
    getAdvisorOfferQueue(),
    getGhostOfferQueue(),
    getListerVerificationQueue(),
  ]);

  const rows: InboxRow[] = [
    ...(attemptsRes.data ?? []).map(fromAttempt),
    ...(requestsRes.data ?? []).map(fromRequest),
    ...(offersRes.data ?? []).map(fromOffer),
    ...(ghostRes.data ?? []).map(fromGhost),
    ...(listerRes.data ?? []).map(fromLister),
  ];

  const sorted = sortRows(rows, sort);
  const page = sorted.slice(offset, offset + pageSize);
  const nextCursor = offset + pageSize < sorted.length ? String(offset + pageSize) : null;

  return { data: page, nextCursor, error: null };
}
