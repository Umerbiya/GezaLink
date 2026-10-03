import { describe, it, expect, beforeEach, vi } from 'vitest';

// Phase 4 of docs/advisor/sep_25_implementationplan.md (§2.10, §4 Phase 4):
// the missing per-offer detail route. These pin getAdvisorOfferDetail's role
// gate + scope (mirrors getAdvisorOfferQueue's own scope shape, restricted to
// the /admin/advisor route-rule roles — call_center_agent is deliberately
// absent) and recordAdvisorAction's loosened terminal-status check (ghost is
// now an outreachable state; true terminal statuses still reject).
//
// Phase 2.7: the advisor of an offer is its REQUIREMENT's current advisor, so the
// scope is now `requirement.current_advisor` (with `assigned_advisor_id` only a
// fallback for a row that has no requirement), and `recordAdvisorAction` is a
// legacy-signature wrapper over `logActivity` / `nudgePropertySide` — the
// `offer_advisor_actions` table is no longer written.

const getMyProfile = vi.fn();
const assertActiveAssignment = vi.fn();
const offerFindFirst = vi.fn();
const offerFindUnique = vi.fn();
const listerTaskFindFirst = vi.fn();
const activityFindMany = vi.fn();
const resolveActor = vi.fn();
const logActivity = vi.fn();
const nudgePropertySide = vi.fn();
const offerFactsFn = vi.fn();
const cityAdminFindUnique = vi.fn();
const subCityAdminFindUnique = vi.fn();

vi.mock('../profile', () => ({ getMyProfile: (...a: unknown[]) => getMyProfile(...a) }));
vi.mock('../session-security', () => ({ assertActiveAssignment: (...a: unknown[]) => assertActiveAssignment(...a) }));
vi.mock('../auth', () => ({ createClient: vi.fn(), getServerSession: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('../domain/actor', () => ({ resolveActor: (...a: unknown[]) => resolveActor(...a) }));
vi.mock('../domain/activities', () => ({
  getActivityTimeline: vi.fn(),
  logActivity: (...a: unknown[]) => logActivity(...a),
  nudgePropertySide: (...a: unknown[]) => nudgePropertySide(...a),
}));
vi.mock('../domain/offers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../domain/offers')>()),
  offerFacts: (...a: unknown[]) => offerFactsFn(...a),
}));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    offer: { findFirst: (...a: unknown[]) => offerFindFirst(...a), findUnique: (...a: unknown[]) => offerFindUnique(...a) },
    listerVerificationTask: { findFirst: (...a: unknown[]) => listerTaskFindFirst(...a) },
    activity: { findMany: (...a: unknown[]) => activityFindMany(...a) },
    cityAdminProfile: { findUnique: (...a: unknown[]) => cityAdminFindUnique(...a) },
    subCityAdminProfile: { findUnique: (...a: unknown[]) => subCityAdminFindUnique(...a) },
  },
  Prisma: {},
}));

import { getAdvisorOfferDetail, recordAdvisorAction } from '../offers';

const OFFER_ID = '11111111-1111-1111-1111-111111111111';

const baseOffer = {
  id: OFFER_ID,
  status: 'ghost',
  occupant_count: 2,
  move_in_date: new Date('2026-10-01'),
  move_in_end_date: null,
  lease_duration_months: 12,
  occupant_type: 'family',
  has_pets: false,
  initial_amount: { toString: () => '10000' },
  current_amount: { toString: () => '10500' },
  last_actor_role: 'tenant',
  backup_queued_at: null,
  ghost_at: new Date('2026-09-20'),
  created_at: new Date('2026-09-01'),
  updated_at: new Date('2026-09-20'),
  tenant: { full_name: 'Tenant One' },
  customer: { full_name: 'Customer One' },
  assigned_advisor: { full_name: 'Advisor One' },
  requirement: { current_advisor: { full_name: 'Advisor One' } },
  listing: { id: 'listing-1', title: 'Nice Flat', price: { toString: () => '12000' }, sub_city: { name: 'Bole', city: { name: 'Addis Ababa' } } },
  events: [],
  advisor_actions: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  activityFindMany.mockResolvedValue([]);
});

describe('getAdvisorOfferDetail', () => {
  it('rejects an unauthenticated caller', async () => {
    getMyProfile.mockResolvedValue({ data: null });
    const res = await getAdvisorOfferDetail(OFFER_ID);
    expect(res.error?.code).toBe('UNAUTHORIZED');
    expect(offerFindFirst).not.toHaveBeenCalled();
  });

  it('rejects call_center_agent — no /admin/advisor route for them to land on', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'agent-1', role: 'call_center_agent' } });
    const res = await getAdvisorOfferDetail(OFFER_ID);
    expect(res.error?.code).toBe('FORBIDDEN');
    expect(offerFindFirst).not.toHaveBeenCalled();
  });

  it('scopes an advisor to their own assigned offers', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'adv-1', role: 'advisor' } });
    offerFindFirst.mockResolvedValue(baseOffer);
    listerTaskFindFirst.mockResolvedValue(null);
    const res = await getAdvisorOfferDetail(OFFER_ID);
    expect(res.error).toBeNull();
    // The offer's advisor is the requirement's current advisor; assigned_advisor_id
    // answers only for a row with no requirement yet.
    expect(offerFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: OFFER_ID,
          OR: [
            { requirement: { current_advisor: { id: 'adv-1' } } },
            { requirement_id: null, assigned_advisor: { id: 'adv-1' } },
          ],
        }),
      }),
    );
    expect(res.data?.ghost_at).toBe(baseOffer.ghost_at.toISOString());
    // The customer is named, and the advisor comes from the requirement.
    expect(res.data).toMatchObject({ tenant_name: 'Customer One', advisor_name: 'Advisor One' });
  });

  it('returns NOT_FOUND when the offer is not in the advisor scope', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'adv-1', role: 'advisor' } });
    offerFindFirst.mockResolvedValue(null);
    const res = await getAdvisorOfferDetail(OFFER_ID);
    expect(res.error?.code).toBe('NOT_FOUND');
  });

  it('surfaces the open lister-verification chase riding on the offer', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'adv-1', role: 'advisor' } });
    offerFindFirst.mockResolvedValue(baseOffer);
    listerTaskFindFirst.mockResolvedValue({
      id: 'task-1', trigger: 'ghost_ladder', attempt_count: 2, sla_due_at: new Date('2026-09-01'),
    });
    const res = await getAdvisorOfferDetail(OFFER_ID);
    expect(res.data?.lister_task).toEqual(
      expect.objectContaining({ id: 'task-1', attempt_count: 2, overdue: true }),
    );
  });
});

describe('recordAdvisorAction — terminal-status gate', () => {
  const advisor = { id: 'adv-1', role: 'advisor', assignmentStatus: 'active' };
  const liveFacts = {
    id: OFFER_ID, listingId: 'listing-1', requirementId: 'req-1', customerId: 'cust-1', customerProfileId: 'p-1',
    statusV2: 'submitted', legacyStatus: 'awaiting_owner', ghostAt: new Date('2026-09-20'),
    listingResponderId: 'owner-1', cityId: 'c', subCityId: 's', currentAdvisorId: 'adv-1', requirementStatus: 'active',
  };
  const loggedRow = {
    id: 'activity-1', type: 'owner_outreach', direction: 'outbound', body: 'Reached out to the property side.',
    actor: { id: 'adv-1', full_name: 'Advisor One' }, createdAt: new Date(),
  };

  beforeEach(() => {
    resolveActor.mockResolvedValue({ data: advisor, error: null });
    assertActiveAssignment.mockResolvedValue({ data: true, error: null });
  });

  it('allows logging outreach on a ghosted offer (Phase 4 — the informal chase), as an activity on the offer', async () => {
    offerFactsFn.mockResolvedValue(liveFacts);
    logActivity.mockResolvedValue(loggedRow);
    const res = await recordAdvisorAction({ offerId: OFFER_ID, type: 'owner_outreach_logged' });
    expect(res.error).toBeNull();
    expect(res.data?.type).toBe('owner_outreach_logged');
    expect(logActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'owner_outreach', direction: 'outbound', offerId: OFFER_ID, requirementId: 'req-1', customerId: 'cust-1',
      }),
      advisor,
    );
  });

  it('still rejects a truly terminal offer (accepted)', async () => {
    offerFactsFn.mockResolvedValue({ ...liveFacts, statusV2: 'accepted', legacyStatus: 'accepted', ghostAt: null });
    const res = await recordAdvisorAction({ offerId: OFFER_ID, type: 'owner_outreach_logged' });
    expect(res.error?.code).toBe('CONFLICT');
    expect(logActivity).not.toHaveBeenCalled();
  });

  it('routes a nudge through nudgePropertySide and reads it back as an owner_nudged action', async () => {
    nudgePropertySide.mockResolvedValue({
      offerId: OFFER_ID, recipientId: 'owner-1',
      activity: { ...loggedRow, body: 'Nudged the property side to respond.' },
    });
    const res = await recordAdvisorAction({ offerId: OFFER_ID, type: 'owner_nudged' });
    expect(res.data?.type).toBe('owner_nudged');
    expect(nudgePropertySide).toHaveBeenCalledWith(OFFER_ID, advisor, { note: undefined });
    expect(logActivity).not.toHaveBeenCalled();
  });

  it('refuses a blocked advisor before touching the offer', async () => {
    assertActiveAssignment.mockResolvedValue({ data: null, error: { code: 'FORBIDDEN', message: 'blocked' } });
    const res = await recordAdvisorAction({ offerId: OFFER_ID, type: 'note', note: 'x' });
    expect(res.error?.code).toBe('FORBIDDEN');
    expect(offerFactsFn).not.toHaveBeenCalled();
  });
});
