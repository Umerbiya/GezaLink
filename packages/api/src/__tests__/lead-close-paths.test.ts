import { describe, it, expect, beforeEach, vi } from 'vitest';

// The write paths that archive a Lead (Phase 5 of
// doc/crm_domain_architecture_third_order_review_sep23.md §17 Phase 5).
//
// The phase is only worth anything if EVERY path into `archived` records why, and
// no path out of it leaves a stale reason behind. These pin exactly that:
//   • closeLead refuses an unexplained close, stamps reason + note + who + when,
//     cancels an unvisited showing, and refuses once the tenant is verified
//     on-site (that visit is a fact — record its outcome instead);
//   • markAvailabilityUnavailable stamps the system reason with the specific
//     UnavailableReason kept in the note;
//   • swapLeadProperty CLEARS the closure, because a swapped lead is alive again.

const getMyProfile = vi.fn();
const assertActiveAssignmentMock = vi.fn();
const leadFindUnique = vi.fn();
const leadUpdate = vi.fn();
const leadUpdateMany = vi.fn();
const listingFindUnique = vi.fn();
const listingUpdate = vi.fn();
const showingFindMany = vi.fn();
const showingUpdate = vi.fn();
const slotDeleteMany = vi.fn();
const auditCreate = vi.fn();

const tx = {
  lead: {
    update: (...a: unknown[]) => leadUpdate(...a),
    updateMany: (...a: unknown[]) => leadUpdateMany(...a),
  },
  listing: { update: (...a: unknown[]) => listingUpdate(...a) },
  showingRequest: { update: (...a: unknown[]) => showingUpdate(...a) },
  calendarSlot: { deleteMany: (...a: unknown[]) => slotDeleteMany(...a) },
  auditLog: { create: (...a: unknown[]) => auditCreate(...a) },
};

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: vi.fn() }));
vi.mock('../profile', () => ({ getMyProfile: (...a: unknown[]) => getMyProfile(...a) }));
vi.mock('../session-security', () => ({
  assertActiveAssignment: (...a: unknown[]) => assertActiveAssignmentMock(...a),
}));
vi.mock('../notifications', () => ({ notifyInApp: vi.fn(), dispatchNotification: vi.fn() }));
vi.mock('../lister-verification-core', () => ({ createListerVerificationTask: vi.fn() }));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    lead: { findUnique: (...a: unknown[]) => leadFindUnique(...a) },
    listing: { findUnique: (...a: unknown[]) => listingFindUnique(...a) },
    showingRequest: { findMany: (...a: unknown[]) => showingFindMany(...a) },
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}));

const { closeLead, markAvailabilityUnavailable, swapLeadProperty } = await import('../availability');

const LEAD_ID = '00000000-0000-0000-0000-0000000000a1';
const LISTING_ID = '00000000-0000-0000-0000-0000000000b1';
const OTHER_LISTING_ID = '00000000-0000-0000-0000-0000000000b2';

beforeEach(() => {
  vi.clearAllMocks();
  getMyProfile.mockResolvedValue({ data: { id: 'agent-1', role: 'call_center_agent' } });
  assertActiveAssignmentMock.mockResolvedValue({ data: true, error: null });
  leadFindUnique.mockResolvedValue({
    id: LEAD_ID, status: 'showing_scheduled', listing_id: LISTING_ID,
    prospect_name: 'Sara', prospect_contact: '+251911234567', listing: { title: 'Bole 2BR' },
  });
  leadUpdate.mockResolvedValue({});
  leadUpdateMany.mockResolvedValue({ count: 1 });
  listingFindUnique.mockResolvedValue({ id: OTHER_LISTING_ID, status: 'active', is_high_value: true });
  listingUpdate.mockResolvedValue({});
  showingFindMany.mockResolvedValue([]);
  showingUpdate.mockResolvedValue({});
  slotDeleteMany.mockResolvedValue({ count: 0 });
  auditCreate.mockResolvedValue({});
});

const closureOf = (call: any) => call[0].data;

describe('closeLead', () => {
  it('refuses a close with no reason', async () => {
    const res = await closeLead(LEAD_ID, {} as never);
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(leadUpdateMany).not.toHaveBeenCalled();
  });

  it('refuses `other` with no note', async () => {
    const res = await closeLead(LEAD_ID, { reason: 'other' });
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(leadUpdateMany).not.toHaveBeenCalled();
  });

  it('refuses a system-stamped reason — that outcome belongs to its own step', async () => {
    const res = await closeLead(LEAD_ID, { reason: 'property_unavailable' });
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(leadUpdateMany).not.toHaveBeenCalled();
  });

  it('stamps reason, note, actor and time, and files a lead_closed audit row', async () => {
    const res = await closeLead(LEAD_ID, { reason: 'found_elsewhere', note: ' took a place in CMC ' });
    expect(res.error).toBeNull();

    const data = closureOf(leadUpdateMany.mock.calls[0]);
    expect(data.status).toBe('archived');
    expect(data.closure_reason).toBe('found_elsewhere');
    expect(data.closure_note).toBe('took a place in CMC');
    expect(data.closed_by_id).toBe('agent-1');
    expect(data.closed_at).toBeInstanceOf(Date);

    const actions = auditCreate.mock.calls.map((c) => c[0].data.action);
    expect(actions).toContain('lead_closed');
    expect(actions).toContain('status_change');
  });

  it('guards the flip on the status it read, so two operators cannot both close it', async () => {
    leadUpdateMany.mockResolvedValue({ count: 0 });
    const res = await closeLead(LEAD_ID, { reason: 'customer_cancelled' });
    expect(res.error?.code).toBe('CONFLICT');
  });

  it('cancels an unvisited showing and frees its slot', async () => {
    showingFindMany.mockResolvedValue([{ id: 'sh-1', status: 'scheduled', code_verified_at: null }]);
    const res = await closeLead(LEAD_ID, { reason: 'no_longer_looking' });
    expect(res.error).toBeNull();
    expect(showingUpdate.mock.calls[0][0].data.status).toBe('cancelled');
    expect(slotDeleteMany).toHaveBeenCalledWith({ where: { showing_request_id: 'sh-1' } });
  });

  it('refuses once the tenant is verified at the property — finish that visit first', async () => {
    showingFindMany.mockResolvedValue([{ id: 'sh-1', status: 'in_progress', code_verified_at: new Date() }]);
    const res = await closeLead(LEAD_ID, { reason: 'no_longer_looking' });
    expect(res.error?.code).toBe('CONFLICT');
    expect(leadUpdateMany).not.toHaveBeenCalled();
  });

  it('never closes a converted case — that one ended in a deal', async () => {
    leadFindUnique.mockResolvedValue({ id: LEAD_ID, status: 'converted' });
    const res = await closeLead(LEAD_ID, { reason: 'customer_cancelled' });
    expect(res.error?.code).toBe('CONFLICT');
  });

  it('refuses to re-close an already closed case', async () => {
    leadFindUnique.mockResolvedValue({ id: LEAD_ID, status: 'archived' });
    const res = await closeLead(LEAD_ID, { reason: 'customer_cancelled' });
    expect(res.error?.code).toBe('CONFLICT');
  });

  it('is call-center only', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'b-1', role: 'local_broker' } });
    const res = await closeLead(LEAD_ID, { reason: 'customer_cancelled' });
    expect(res.error?.code).toBe('UNAUTHORIZED');
  });
});

describe('markAvailabilityUnavailable', () => {
  it('stamps the system reason and keeps the specific unavailable reason in the note', async () => {
    leadFindUnique.mockResolvedValue({ status: 'qualified', listing_id: LISTING_ID });
    const res = await markAvailabilityUnavailable(LEAD_ID, { reason: 'already_rented' });
    expect(res.error).toBeNull();

    const data = closureOf(leadUpdate.mock.calls[0]);
    expect(data.status).toBe('archived');
    expect(data.closure_reason).toBe('property_unavailable');
    expect(data.closure_note).toContain('already rented');
    expect(data.closed_by_id).toBe('agent-1');
    expect(auditCreate.mock.calls.map((c) => c[0].data.action)).toContain('lead_closed');
  });
});

describe('swapLeadProperty', () => {
  it('clears the closure — a swapped lead is alive again and must not carry a reason', async () => {
    leadFindUnique.mockResolvedValue({
      id: LEAD_ID, status: 'archived', listing_id: LISTING_ID,
      prospect_name: 'Sara', prospect_contact: '+251911234567', listing: { title: 'Bole 2BR' },
    });
    const res = await swapLeadProperty(LEAD_ID, OTHER_LISTING_ID);
    expect(res.error).toBeNull();

    const data = closureOf(leadUpdate.mock.calls[0]);
    expect(data.status).toBe('qualified');
    expect(data.listing_id).toBe(OTHER_LISTING_ID);
    expect(data.closure_reason).toBeNull();
    expect(data.closure_note).toBeNull();
    expect(data.closed_at).toBeNull();
    expect(data.closed_by_id).toBeNull();
  });
});
