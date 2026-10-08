import { describe, it, expect } from 'vitest';
import { NEXT_ACTIONS } from '@Gezalink/api/domain/advisor-queues';
import type {
  AdvisorDashboard,
  DashboardShowing,
  MyRequirementRow,
  NextAction,
} from '@Gezalink/api/domain/advisor-queues';
import {
  BUCKET_ORDER,
  REQUIREMENT_BUCKET_KEYS,
  TAB_FOR_NEXT_ACTION,
  WORKSPACE_TABS,
  bucketDashboard,
  bucketForNextAction,
  fieldShowingHref,
  isRequirementBucket,
  requirementHref,
} from './advisor-meta';

const NOW = new Date('2026-10-03T10:00:00Z');

function req(over: Partial<MyRequirementRow> & { id: string; nextAction: NextAction }): MyRequirementRow {
  return {
    status: 'active',
    customerId: `c-${over.id}`,
    customerName: `Customer ${over.id}`,
    criteria: { purpose: 'rent', propertyTypes: ['apartment'], subCity: 'Bole', budgetMax: '25000', bedroomsMin: 2 },
    nextActionLabel: over.nextAction,
    nextFollowUpDueAt: null,
    shortlistLive: 1,
    liveOffers: 0,
    liveShowings: 0,
    qualifiedAt: null,
    lastActivityAt: NOW,
    createdAt: NOW,
    ...over,
  };
}

function showing(over: Partial<DashboardShowing> & { id: string }): DashboardShowing {
  return {
    requirementId: 'r-s',
    customerName: 'Selam',
    listingTitle: '2BR Bole',
    scheduledAt: NOW,
    status: 'confirmed',
    executor: { id: 'u1', name: 'Dawit' },
    ...over,
  };
}

function dashboard(over: Partial<AdvisorDashboard> = {}): AdvisorDashboard {
  return {
    cards: {} as AdvisorDashboard['cards'],
    requirements: [],
    showingsConducting: [],
    showingsDelegated: [],
    offersNeedingAction: [],
    ...over,
  };
}

const bucket = (b: ReturnType<typeof bucketDashboard>, key: string) => b.find((x) => x.key === key)!;

describe('every next action has somewhere to go', () => {
  it('claims every action the domain can derive except monitoring', () => {
    for (const a of NEXT_ACTIONS) {
      if (a === 'monitoring') expect(bucketForNextAction(a)).toBeNull();
      else expect(bucketForNextAction(a), `${a} has no bucket`).not.toBeNull();
    }
  });

  it('names a real workspace tab for every action', () => {
    for (const a of NEXT_ACTIONS) expect(WORKSPACE_TABS).toContain(TAB_FOR_NEXT_ACTION[a]);
  });

  it('sends each action to the tab that clears it', () => {
    expect(TAB_FOR_NEXT_ACTION.needs_first_contact).toBe('activity');
    expect(TAB_FOR_NEXT_ACTION.needs_matching).toBe('matching');
    expect(TAB_FOR_NEXT_ACTION.showing_upcoming).toBe('showings');
    expect(TAB_FOR_NEXT_ACTION.follow_up_due).toBe('follow-ups');
    for (const a of ['offer_awaiting_customer', 'offer_awaiting_property', 'offer_ghost'] as const) {
      expect(TAB_FOR_NEXT_ACTION[a]).toBe('offers');
    }
  });
});

describe('links', () => {
  it('opens the overview with no query and any other tab with ?tab=', () => {
    expect(requirementHref('r1')).toBe('/admin/requirements/r1');
    expect(requirementHref('r1', 'overview')).toBe('/admin/requirements/r1');
    expect(requirementHref('r1', 'offers')).toBe('/admin/requirements/r1?tab=offers');
  });

  it('opens the field screen for a showing', () => {
    expect(fieldShowingHref('s1')).toBe('/admin/schedule/showings/s1');
  });
});

describe('bucketDashboard', () => {
  it('returns every bucket, in the plan order, even when empty', () => {
    const buckets = bucketDashboard(dashboard(), NOW);
    expect(buckets.map((b) => b.key)).toEqual([...BUCKET_ORDER]);
    expect(buckets.every((b) => b.rows.length === 0 && b.title && b.hint)).toBe(true);
  });

  it('files each requirement in the bucket for its next action and links to the clearing tab', () => {
    const buckets = bucketDashboard(
      dashboard({
        requirements: [
          req({ id: 'a', nextAction: 'needs_first_contact' }),
          req({ id: 'b', nextAction: 'needs_matching' }),
          req({ id: 'c', nextAction: 'offer_awaiting_customer', liveOffers: 1 }),
          req({ id: 'd', nextAction: 'offer_awaiting_property', liveOffers: 1 }),
          req({ id: 'e', nextAction: 'offer_ghost', liveOffers: 1 }),
          req({ id: 'f', nextAction: 'follow_up_due', nextFollowUpDueAt: new Date('2026-10-03T09:00:00Z') }),
        ],
      }),
      NOW,
    );

    expect(bucket(buckets, 'needs_first_contact').rows[0].href).toBe('/admin/requirements/a?tab=activity');
    expect(bucket(buckets, 'needs_matching').rows[0].href).toBe('/admin/requirements/b?tab=matching');
    expect(bucket(buckets, 'offer_awaiting_customer').rows[0].href).toBe('/admin/requirements/c?tab=offers');
    expect(bucket(buckets, 'follow_up_due').rows[0].href).toBe('/admin/requirements/f?tab=follow-ups');

    // The property-side bucket holds both a quiet offer and a ghost, and flags the ghost.
    const property = bucket(buckets, 'offer_awaiting_property').rows;
    expect(property.map((r) => r.key)).toEqual(['d', 'e']);
    expect(property.find((r) => r.key === 'e')?.flag).toEqual({ label: 'Ghost', tone: 'red' });
    expect(property.find((r) => r.key === 'd')?.flag).toBeUndefined();
  });

  it('flags an overdue follow-up with how late it is, and one due within the window as due now', () => {
    const buckets = bucketDashboard(
      dashboard({
        requirements: [
          req({ id: 'late', nextAction: 'follow_up_due', nextFollowUpDueAt: new Date('2026-10-03T07:00:00Z') }),
          req({ id: 'soon', nextAction: 'follow_up_due', nextFollowUpDueAt: new Date('2026-10-03T10:10:00Z') }),
        ],
      }),
      NOW,
    );
    const rows = bucket(buckets, 'follow_up_due').rows;
    expect(rows.find((r) => r.key === 'late')?.flag).toEqual({ label: 'Overdue 3h', tone: 'red' });
    expect(rows.find((r) => r.key === 'soon')?.flag).toEqual({ label: 'Due now', tone: 'amber' });
  });

  it('never shows a monitoring requirement', () => {
    const buckets = bucketDashboard(dashboard({ requirements: [req({ id: 'm', nextAction: 'monitoring' })] }), NOW);
    expect(buckets.flatMap((b) => b.rows)).toEqual([]);
  });

  it("sends a showing I'm conducting to the field screen, and a delegated one to the requirement's Showings tab", () => {
    const buckets = bucketDashboard(
      dashboard({
        showingsConducting: [showing({ id: 's1', requirementId: 'r1', status: 'in_progress' })],
        showingsDelegated: [showing({ id: 's2', requirementId: 'r2' })],
      }),
      NOW,
    );
    const conducting = bucket(buckets, 'conducting').rows[0];
    expect(conducting.href).toBe('/admin/schedule/showings/s1');
    expect(conducting.flag).toEqual({ label: 'Live', tone: 'amber' });

    const delegated = bucket(buckets, 'delegated').rows[0];
    expect(delegated.href).toBe('/admin/requirements/r2?tab=showings');
    expect(delegated.subtitle).toContain('Dawit will run it');
  });

  it("does not list the same visit twice: a requirement already in a showing list is left out of 'other showings'", () => {
    const buckets = bucketDashboard(
      dashboard({
        requirements: [
          req({ id: 'r-s', nextAction: 'showing_upcoming', liveShowings: 1 }),
          req({ id: 'r-later', nextAction: 'showing_upcoming', liveShowings: 1 }),
        ],
        showingsDelegated: [showing({ id: 's2', requirementId: 'r-s' })],
      }),
      NOW,
    );
    expect(bucket(buckets, 'showings_upcoming').rows.map((r) => r.key)).toEqual(['r-later']);
  });

  it('offers a "see all" filter for exactly the buckets that filter requirements', () => {
    const buckets = bucketDashboard(dashboard(), NOW);
    for (const b of buckets) {
      if (isRequirementBucket(b.key)) expect(b.seeAllHref).toBe(`/admin/requirements?bucket=${b.key}`);
      else expect(b.seeAllHref).toBeUndefined();
    }
    expect(REQUIREMENT_BUCKET_KEYS).not.toContain('conducting');
    expect(REQUIREMENT_BUCKET_KEYS).not.toContain('delegated');
  });
});
