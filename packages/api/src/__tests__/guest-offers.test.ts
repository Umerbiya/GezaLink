/**
 * P3.3 — the TypeScript half of the phone-only customer flow (SQL is covered by
 * guest-offers.db.test.ts). What matters here:
 *   - the OTP / link token is texted to the customer and never returned to the staff member;
 *   - the SMS goes through `sendAuthOtpSms` (no body in the delivery log), not the notification log;
 *   - a role outside the matrix (broker, SubCity Admin, a foreign-city intake agent) is refused
 *     BEFORE any database write or SMS;
 *   - an OTP rate limit surfaces as `otp_rate_limited`; a draft whose link SMS fails still exists
 *     and reports `linkSent: false`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryRaw = vi.fn();
const findRequirement = vi.fn();
const findOffer = vi.fn();
const callRpcAs = vi.fn();
const sendAuthOtpSms = vi.fn(async () => ({ messageId: 'm1' }));
const checkRateLimit = vi.fn(async () => undefined);

vi.mock('@Gezalink/database', () => ({
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
  prisma: { $queryRaw: queryRaw, propertyRequirement: { findUnique: findRequirement }, offer: { findUnique: findOffer } },
}));
vi.mock('../rpc-core', () => ({ callRpcAs }));
vi.mock('../sms', () => ({ sendAuthOtpSms }));
vi.mock('../email', () => ({ portalOrigin: () => 'https://portal.test' }));
vi.mock('../public/rate-limit', () => ({ checkRateLimit, getOtpRequestLimit: () => ({ key: 'otp-request' }) }));

const guest = await import('../domain/guest-offers');
const { PermissionDeniedError } = await import('../domain/permissions');

const REQ = '00000000-0000-4000-8000-000000000001';
const advisor = { id: 'adv', role: 'advisor', assignmentStatus: 'active' } as never;
const broker = { id: 'brk', role: 'local_broker', assignmentStatus: 'active', isPremiumBroker: true } as never;
const intakeElsewhere = { id: 'int', role: 'intake_agent', assignmentStatus: 'active', cityIds: ['other'] } as never;

beforeEach(() => {
  vi.clearAllMocks();
  findRequirement.mockResolvedValue({
    status: 'active', current_advisor_id: 'adv', city_id: 'city-A', primary_sub_city_id: 'sub', customer: { profile_id: null },
  });
});

describe('sendGuestOfferOtp', () => {
  it('stores a 6-digit code, texts it to the customer, and returns only a masked number', async () => {
    queryRaw.mockResolvedValue([{ r: { phone: '+251911223344', expires_at: '2026-10-22T10:10:00Z' } }]);
    const res = await guest.sendGuestOfferOtp(REQ, advisor);
    expect(res).toEqual({ sentTo: '+251…344', expiresAt: '2026-10-22T10:10:00Z' });
    expect(JSON.stringify(res)).not.toMatch(/\d{6}/);

    const storedCode = queryRaw.mock.calls[0].slice(1).find((v) => typeof v === 'string' && /^\d{6}$/.test(v));
    expect(storedCode).toBeDefined();
    const [phone, text] = sendAuthOtpSms.mock.calls[0] as unknown as [string, string];
    expect(phone).toBe('+251911223344');
    expect(text).toContain(storedCode as string);
  });

  it('refuses a broker and a foreign-city intake agent before touching the database or SMS', async () => {
    for (const who of [broker, intakeElsewhere]) {
      await expect(guest.sendGuestOfferOtp(REQ, who)).rejects.toBeInstanceOf(PermissionDeniedError);
    }
    expect(queryRaw).not.toHaveBeenCalled();
    expect(sendAuthOtpSms).not.toHaveBeenCalled();
  });

  it('maps the limiter to otp_rate_limited and sends nothing', async () => {
    checkRateLimit.mockRejectedValueOnce(new Error('limit'));
    await expect(guest.sendGuestOfferOtp(REQ, advisor)).rejects.toMatchObject({ code: 'otp_rate_limited' });
    expect(sendAuthOtpSms).not.toHaveBeenCalled();
  });

  it('passes a SQL refusal through verbatim', async () => {
    queryRaw.mockRejectedValue(Object.assign(new Error('customer_has_no_phone'), { code: 'P0001', message: 'customer_has_no_phone' }));
    await expect(guest.sendGuestOfferOtp(REQ, advisor)).rejects.toMatchObject({ code: 'customer_has_no_phone' });
  });
});

describe('verifyGuestOfferOtp', () => {
  it('returns a wrong code as a result, not an exception', async () => {
    callRpcAs.mockResolvedValue({ data: { verified: false, reason: 'otp_invalid', attempts_left: 3 }, error: null });
    expect(await guest.verifyGuestOfferOtp(REQ, ' 123456 ', advisor)).toEqual({ verified: false, reason: 'otp_invalid', attemptsLeft: 3 });
    expect(callRpcAs.mock.calls[0][2].p_code).toEqual({ value: '123456', cast: 'text' });
  });

  it('refuses a broker before the RPC', async () => {
    await expect(guest.verifyGuestOfferOtp(REQ, '123456', broker)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(callRpcAs).not.toHaveBeenCalled();
  });
});

describe('draftOfferForGuest', () => {
  const input = { requirementId: REQ, listingId: '00000000-0000-4000-8000-000000000002', amount: '9000', occupantCount: 1, moveInDate: '2026-11-01', verbalConsent: 'agreed on the call' };

  it('surfaces customer_phone_unverified from SQL', async () => {
    callRpcAs.mockResolvedValue({ data: null, error: { message: 'customer_phone_unverified' } });
    await expect(guest.draftOfferForGuest(input, advisor)).rejects.toMatchObject({ code: 'customer_phone_unverified' });
    expect(sendAuthOtpSms).not.toHaveBeenCalled();
  });

  it('requires consent and a decimal amount, and refuses a broker', async () => {
    await expect(guest.draftOfferForGuest({ ...input, verbalConsent: ' ' }, advisor)).rejects.toMatchObject({ code: 'consent_required' });
    await expect(guest.draftOfferForGuest({ ...input, amount: '9,000' }, advisor)).rejects.toMatchObject({ code: 'invalid_amount' });
    await expect(guest.draftOfferForGuest(input, broker)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(callRpcAs).not.toHaveBeenCalled();
  });

  it('drafts, texts a one-time link, and never returns the token', async () => {
    callRpcAs.mockResolvedValue({ data: { offer_id: 'off-1', call_record_id: 'c1' }, error: null });
    findOffer.mockResolvedValue({ requirement_id: REQ });
    queryRaw.mockResolvedValue([{ r: { phone: '+251911223344', amount: '9000', listing_title: 'Bole 2BR' } }]);
    const res = await guest.draftOfferForGuest(input, advisor);
    expect(res).toEqual({ offerId: 'off-1', linkSent: true });
    const [, text] = sendAuthOtpSms.mock.calls[0] as unknown as [string, string];
    const token = /offer-confirm\/([A-Za-z0-9_-]{43})/.exec(text)?.[1];
    expect(token).toBeDefined();
    expect(text).toContain('https://portal.test/offer-confirm/');
    expect(JSON.stringify(res)).not.toContain(token!);
  });

  it('keeps the draft and reports linkSent: false when the SMS fails', async () => {
    callRpcAs.mockResolvedValue({ data: { offer_id: 'off-2', call_record_id: 'c2' }, error: null });
    findOffer.mockResolvedValue({ requirement_id: REQ });
    queryRaw.mockResolvedValue([{ r: { phone: '+251911223344', amount: '9000', listing_title: 'X' } }]);
    sendAuthOtpSms.mockRejectedValueOnce(new Error('gateway down'));
    expect(await guest.draftOfferForGuest(input, advisor)).toEqual({ offerId: 'off-2', linkSent: false });
  });
});

describe('P5.3 resend, cancel and link state', () => {
  const OFFER = '00000000-0000-4000-8000-0000000000aa';

  it('resend issues a fresh link through the limiter and refuses a broker first', async () => {
    findOffer.mockResolvedValue({ requirement_id: REQ });
    queryRaw.mockResolvedValue([{ r: { phone: '+251911223344', amount: '9000', listing_title: 'Bole 2BR' } }]);
    expect(await guest.resendGuestOfferLink(OFFER, advisor)).toEqual({ sentTo: '+251…344' });
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
    expect(sendAuthOtpSms).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    findOffer.mockResolvedValue({ requirement_id: REQ });
    await expect(guest.resendGuestOfferLink(OFFER, broker)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(sendAuthOtpSms).not.toHaveBeenCalled();
  });

  it('resend maps the limiter to link_rate_limited and sends nothing', async () => {
    findOffer.mockResolvedValue({ requirement_id: REQ });
    checkRateLimit.mockRejectedValueOnce(new Error('limit'));
    await expect(guest.resendGuestOfferLink(OFFER, advisor)).rejects.toMatchObject({ code: 'link_rate_limited' });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(sendAuthOtpSms).not.toHaveBeenCalled();
  });

  it('cancel calls the SQL function as the actor; a broker or foreign intake agent is refused before it', async () => {
    findOffer.mockResolvedValue({ requirement_id: REQ });
    callRpcAs.mockResolvedValue({ data: { offer_id: OFFER, state: 'withdrawn' }, error: null });
    expect(await guest.cancelGuestOfferDraft(OFFER, advisor)).toEqual({ offerId: OFFER });
    expect(callRpcAs.mock.calls[0][1]).toBe('cancel_guest_offer_draft');

    callRpcAs.mockClear();
    for (const who of [broker, intakeElsewhere]) {
      await expect(guest.cancelGuestOfferDraft(OFFER, who)).rejects.toBeInstanceOf(PermissionDeniedError);
    }
    expect(callRpcAs).not.toHaveBeenCalled();
  });

  it('cancel passes a SQL refusal through verbatim', async () => {
    findOffer.mockResolvedValue({ requirement_id: REQ });
    callRpcAs.mockResolvedValue({ data: null, error: { message: 'offer_draft_not_found' } });
    await expect(guest.cancelGuestOfferDraft(OFFER, advisor)).rejects.toMatchObject({ code: 'offer_draft_not_found' });
  });

  it('lists link state: live, expired and never issued', async () => {
    const future = new Date(Date.now() + 3600_000);
    const past = new Date(Date.now() - 3600_000);
    queryRaw.mockResolvedValue([
      { offer_id: 'a', expires_at: future }, { offer_id: 'b', expires_at: past }, { offer_id: 'c', expires_at: null },
    ]);
    const links = await guest.listGuestOfferLinks(REQ, advisor);
    expect(links.map((l) => [l.offerId, l.live, l.expiresAt === null])).toEqual([['a', true, false], ['b', false, false], ['c', false, true]]);
    await expect(guest.listGuestOfferLinks(REQ, broker)).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
