import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { appConfig } from '@/config/app-config';
import { recordContactInquiry } from '@/services/contact';

type Reply = { data: unknown; error: { message: string } | null };
const mockCall = jest.fn<(name: string, args?: unknown) => Promise<Reply>>();
jest.mock('@/lib/api', () => ({ apiClient: { call: (name: string, args?: unknown) => mockCall(name, args) } }));
jest.mock('@/lib/device-id', () => ({ getDeviceId: async () => 'device-1' }));


beforeEach(() => {
  mockCall.mockReset();
});

describe('recordContactInquiry', () => {
  it('calls create_inquiry with the listing and device only — no contact, no IP', async () => {
    mockCall.mockResolvedValue({
      data: {
        inquiry_id: 'inq-1',
        // The compat alias the server also returns must not be needed.
        contact_attempt_id: 'inq-1',
        call_center_phone: '+251911111111',
        company_whatsapp: 'https://wa.me/251911111111',
        company_telegram: 'gezalink_bot',
      },
      error: null,
    });
    const res = await recordContactInquiry('listing-1');
    expect(mockCall).toHaveBeenCalledWith('create_inquiry', { p_listing_id: 'listing-1', p_device_id: 'device-1' });
    expect(res).toEqual({
      ok: true,
      inquiryId: 'inq-1',
      callCenterPhone: '+251911111111',
      companyWhatsapp: 'https://wa.me/251911111111',
      companyTelegram: 'gezalink_bot',
    });
  });

  it('never blocks the call: a failure still returns the fallback number', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'network_error' } });
    const res = await recordContactInquiry('listing-1');
    expect(res.ok).toBe(true);
    expect(res.callCenterPhone).toBe(appConfig.callCenterPhone);
    expect(res.inquiryId).toBeUndefined();
  });

  it('passes through friendly copy for the codes it knows', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'rate_limited' } });
    expect((await recordContactInquiry('listing-1')).error).toMatch(/too many attempts/i);
    mockCall.mockResolvedValue({ data: null, error: { message: 'not_high_value' } });
    expect((await recordContactInquiry('listing-1')).error).toMatch(/does not use the call center/i);
  });

  it('falls back to the configured number when the server sends none', async () => {
    mockCall.mockResolvedValue({ data: { inquiry_id: 'i', call_center_phone: null, company_whatsapp: null, company_telegram: null }, error: null });
    const res = await recordContactInquiry('listing-1');
    expect(res.callCenterPhone).toBe(appConfig.callCenterPhone);
    expect(res.companyWhatsapp).toBeUndefined();
  });
});
