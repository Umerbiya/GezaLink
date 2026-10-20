import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  confirmOfferDraft,
  fetchMyOffers,
  fetchOfferThread,
  fetchOwnerOffers,
  friendlyOfferError,
  OFFER_ERROR_MESSAGES,
  respondToOffer,
  withdrawOffer,
} from '@/services/api/offers-repo';

type Reply = { data: unknown; error: { message: string } | null };
const mockCall = jest.fn<(name: string, args?: unknown) => Promise<Reply>>();
const mockRequest = jest.fn<(method: string, path: string) => Promise<Reply>>();
jest.mock('@/lib/api', () => ({
  apiClient: {
    call: (name: string, args?: unknown) => mockCall(name, args),
    request: (method: string, path: string) => mockRequest(method, path),
  },
}));


beforeEach(() => {
  mockCall.mockReset();
  mockRequest.mockReset();
  mockRequest.mockResolvedValue({ data: null, error: null });
});

describe('friendlyOfferError', () => {
  it('has copy for every code the workflow rewrite added to the customer-side calls', () => {
    for (const code of [
      'offer_draft_not_found',
      'listing_not_available',
      'customer_not_registered',
      'not_a_customer',
      'requirement_not_active',
      'requirement_not_found',
      'contact_required',
      'customer_name_required',
      'showing_not_cancellable',
    ]) {
      expect(OFFER_ERROR_MESSAGES[code]).toBeTruthy();
      expect(friendlyOfferError({ message: code })).toBe(OFFER_ERROR_MESSAGES[code]);
    }
  });

  it('still maps the codes the old builds knew', () => {
    expect(friendlyOfferError({ message: 'not_your_turn' })).toMatch(/other party/i);
    expect(friendlyOfferError({ message: 'offer_exists' })).toMatch(/already have an active offer/i);
  });

  it('falls back to generic copy for an unknown or malformed error', () => {
    expect(friendlyOfferError({ message: 'something_new' })).toMatch(/something went wrong/i);
    expect(friendlyOfferError(null)).toMatch(/something went wrong/i);
    expect(friendlyOfferError('boom')).toMatch(/something went wrong/i);
  });
});

describe('confirmOfferDraft', () => {
  it('confirms by id; the push is sent server-side, so no follow-up request', async () => {
    mockCall.mockResolvedValue({ data: { offer_id: 'o1', state: 'submitted' }, error: null });
    await confirmOfferDraft('o1');
    expect(mockCall).toHaveBeenCalledWith('confirm_offer_draft', { p_offer_id: 'o1' });
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('throws the server code, and does not notify, when the draft is gone', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'offer_draft_not_found' } });
    await expect(confirmOfferDraft('o1')).rejects.toEqual({ message: 'offer_draft_not_found' });
    expect(mockRequest).not.toHaveBeenCalled();
  });
});

describe('respondToOffer / withdrawOffer', () => {
  it('returns the v2 state, not the legacy status', async () => {
    mockCall.mockResolvedValue({ data: { status: 'awaiting_tenant', state: 'countered' }, error: null });
    expect(await respondToOffer('o1', 'counter', '45000')).toBe('countered');
    expect(mockCall).toHaveBeenCalledWith('respond_offer', {
      p_offer_id: 'o1',
      p_action: 'counter',
      p_counter_amount: '45000',
    });
  });

  it('declining a draft is a withdrawal', async () => {
    mockCall.mockResolvedValue({ data: null, error: null });
    await withdrawOffer('o1');
    expect(mockCall).toHaveBeenCalledWith('withdraw_offer', { p_offer_id: 'o1' });
  });
});

describe('fetchMyOffers', () => {
  const row = {
    id: 'o1',
    listing_id: 'l1',
    current_amount: '45000.00',
    status: 'awaiting_owner', // legacy, deliberately ignored
    state: 'submitted',
    close_reason: null,
    ghost: true,
    last_actor_role: 'customer',
    occupant_count: 2,
    move_in_date: '2026-11-01',
    move_in_end_date: null,
    updated_at: '2026-10-03T10:00:00Z',
    listing_title: 'Bole 2BR',
    listing_price: '50000.00',
    advisor_name: 'Selam T.',
    advisor_phone: '+251911000000',
    requirement_id: 'req-1',
    cover_url: null,
  };

  it('reads state, close_reason, ghost and the requirement’s advisor', async () => {
    mockCall.mockResolvedValue({ data: [row], error: null });
    const { items } = await fetchMyOffers();
    expect(items[0]).toMatchObject({
      id: 'o1',
      state: 'submitted',
      closeReason: null,
      ghost: true,
      advisorName: 'Selam T.',
      advisorPhone: '+251911000000',
      requirementId: 'req-1',
      currentAmount: '45000.00',
    });
    expect(items[0]).not.toHaveProperty('status');
  });

  it('shows an advisor-drafted offer and a closed one with its reason', async () => {
    mockCall.mockResolvedValue({
      data: [
        { ...row, id: 'd', state: 'draft', ghost: false },
        { ...row, id: 'r', state: 'rejected', close_reason: 'competing_offer_won', ghost: false },
      ],
      error: null,
    });
    const { items } = await fetchMyOffers();
    expect(items.map((o) => [o.state, o.closeReason])).toEqual([
      ['draft', null],
      ['rejected', 'competing_offer_won'],
    ]);
  });

  it('keyset-paginates: a full page yields a cursor from its last row', async () => {
    const page = Array.from({ length: 20 }, (_, i) => ({ ...row, id: `o${i}`, updated_at: `2026-10-0${(i % 9) + 1}T00:00:00Z` }));
    mockCall.mockResolvedValue({ data: page, error: null });
    const { nextCursor } = await fetchMyOffers();
    expect(nextCursor).toEqual({ updatedAt: page[19].updated_at, id: 'o19' });
  });

  it('throws on a server error rather than rendering an empty list', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'internal_error' } });
    await expect(fetchMyOffers()).rejects.toEqual({ message: 'internal_error' });
  });
});

describe('fetchOwnerOffers', () => {
  it('reads the v2 fields the property side needs', async () => {
    mockCall.mockResolvedValue({
      data: [
        {
          id: 'o1',
          listing_id: 'l1',
          current_amount: '45000.00',
          state: 'countered',
          close_reason: null,
          ghost: false,
          last_actor_role: 'property',
          occupant_count: 1,
          move_in_date: '2026-11-01',
          move_in_end_date: null,
          updated_at: '2026-10-03T10:00:00Z',
          tenant_name: 'Abebe',
          listing_title: 'Bole 2BR',
          listing_price: '50000.00',
        },
      ],
      error: null,
    });
    const { items } = await fetchOwnerOffers();
    expect(items[0]).toMatchObject({ state: 'countered', closeReason: null, ghost: false, tenantName: 'Abebe' });
  });
});

describe('fetchOfferThread', () => {
  it('maps state, ghost, advisor card and requirement', async () => {
    mockCall.mockResolvedValue({
      data: {
        id: 'o1',
        listing_id: 'l1',
        listing_title: 'Bole 2BR',
        listing_price: '50000.00',
        is_high_value: true,
        tenant_id: 'u1',
        tenant_name: 'Abebe',
        owner_id: 'u2',
        advisor_name: 'Selam T.',
        advisor_phone: '+251911000000',
        requirement_id: 'req-1',
        occupant_count: 2,
        move_in_date: '2026-11-01',
        move_in_end_date: null,
        lease_duration_months: 12,
        occupant_type: 'family',
        has_pets: false,
        initial_amount: '45000.00',
        current_amount: '47000.00',
        status: 'awaiting_tenant',
        state: 'countered',
        close_reason: null,
        ghost: false,
        last_actor_role: 'property',
        viewer_role: 'customer',
        events: [{ id: 'e1', actor_role: 'customer', type: 'offer', amount: '45000.00', created_at: '2026-10-02T00:00:00Z' }],
      },
      error: null,
    });
    const t = await fetchOfferThread('o1');
    expect(t).toMatchObject({
      state: 'countered',
      ghost: false,
      closeReason: null,
      advisorName: 'Selam T.',
      advisorPhone: '+251911000000',
      requirementId: 'req-1',
      viewerRole: 'customer',
    });
    expect(t.events).toHaveLength(1);
  });
});
