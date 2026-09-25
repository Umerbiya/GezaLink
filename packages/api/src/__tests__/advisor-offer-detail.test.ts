import { describe, it, expect, beforeEach, vi } from 'vitest';

// Phase 4 of docs/advisor/sep_25_implementationplan.md (§2.10, §4 Phase 4):
// the missing per-offer detail route. These pin getAdvisorOfferDetail's role
// gate + scope (mirrors getAdvisorOfferQueue's own scope shape, restricted to
// the /admin/advisor route-rule roles — call_center_agent is deliberately
// absent) and recordAdvisorAction's loosened terminal-status check (ghost is
// now an outreachable state; true terminal statuses still reject).

const getMyProfile = vi.fn();
const assertActiveAssignment = vi.fn();
const offerFindFirst = vi.fn();
const offerFindUnique = vi.fn();
const listerTaskFindFirst = vi.fn();
const offerAdvisorActionCreate = vi.fn();
const offerAdvisorActionFindFirst = vi.fn();
const cityAdminFindUnique = vi.fn();
const subCityAdminFindUnique = vi.fn();

vi.mock('../profile', () => ({ getMyProfile: (...a: unknown[]) => getMyProfile(...a) }));
vi.mock('../session-security', () => ({ assertActiveAssignment: (...a: unknown[]) => assertActiveAssignment(...a) }));
vi.mock('../auth', () => ({ createClient: vi.fn(), getServerSession: vi.fn() }));
vi.mock('../customer-identity', () => ({ resolveCustomerIdentity: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    offer: { findFirst: (...a: unknown[]) => offerFindFirst(...a), findUnique: (...a: unknown[]) => offerFindUnique(...a) },
    listerVerificationTask: { findFirst: (...a: unknown[]) => listerTaskFindFirst(...a) },
    offerAdvisorAction: {
      create: (...a: unknown[]) => offerAdvisorActionCreate(...a),
      findFirst: (...a: unknown[]) => offerAdvisorActionFindFirst(...a),
    },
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
  assigned_advisor: { full_name: 'Advisor One' },
  listing: { id: 'listing-1', title: 'Nice Flat', price: { toString: () => '12000' }, sub_city: { name: 'Bole', city: { name: 'Addis Ababa' } } },
  events: [],
  advisor_actions: [],
};

beforeEach(() => {
  vi.clearAllMocks();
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
    expect(offerFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: OFFER_ID, assigned_advisor_id: 'adv-1' }) }),
    );
    expect(res.data?.ghost_at).toBe(baseOffer.ghost_at.toISOString());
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
  const loadedOffer = {
    id: OFFER_ID,
    status: 'ghost',
    assigned_advisor_id: 'adv-1',
    tenant_id: 'tenant-1',
    listing: { id: 'listing-1', owner_id: 'owner-1', local_broker_id: null },
  };

  beforeEach(() => {
    getMyProfile.mockResolvedValue({ data: { id: 'adv-1', role: 'advisor' } });
    assertActiveAssignment.mockResolvedValue({ data: true, error: null });
  });

  it('allows logging outreach on a ghosted offer (Phase 4 — the informal chase)', async () => {
    offerFindUnique.mockResolvedValue(loadedOffer);
    offerAdvisorActionCreate.mockResolvedValue({
      id: 'action-1', type: 'owner_outreach_logged', note: null, created_at: new Date(), advisor: { full_name: 'Advisor One' },
    });
    const res = await recordAdvisorAction({ offerId: OFFER_ID, type: 'owner_outreach_logged' });
    expect(res.error).toBeNull();
    expect(res.data?.type).toBe('owner_outreach_logged');
  });

  it('still rejects a truly terminal offer (accepted)', async () => {
    offerFindUnique.mockResolvedValue({ ...loadedOffer, status: 'accepted' });
    const res = await recordAdvisorAction({ offerId: OFFER_ID, type: 'owner_outreach_logged' });
    expect(res.error?.code).toBe('CONFLICT');
    expect(offerAdvisorActionCreate).not.toHaveBeenCalled();
  });
});
