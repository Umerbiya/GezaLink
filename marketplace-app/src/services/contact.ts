import { apiClient } from '@/lib/api';
import { appConfig } from '@/config/app-config';
import { getDeviceId } from '@/lib/device-id';

/** Result of recording a "Talk to GezaLink" contact inquiry. */
export interface InquiryResult {
  /** Always true — the customer should be able to place the call even if logging failed. */
  ok: boolean;
  inquiryId?: string;
  /** Number the client should dial (server value, or the local fallback). */
  callCenterPhone: string;
  companyWhatsapp?: string;
  companyTelegram?: string;
  /** Present when the inquiry was NOT recorded server-side (offline / rejected). */
  error?: string;
}

interface CreateInquiryRpcResult {
  inquiry_id: string;
  call_center_phone: string | null;
  company_whatsapp: string | null;
  company_telegram: string | null;
}

/** Server error codes (RAISE messages) → friendly copy. */
const ERROR_MESSAGES: Record<string, string> = {
  listing_not_found: 'This listing is no longer available.',
  not_high_value: 'This listing does not use the call center.',
  rate_limited: 'Too many attempts. Please wait a bit and try again.',
};

/**
 * Records a contact inquiry for a managed (high-value) listing via the `create_inquiry`
 * RPC, then returns the channels to reach GezaLink on. For a signed-in customer the server
 * also finds-or-creates their requirement and shortlists the listing on it, so the request
 * shows up under "My requests"; a guest tap just leaves an open inquiry for intake. Nothing
 * is booked here — the customer's advisor does that once they are in touch.
 *
 * Degrades gracefully: on any failure the customer can still dial the fallback number, so a
 * network hiccup never blocks the call. The client IP the per-IP velocity guard counts is
 * filled in by `apps/api`; this app never sends it.
 */
export async function recordContactInquiry(listingId: string): Promise<InquiryResult> {
  const { data, error } = await apiClient.call<CreateInquiryRpcResult>('create_inquiry', {
    p_listing_id: listingId,
    p_device_id: await getDeviceId(),
  });

  if (error) {
    return {
      ok: true,
      callCenterPhone: appConfig.callCenterPhone,
      error: ERROR_MESSAGES[error.message] ?? undefined,
    };
  }

  const result = data;
  return {
    ok: true,
    inquiryId: result?.inquiry_id,
    callCenterPhone: result?.call_center_phone ?? appConfig.callCenterPhone,
    companyWhatsapp: result?.company_whatsapp ?? undefined,
    companyTelegram: result?.company_telegram ?? undefined,
  };
}
