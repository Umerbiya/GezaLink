import { describe, it, expect, beforeEach, vi } from 'vitest';

// Find-Me-Property match-to-lead (Phase 4 of
// doc/crm_domain_architecture_third_order_review_sep23.md §10, §17 Phase 4).
//
// These pin the decisions that are easy to get subtly wrong and impossible to
// notice afterwards: the brief's own answers beat carried-over ones, a budget BAND
// never becomes budget_confirmed, carry-forward provenance is stamped only when it
// really contributed, and a customer who already has a live lead on the listing the
// agent picked is merged onto it rather than forked into a second case.

const requestFindUnique = vi.fn();
const listingFindFirst = vi.fn();
const profileFindUnique = vi.fn();
const leadFindFirst = vi.fn();
const leadCreate = vi.fn();
const leadUpdateMany = vi.fn();
const leadCount = vi.fn();
const requestUpdateMany = vi.fn();
const auditCreate = vi.fn();
const assignmentFindMany = vi.fn();
const queryRaw = vi.fn();
const getMyProfileMock = vi.fn();
const assertActiveAssignmentMock = vi.fn();
const resolveCarriedQualificationMock = vi.fn();
const resolveCustomerIdentityMock = vi.fn();
const closeLeadMock = vi.fn();

const tx = {
  lead: {
    findFirst: (...a: unknown[]) => leadFindFirst(...a),
    create: (...a: unknown[]) => leadCreate(...a),
    updateMany: (...a: unknown[]) => leadUpdateMany(...a),
  },
  propertyRequest: { updateMany: (...a: unknown[]) => requestUpdateMany(...a) },
  auditLog: { create: (...a: unknown[]) => auditCreate(...a) },
};

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    propertyRequest: { findUnique: (...a: unknown[]) => requestFindUnique(...a) },
    listing: { findFirst: (...a: unknown[]) => listingFindFirst(...a) },
    profile: { findUnique: (...a: unknown[]) => profileFindUnique(...a) },
    lead: { count: (...a: unknown[]) => leadCount(...a) },
    callCenterAssignment: { findMany: (...a: unknown[]) => assignmentFindMany(...a) },
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}));
vi.mock('../profile', () => ({ getMyProfile: (...a: unknown[]) => getMyProfileMock(...a) }));
vi.mock('../session-security', () => ({
  assertActiveAssignment: (...a: unknown[]) => assertActiveAssignmentMock(...a),
}));
vi.mock('../customer-identity', () => ({
  resolveCarriedQualification: (...a: unknown[]) => resolveCarriedQualificationMock(...a),
  resolveCustomerIdentity: (...a: unknown[]) => resolveCustomerIdentityMock(...a),
}));
vi.mock('../public/search', () => ({ buildWhere: () => ({}) }));
// property-requests.ts imports closeLead from here (Phase 3's Lead ⇄ find-me
// bridge). Mocked, not left to resolve for real, so this suite never pulls in
// availability.ts's own dependency chain (notifications.ts -> observability.ts
// -> 'server-only', unavailable under vitest — see lead-close-paths.test.ts
// for the same reasoning against the same transitive import).
vi.mock('../availability', () => ({ closeLead: (...a: unknown[]) => closeLeadMock(...a) }));

const { matchPropertyRequestToLead, closePropertyRequest } = await import('../property-requests');

const REQUEST_ID = '00000000-0000-0000-0000-0000000000r1';
const LISTING_ID = '00000000-0000-0000-0000-0000000000l1';

function aRequest(over: Record<string, unknown> = {}) {
  return {
    id: REQUEST_ID,
    status: 'pending',
    city_id: 'city-1',
    prospect_name: 'Sara',
    prospect_contact: '+251911234567',
    authenticated_prospect_id: null,
    customer_identity_id: 'identity-1',
    purpose: 'rent',
    property_types: ['apartment'],
    sub_city_id: 'sub-1',
    budget_min: null,
    budget_max: null,
    bedrooms_min: 2,
    bathrooms_min: null,
    area_min: null,
    area_max: null,
    move_in_from: new Date('2026-11-01'),
    move_in_to: null,
    occupant_count: 3,
    notes: null,
    sub_city: { name: 'Bole' },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  getMyProfileMock.mockResolvedValue({ data: { id: 'agent-1', role: 'super_admin' } });
  assertActiveAssignmentMock.mockResolvedValue({ error: null });
  requestFindUnique.mockResolvedValue(aRequest());
  listingFindFirst.mockResolvedValue({ id: LISTING_ID, sub_city: { city_id: 'city-1' } });
  profileFindUnique.mockResolvedValue(null);
  leadFindFirst.mockResolvedValue(null);
  leadCreate.mockResolvedValue({ id: 'lead-new' });
  leadUpdateMany.mockResolvedValue({ count: 1 });
  requestUpdateMany.mockResolvedValue({ count: 1 });
  auditCreate.mockResolvedValue({});
  assignmentFindMany.mockResolvedValue([]);
  queryRaw.mockResolvedValue([{ advisor_id: 'advisor-1' }]);
  resolveCarriedQualificationMock.mockResolvedValue(null);
});

describe('matchPropertyRequestToLead', () => {
  it('creates a find_me lead seeded from the brief, never budget_confirmed', async () => {
    const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
    expect(res.error).toBeNull();
    expect(res.data).toEqual({ leadId: 'lead-new', merged: false });

    const data = leadCreate.mock.calls[0][0].data;
    expect(data.source).toBe('find_me');
    expect(data.listing_id).toBe(LISTING_ID);
    expect(data.status).toBe('new');
    expect(data.desired_move_in_date).toEqual(new Date('2026-11-01'));
    expect(data.occupant_count).toBe(3);
    // A brief carries a budget BAND, not an assertion against THIS listing's price.
    expect(data.budget_confirmed).toBeUndefined();
    // Seeded, not qualified — the agent still confirms.
    expect(data.qualified_at).toBeUndefined();
    expect(data.qualification_source_lead_id).toBeUndefined();
  });

  it("puts the customer's own words into the lead message, not a generic string", async () => {
    requestFindUnique.mockResolvedValue(aRequest({ notes: 'Must have parking' }));
    await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
    const msg = leadCreate.mock.calls[0][0].data.message as string;
    expect(msg).toContain('Must have parking');
    expect(msg).toContain('For rent');
    expect(msg).toContain('2+ bed');
  });

  it('stamps an owning advisor at match time — a matched brief is already a real case', async () => {
    await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
    expect(leadCreate.mock.calls[0][0].data.owning_advisor_id).toBe('advisor-1');
  });

  it('leaves the lead unowned when the resolver returns nothing', async () => {
    queryRaw.mockResolvedValue([{ advisor_id: null }]);
    await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
    expect(leadCreate.mock.calls[0][0].data.owning_advisor_id).toBeUndefined();
  });

  describe('qualification carry-forward precedence', () => {
    it("does not overwrite the brief's own answers with older carried ones", async () => {
      resolveCarriedQualificationMock.mockResolvedValue({
        source_lead_id: 'older-lead',
        desired_move_in_date: new Date('2026-01-01'),
        occupant_count: 9,
        qualification_notes: 'from an older case',
      });
      await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      const data = leadCreate.mock.calls[0][0].data;
      // The brief stated both, this week, for this search — it wins outright.
      expect(data.desired_move_in_date).toEqual(new Date('2026-11-01'));
      expect(data.occupant_count).toBe(3);
      // And since nothing was actually carried, claiming provenance would be a lie:
      // `source != null && qualified_at == null` is what the UI renders as
      // "carried over, unconfirmed".
      expect(data.qualification_source_lead_id).toBeUndefined();
    });

    it('fills only the gaps the brief left, and stamps provenance when it does', async () => {
      requestFindUnique.mockResolvedValue(aRequest({ move_in_from: null, occupant_count: null }));
      resolveCarriedQualificationMock.mockResolvedValue({
        source_lead_id: 'older-lead',
        desired_move_in_date: new Date('2026-01-01'),
        occupant_count: 9,
        qualification_notes: 'from an older case',
      });
      await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      const data = leadCreate.mock.calls[0][0].data;
      expect(data.desired_move_in_date).toEqual(new Date('2026-01-01'));
      expect(data.occupant_count).toBe(9);
      expect(data.qualification_source_lead_id).toBe('older-lead');
    });

    it('looks for a source on a DIFFERENT listing than the one being matched', async () => {
      await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(resolveCarriedQualificationMock).toHaveBeenCalledWith({
        customerIdentityId: 'identity-1',
        excludeListingId: LISTING_ID,
      });
    });
  });

  describe('same-listing dedup', () => {
    it('merges onto an existing live lead instead of forking a second case', async () => {
      leadFindFirst.mockResolvedValue({ id: 'lead-existing' });
      const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(res.data).toEqual({ leadId: 'lead-existing', merged: true });
      expect(leadCreate).not.toHaveBeenCalled();
      expect(requestUpdateMany.mock.calls[0][0].data.matched_lead_id).toBe('lead-existing');
    });

    it('never displaces an identity already on the merged-onto lead', async () => {
      leadFindFirst.mockResolvedValue({ id: 'lead-existing' });
      await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      // The guard is in the WHERE, so an already-linked lead matches zero rows.
      expect(leadUpdateMany.mock.calls[0][0].where).toEqual({
        id: 'lead-existing',
        customer_identity_id: null,
      });
    });

    it('excludes terminal leads from the dedup, so a closed case is not reopened', async () => {
      await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(leadFindFirst.mock.calls[0][0].where.status).toEqual({
        notIn: ['converted', 'archived'],
      });
    });
  });

  describe('guards', () => {
    it('refuses a request that is no longer pending', async () => {
      requestFindUnique.mockResolvedValue(aRequest({ status: 'matched' }));
      const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(res.error?.code).toBe('CONFLICT');
      expect(leadCreate).not.toHaveBeenCalled();
    });

    it('rolls back to a CONFLICT when a concurrent match wins the flip', async () => {
      requestUpdateMany.mockResolvedValue({ count: 0 });
      const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(res.error?.code).toBe('CONFLICT');
    });

    it('only flips a still-pending row, so the guard is in the database', async () => {
      await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(requestUpdateMany.mock.calls[0][0].where).toEqual({ id: REQUEST_ID, status: 'pending' });
    });

    it('refuses a listing that is not publicly available', async () => {
      listingFindFirst.mockResolvedValue(null);
      const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(res.error?.code).toBe('NOT_FOUND');
    });

    it('hides a request outside a city-scoped agent’s cities', async () => {
      getMyProfileMock.mockResolvedValue({ data: { id: 'agent-1', role: 'call_center_agent' } });
      assignmentFindMany.mockResolvedValue([{ city_id: 'other-city' }]);
      const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(res.error?.code).toBe('NOT_FOUND');
    });

    it('stops a city-scoped agent putting a case into a city they do not serve', async () => {
      getMyProfileMock.mockResolvedValue({ data: { id: 'agent-1', role: 'call_center_agent' } });
      assignmentFindMany.mockResolvedValue([{ city_id: 'city-1' }]);
      listingFindFirst.mockResolvedValue({ id: LISTING_ID, sub_city: { city_id: 'other-city' } });
      const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(res.error?.code).toBe('NOT_FOUND');
    });

    it('rejects a blocked agent, who stays read-only', async () => {
      assertActiveAssignmentMock.mockResolvedValue({
        error: { code: 'ASSIGNMENT_BLOCKED', message: 'blocked', status: 403 },
      });
      const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
      expect(leadCreate).not.toHaveBeenCalled();
    });

    it('rejects a role outside the call center', async () => {
      getMyProfileMock.mockResolvedValue({ data: { id: 'x', role: 'city_finance' } });
      const res = await matchPropertyRequestToLead(REQUEST_ID, LISTING_ID);
      expect(res.error?.code).toBe('UNAUTHORIZED');
    });
  });
});

describe('closePropertyRequest', () => {
  beforeEach(() => {
    requestFindUnique.mockResolvedValue({ id: REQUEST_ID, status: 'pending', city_id: 'city-1' });
  });

  it('requires a reason — these rows never expire, so a silent close hides why', async () => {
    const res = await closePropertyRequest(REQUEST_ID, '   ');
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(requestUpdateMany).not.toHaveBeenCalled();
  });

  it('records the reason and the actor', async () => {
    const res = await closePropertyRequest(REQUEST_ID, '  nothing in that budget  ');
    expect(res.error).toBeNull();
    expect(requestUpdateMany.mock.calls[0][0].data).toMatchObject({
      status: 'closed',
      closed_reason: 'nothing in that budget',
      closed_by_id: 'agent-1',
    });
    expect(auditCreate.mock.calls[0][0].data.action).toBe('property_request_closed');
  });

  it('refuses to close an already-handled request', async () => {
    requestFindUnique.mockResolvedValue({ id: REQUEST_ID, status: 'closed', city_id: 'city-1' });
    const res = await closePropertyRequest(REQUEST_ID, 'reason');
    expect(res.error?.code).toBe('CONFLICT');
  });
});
