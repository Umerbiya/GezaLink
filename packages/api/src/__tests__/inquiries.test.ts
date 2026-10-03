/**
 * Phase 2.3's no-database half: the two things that would break silently.
 *
 * 1. **The contact path's error contract.** `recordContactInquiry` replaces
 *    `createContactAttempt`, and the two UI callers
 *    (`listing-contact.tsx`, `offer-thread.tsx`) read `callCenterPhone` /
 *    `companyWhatsapp` / `companyTelegram` and nothing else — so the one
 *    guarantee they rest on is that the action **always resolves with the
 *    channels**, whatever the RPC did. A refactor that started returning
 *    `{ ok: false }`, or throwing, would leave a customer tapping Call with no
 *    number and no error anywhere.
 * 2. **An inquiry's scope is borrowed.** `can('inquiry.handle', { cityId: null })`
 *    is fail-closed, so a phone call with no listing has to reach the matrix
 *    through its CUSTOMER's places or an intake agent is denied the one action
 *    their role exists for. That delegation is the thing most likely to be
 *    "simplified" later by someone who has not read `canReachCustomer`.
 *
 * The SQL side of all of it — the velocity caps, D5's attach-or-create, the
 * compat payload keys — is in `inquiries.db.test.ts`, because those live in
 * Postgres and asserting them against a mock would only pin the mock.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

const callRpc = vi.fn();
const getCurrentSystemConfig = vi.fn();
const checkRateLimit = vi.fn();

vi.mock('../rpc', () => ({ callRpc: (...a: unknown[]) => callRpc(...a) }));
vi.mock('../system-config-core', () => ({
  getCurrentSystemConfig: (...a: unknown[]) => getCurrentSystemConfig(...a),
}));
vi.mock('../public/rate-limit', () => ({
  checkRateLimit: (...a: unknown[]) => checkRateLimit(...a),
  getLeadSubmitLimit: () => ({ key: 'lead-submit', limit: 5, windowMs: 3_600_000 }),
}));

import { getContactChannels, recordContactInquiry, submitFindMe } from '../public/inquiries';
import { INBOUND_CHANNELS, canReachInquiry, isInboundChannel, type InquiryFacts } from '../domain/inquiries';
import type { Actor } from '../domain/permissions';

const CHANNELS = {
  call_center_phone: '+251900000000',
  company_whatsapp: '+251900000001',
  company_telegram: 'gezalink',
};
const LISTING = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentSystemConfig.mockResolvedValue(CHANNELS);
  checkRateLimit.mockResolvedValue(undefined);
});

// ---------------------------------------------------------------------------
// getContactChannels
// ---------------------------------------------------------------------------

describe('getContactChannels', () => {
  it('maps the current config version to the camelCase shape', async () => {
    expect(await getContactChannels(LISTING)).toEqual({
      callCenterPhone: '+251900000000',
      companyWhatsapp: '+251900000001',
      companyTelegram: 'gezalink',
    });
  });

  it('reads the CURRENT config, never the GLOBAL_SETTINGS row', async () => {
    // system_configuration is append-only versioned. The SQL function this phase
    // replaced read `id = 'GLOBAL_SETTINGS'` — the FIRST version — so after any
    // settings edit it served stale channels while the portal served fresh ones.
    // Both paths now go through the newest row (migration 20261002230000,
    // deviation 9); this pins the TypeScript half of that.
    await getContactChannels(LISTING);
    expect(getCurrentSystemConfig).toHaveBeenCalledTimes(1);
  });

  it('degrades to all-nulls rather than throwing', async () => {
    getCurrentSystemConfig.mockRejectedValue(new Error('down'));
    expect(await getContactChannels()).toEqual({
      callCenterPhone: null,
      companyWhatsapp: null,
      companyTelegram: null,
    });
  });
});

// ---------------------------------------------------------------------------
// recordContactInquiry
// ---------------------------------------------------------------------------

describe('recordContactInquiry', () => {
  it('records the inquiry and returns the channels', async () => {
    callRpc.mockResolvedValue({ data: { inquiry_id: 'inq-1' }, error: null });
    const res = await recordContactInquiry(LISTING, 'dev-1');
    expect(res).toMatchObject({ ok: true, inquiryId: 'inq-1', callCenterPhone: '+251900000000' });
    expect(res.error).toBeUndefined();
  });

  it('calls create_inquiry anonymously, with the listing, device and IP', async () => {
    callRpc.mockResolvedValue({ data: { inquiry_id: 'inq-1' }, error: null });
    await recordContactInquiry(LISTING, 'dev-1');
    const [name, args, options] = callRpc.mock.calls[0];
    expect(name).toBe('create_inquiry');
    // allowAnonymous is what lets a GUEST dial tap be recorded at all; without
    // it callRpc short-circuits to `unauthenticated` and every guest tap is lost.
    expect(options).toEqual({ allowAnonymous: true });
    expect(args).toEqual([
      { value: LISTING, cast: 'uuid' },
      { value: 'dev-1', cast: 'text' },
      // No Next request in a unit test, so clientIp() degrades to null and the
      // RPC skips its IP cap rather than keying every caller on one bucket.
      { value: null, cast: 'text' },
    ]);
  });

  it.each([
    ['listing_not_found', 'LISTING_NOT_FOUND'],
    ['not_high_value', 'NOT_HIGH_VALUE'],
    ['rate_limited', 'RATE_LIMITED'],
  ])('maps the bare RPC code %s to %s, and still returns the channels', async (raw, code) => {
    callRpc.mockResolvedValue({ data: null, error: { message: raw } });
    const res = await recordContactInquiry(LISTING);
    expect(res).toMatchObject({ ok: true, error: code, callCenterPhone: '+251900000000' });
  });

  it('maps an unrecognised failure to INTERNAL rather than inventing a code', async () => {
    callRpc.mockResolvedValue({ data: null, error: { message: 'deadlock detected' } });
    expect((await recordContactInquiry(LISTING)).error).toBe('INTERNAL');
  });

  it('rejects a non-uuid listing before touching the database', async () => {
    const res = await recordContactInquiry('not-a-uuid');
    expect(res.error).toBe('LISTING_NOT_FOUND');
    expect(callRpc).not.toHaveBeenCalled();
  });

  it('reports the Upstash limit as RATE_LIMITED without calling the RPC', async () => {
    const e = new Error('Too many requests.');
    e.name = 'RateLimitError';
    checkRateLimit.mockRejectedValue(e);
    expect((await recordContactInquiry(LISTING)).error).toBe('RATE_LIMITED');
    expect(callRpc).not.toHaveBeenCalled();
  });

  it('never throws, and never withholds the channels, whatever the RPC does', async () => {
    // The whole contract: the customer is already tapping Call. This is why the
    // action returns `ok: true` with a machine code instead of a failed result.
    for (const outcome of [
      () => callRpc.mockRejectedValue(new Error('connection reset')),
      () => callRpc.mockResolvedValue({ data: null, error: { message: 'not_high_value' } }),
      () => callRpc.mockResolvedValue({ data: null, error: null }),
    ]) {
      vi.clearAllMocks();
      getCurrentSystemConfig.mockResolvedValue(CHANNELS);
      checkRateLimit.mockResolvedValue(undefined);
      outcome();
      const res = await recordContactInquiry(LISTING);
      expect(res.ok).toBe(true);
      expect(res.callCenterPhone).toBe('+251900000000');
      expect(res.companyWhatsapp).toBe('+251900000001');
    }
  });
});

// ---------------------------------------------------------------------------
// submitFindMe
// ---------------------------------------------------------------------------

const BRIEF = { phone: '0911223344', notes: 'two bedrooms near Bole' };

describe('submitFindMe', () => {
  it('submits and returns the requirement id under the kept key name', async () => {
    callRpc.mockResolvedValue({ data: { request_id: 'req-1', merged: false }, error: null });
    expect(await submitFindMe(BRIEF)).toEqual({ data: { requestId: 'req-1', merged: false }, error: null });
  });

  it('sends all 18 arguments, positionally, with the signature order and casts', async () => {
    callRpc.mockResolvedValue({ data: { request_id: 'req-1', merged: false }, error: null });
    await submitFindMe({
      ...BRIEF,
      filters: { purpose: 'rent', property_type: ['apartment'], min_price: 9000, max_price: 20000 },
      occupantCount: 3,
      moveInFrom: '2026-11-01',
      deviceId: 'dev-9',
    });
    const [name, args, options] = callRpc.mock.calls[0];
    expect(name).toBe('create_find_me_request');
    expect(options).toEqual({ allowAnonymous: true });
    // A positional call is only correct if the ORDER matches the Postgres
    // signature; a silent off-by-one would file briefs with the budget in the
    // bedroom column, which no constraint would catch.
    expect(args).toHaveLength(18);
    expect(args[0]).toEqual({ value: '0911223344', cast: 'text' });
    expect(args[2]).toEqual({ value: 'rent', cast: 'text' });
    expect(args[3]).toEqual({ value: ['apartment'], cast: 'text[]' });
    expect(args[5]).toEqual({ value: 9000, cast: 'numeric' });
    expect(args[6]).toEqual({ value: 20000, cast: 'numeric' });
    expect(args[11]).toEqual({ value: '2026-11-01', cast: 'date' });
    expect(args[13]).toEqual({ value: 3, cast: 'integer' });
    expect(args[16]).toEqual({ value: 'dev-9', cast: 'text' });
    // p_sub_city_name: the portal holds the sub-city as an id (arg 5), where
    // marketplace-app holds it as a name.
    expect(args[17]).toEqual({ value: null, cast: 'text' });
  });

  it('surfaces failures instead of degrading — there is no fallback channel', async () => {
    callRpc.mockResolvedValue({ data: null, error: { message: 'rate_limited' } });
    const res = await submitFindMe(BRIEF);
    expect(res.data).toBeNull();
    expect(res.error?.code).toBe('VALIDATION_ERROR');
  });

  it.each(['contact_required', 'sub_city_required', 'invalid_phone', 'invalid_telegram'])(
    'turns %s into a field error the form can render',
    async (raw) => {
      callRpc.mockResolvedValue({ data: null, error: { message: raw } });
      const res = await submitFindMe(BRIEF);
      expect(res.error?.code).toBe('VALIDATION_ERROR');
      expect(res.error?.message).not.toBe(raw);
    },
  );

  it('reports an unmapped RPC failure as INTERNAL', async () => {
    callRpc.mockResolvedValue({ data: null, error: { message: 'deadlock detected' } });
    expect((await submitFindMe(BRIEF)).error?.code).toBe('INTERNAL');
  });

  it('refuses a brief with no contact, before the RPC', async () => {
    const res = await submitFindMe({ notes: 'anything' });
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(callRpc).not.toHaveBeenCalled();
  });

  it('refuses a brief with a contact and nothing to act on', async () => {
    const res = await submitFindMe({ phone: '0911223344' });
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(callRpc).not.toHaveBeenCalled();
  });

  it('accepts a brief whose only content is a move-in date or an occupant count', async () => {
    // Neither is a search filter and neither appears in any filter shape — they
    // come from the form, which is the substantive reason find-me is a form.
    callRpc.mockResolvedValue({ data: { request_id: 'req-1', merged: false }, error: null });
    expect((await submitFindMe({ phone: '0911223344', moveInFrom: '2026-12-01' })).error).toBeNull();
    expect((await submitFindMe({ phone: '0911223344', occupantCount: 2 })).error).toBeNull();
  });

  it('drops an unparseable move-in date rather than failing the brief', async () => {
    callRpc.mockResolvedValue({ data: { request_id: 'req-1', merged: false }, error: null });
    const res = await submitFindMe({ phone: '0911223344', notes: 'x', moveInFrom: 'next Tuesday' });
    expect(res.error).toBeNull();
    expect(callRpc.mock.calls[0][1][11]).toEqual({ value: null, cast: 'date' });
  });

  it('treats a missing request_id as a failure, not a success with no id', async () => {
    callRpc.mockResolvedValue({ data: {}, error: null });
    expect((await submitFindMe(BRIEF)).error?.code).toBe('INTERNAL');
  });
});

// ---------------------------------------------------------------------------
// Channels an agent may log by hand
// ---------------------------------------------------------------------------

describe('INBOUND_CHANNELS', () => {
  it('is the four channels a human takes', () => {
    expect([...INBOUND_CHANNELS]).toEqual(['phone_call', 'whatsapp', 'telegram', 'walk_in']);
  });

  it('excludes the channels the entry-point RPCs own', () => {
    // contact_property and send_offer require a listing (ck_inquiry_listing_channels),
    // so letting an agent assert one would be a way to file an inquiry nobody made.
    for (const channel of ['contact_property', 'send_offer', 'find_me']) {
      expect(isInboundChannel(channel)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// canReachInquiry
// ---------------------------------------------------------------------------

const CITY = 'city-1';
const SUB_CITY = 'sub-1';

function intake(cityIds: string[] = [CITY]): Actor {
  return { id: 'agent-1', role: 'intake_agent', assignmentStatus: 'active', cityIds };
}

function facts(over: Partial<InquiryFacts> = {}): InquiryFacts {
  return {
    id: 'inq-1',
    channel: 'contact_property',
    listingId: 'listing-1',
    customerId: null,
    requirementId: null,
    handledAt: null,
    outcome: null,
    expiresAt: null,
    cityId: CITY,
    subCityId: SUB_CITY,
    ...over,
  };
}

/** Just enough `Db` for the customer branch: one `customer.findUnique`. */
function dbWithCustomer(row: unknown) {
  return { customer: { findUnique: async () => row } } as never;
}

describe('canReachInquiry', () => {
  it('grants an in-scope intake agent through the listing', async () => {
    expect(await canReachInquiry(dbWithCustomer(null), intake(), 'inquiry.handle', facts())).toBe(true);
  });

  it('denies an out-of-scope intake agent', async () => {
    expect(await canReachInquiry(dbWithCustomer(null), intake(['other-city']), 'inquiry.handle', facts())).toBe(false);
  });

  it('falls back to the customer when the inquiry has no listing', async () => {
    // A phone call has no listing, so cityId is null and `can()` is fail-closed.
    // The customer's own requirement is what puts them in a city.
    const db = dbWithCustomer({
      id: 'cust-1',
      profile_id: null,
      status: 'active',
      merged_into_id: null,
      created_by_id: 'someone-else',
      requirements: [{ city_id: CITY, primary_sub_city_id: SUB_CITY, current_advisor_id: null }],
      inquiries: [],
    });
    const f = facts({ channel: 'phone_call', listingId: null, cityId: null, subCityId: null, customerId: 'cust-1' });
    expect(await canReachInquiry(db, intake(), 'inquiry.handle', f)).toBe(true);
    expect(await canReachInquiry(db, intake(['other-city']), 'inquiry.handle', f)).toBe(false);
  });

  it('reaches a placeless customer only through whoever captured them', async () => {
    const placeless = (createdById: string | null) =>
      dbWithCustomer({
        id: 'cust-1',
        profile_id: null,
        status: 'active',
        merged_into_id: null,
        created_by_id: createdById,
        requirements: [],
        inquiries: [],
      });
    const f = facts({ channel: 'walk_in', listingId: null, cityId: null, subCityId: null, customerId: 'cust-1' });
    expect(await canReachInquiry(placeless('agent-1'), intake(), 'inquiry.handle', f)).toBe(true);
    expect(await canReachInquiry(placeless('agent-2'), intake(), 'inquiry.handle', f)).toBe(false);
    expect(await canReachInquiry(placeless(null), intake(), 'inquiry.handle', f)).toBe(false);
  });

  it('denies an inquiry with neither a listing nor a customer', async () => {
    const f = facts({ channel: 'walk_in', listingId: null, cityId: null, subCityId: null, customerId: null });
    expect(await canReachInquiry(dbWithCustomer(null), intake(), 'inquiry.handle', f)).toBe(false);
  });

  it('denies a revoked agent, and a blocked agent any write', async () => {
    const revoked: Actor = { ...intake(), assignmentStatus: 'revoked' };
    const blocked: Actor = { ...intake(), assignmentStatus: 'blocked' };
    expect(await canReachInquiry(dbWithCustomer(null), revoked, 'inquiry.handle', facts())).toBe(false);
    expect(await canReachInquiry(dbWithCustomer(null), blocked, 'inquiry.handle', facts())).toBe(false);
  });

  it('denies an advisor: inquiry.handle is intake-only in the matrix', async () => {
    const advisor: Actor = {
      id: 'adv-1', role: 'advisor', assignmentStatus: 'active', cityIds: [CITY], subCityIds: [SUB_CITY],
    };
    expect(await canReachInquiry(dbWithCustomer(null), advisor, 'inquiry.handle', facts())).toBe(false);
  });
});
