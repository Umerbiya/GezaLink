import { describe, it, expect, beforeEach, vi } from 'vitest';

// Advisor workload hand-over (docs/advisor-role-implementation-plan.md §10,
// open decision 2 — the inverse case). A revoked advisor can never sign in
// again, so every offer/lead still pointing at them is stranded. These tests
// pin the three behaviours that make the hand-over safe: each case resolves
// against its OWN listing+tenant (not one bulk successor), an unresolvable case
// is NULLed rather than left on a dead pointer, and the departing advisor can
// never be handed their own case back.

const getMyProfile = vi.fn();
const resolveOwningAdvisorId = vi.fn();
const profileFindUnique = vi.fn();
const offerFindMany = vi.fn();
const offerUpdate = vi.fn();
const leadFindMany = vi.fn();
const leadUpdate = vi.fn();
const auditCreate = vi.fn();
const subCityAdminFindUnique = vi.fn();

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: vi.fn() }));
vi.mock('../profile', () => ({ getMyProfile: (...a: unknown[]) => getMyProfile(...a) }));
vi.mock('../session-security', () => ({ requireRecentReauth: vi.fn() }));
vi.mock('../advisor-ownership', () => ({
  resolveOwningAdvisorId: (...a: unknown[]) => resolveOwningAdvisorId(...a),
}));
vi.mock('@Gezalink/database', () => ({
  AssignmentStatus: { active: 'active', blocked: 'blocked', revoked: 'revoked' },
  prisma: {
    profile: { findUnique: (...a: unknown[]) => profileFindUnique(...a) },
    subCityAdminProfile: { findUnique: (...a: unknown[]) => subCityAdminFindUnique(...a) },
    offer: {
      findMany: (...a: unknown[]) => offerFindMany(...a),
      update: (...a: unknown[]) => offerUpdate(...a),
    },
    lead: {
      findMany: (...a: unknown[]) => leadFindMany(...a),
      update: (...a: unknown[]) => leadUpdate(...a),
    },
    auditLog: { create: (...a: unknown[]) => auditCreate(...a) },
  },
}));

import { reassignAdvisorWorkload } from '../role-assignment';

const SUPER_ADMIN = { id: 'admin-1', role: 'super_admin' };
const DEPARTING = 'advisor-old';

describe('reassignAdvisorWorkload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getMyProfile.mockResolvedValue({ data: SUPER_ADMIN });
    profileFindUnique.mockResolvedValue({ id: DEPARTING, role: 'advisor' });
    offerFindMany.mockResolvedValue([]);
    leadFindMany.mockResolvedValue([]);
    offerUpdate.mockResolvedValue({});
    leadUpdate.mockResolvedValue({});
    auditCreate.mockResolvedValue({});
  });

  it('resolves a successor per case, against that case’s own listing and tenant', async () => {
    offerFindMany.mockResolvedValue([
      { id: 'o1', listing_id: 'listing-a', tenant_id: 'tenant-a' },
      { id: 'o2', listing_id: 'listing-b', tenant_id: 'tenant-b' },
    ]);
    resolveOwningAdvisorId
      .mockResolvedValueOnce('advisor-a')
      .mockResolvedValueOnce('advisor-b');

    const res = await reassignAdvisorWorkload(DEPARTING);

    expect(res.error).toBeNull();
    expect(res.data?.offersReassigned).toBe(2);
    expect(resolveOwningAdvisorId).toHaveBeenNthCalledWith(1, {
      listingId: 'listing-a',
      tenantId: 'tenant-a',
    });
    // Two different successors — a bulk reassignment to one person would ignore
    // the sub-city tiering and pile the caseload onto whoever resolved first.
    expect(offerUpdate).toHaveBeenNthCalledWith(1, {
      where: { id: 'o1' },
      data: { assigned_advisor_id: 'advisor-a' },
    });
    expect(offerUpdate).toHaveBeenNthCalledWith(2, {
      where: { id: 'o2' },
      data: { assigned_advisor_id: 'advisor-b' },
    });
  });

  it('NULLs a case no advisor can be resolved for, and counts it as orphaned', async () => {
    offerFindMany.mockResolvedValue([{ id: 'o1', listing_id: 'l1', tenant_id: 't1' }]);
    resolveOwningAdvisorId.mockResolvedValue(null);

    const res = await reassignAdvisorWorkload(DEPARTING);

    expect(offerUpdate).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { assigned_advisor_id: null },
    });
    expect(res.data).toMatchObject({ offersReassigned: 0, offersOrphaned: 1 });
  });

  it('never hands a case back to the departing advisor', async () => {
    leadFindMany.mockResolvedValue([
      { id: 'lead-1', listing_id: 'l1', authenticated_prospect_id: 't1' },
    ]);
    // The resolver only returns `active` profiles so this shouldn't happen — but
    // if it ever did, re-pointing the case at the departing advisor would silently
    // undo the whole hand-over.
    resolveOwningAdvisorId.mockResolvedValue(DEPARTING);

    const res = await reassignAdvisorWorkload(DEPARTING);

    expect(leadUpdate).toHaveBeenCalledWith({
      where: { id: 'lead-1' },
      data: { owning_advisor_id: null },
    });
    expect(res.data).toMatchObject({ leadsReassigned: 0, leadsOrphaned: 1 });
  });

  it('excludes terminal leads and closed offers from the hand-over', async () => {
    await reassignAdvisorWorkload(DEPARTING);

    expect(leadFindMany).toHaveBeenCalledWith({
      where: { owning_advisor_id: DEPARTING, status: { notIn: ['converted', 'archived'] } },
      select: { id: true, listing_id: true, authenticated_prospect_id: true },
    });
    expect(offerFindMany).toHaveBeenCalledWith({
      where: {
        assigned_advisor_id: DEPARTING,
        status: { in: ['awaiting_owner', 'awaiting_tenant', 'ghost'] },
      },
      select: { id: true, listing_id: true, tenant_id: true },
    });
  });

  it('writes no audit row when there was nothing to move', async () => {
    const res = await reassignAdvisorWorkload(DEPARTING);
    expect(auditCreate).not.toHaveBeenCalled();
    expect(res.data).toEqual({
      offersReassigned: 0,
      offersOrphaned: 0,
      leadsReassigned: 0,
      leadsOrphaned: 0,
    });
  });

  it('refuses a role that cannot hold advisor workload', async () => {
    profileFindUnique.mockResolvedValue({ id: 'u1', role: 'local_broker' });
    const res = await reassignAdvisorWorkload('u1');
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(offerFindMany).not.toHaveBeenCalled();
  });

  it('refuses an actor who may not manage the target', async () => {
    // A SubCity Admin may only discipline advisors in their OWN sub-city.
    getMyProfile.mockResolvedValue({ data: { id: 'sca-1', role: 'subcity_admin' } });
    subCityAdminFindUnique.mockResolvedValue({ assigned_sub_city_id: 'sub-1' });
    profileFindUnique.mockResolvedValue({ id: DEPARTING, role: 'call_center_agent' });

    const res = await reassignAdvisorWorkload(DEPARTING);
    expect(res.error?.code).toBe('FORBIDDEN');
    expect(offerFindMany).not.toHaveBeenCalled();
  });
});
