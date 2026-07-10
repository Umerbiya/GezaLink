import { appConfig } from '@/config/app-config';
import { getDeviceId } from '@/lib/device-id';
import { supabase } from '@/lib/supabase';

/** Result of recording a "Call GezaLink" contact attempt. */
export interface ContactAttemptResult {
  /** Always true — the tenant should be able to place the call even if logging failed. */
  ok: boolean;
  contactAttemptId?: string;
  /** Number the client should dial (server value, or the local fallback). */
  callCenterPhone: string;
  companyWhatsapp?: string;
  companyTelegram?: string;
  /** Present when the attempt was NOT recorded server-side (offline / rejected). */
  error?: string;
}

interface CreateContactAttemptRpcResult {
  contact_attempt_id: string;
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
 * Records a managed-marketplace ContactAttempt for a high-value listing via the
 * `create_contact_attempt` RPC (pr.md Stage 2), then returns the call-center number
 * to dial. No Lead/Showing is created here — the call center does that once the
 * customer actually calls. Degrades gracefully: on any failure the tenant can still
 * dial the fallback number so a network hiccup never blocks the call.
 */
export async function createContactAttempt(listingId: string): Promise<ContactAttemptResult> {
  const { data, error } = await supabase.rpc('create_contact_attempt', {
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

  const result = data as CreateContactAttemptRpcResult | null;
  return {
    ok: true,
    contactAttemptId: result?.contact_attempt_id,
    callCenterPhone: result?.call_center_phone ?? appConfig.callCenterPhone,
    companyWhatsapp: result?.company_whatsapp ?? undefined,
    companyTelegram: result?.company_telegram ?? undefined,
  };
}
