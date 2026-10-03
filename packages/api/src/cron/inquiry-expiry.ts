import 'server-only';
import { expireInquiries, type ExpireInquiriesResult } from '../domain/inquiries';

// ============================================================================
// INQUIRY EXPIRY CRON  (workflow rewrite, Phase 2.9)
// ============================================================================
//
// Schedule: every 5 minutes. Advisory lock 2009 (kept from `contact-attempt-expiry`,
// the job this renames — the scheduler and the portal's legacy route must contend
// on the same lock while both exist).
//
// Open dial-tap inquiries past `expires_at` become `outcome = 'expired'`, so the
// intake inbox only ever shows live ones. The body is `domain/inquiries.ts#
// expireInquiries`; this file is the cron-shaped entry point.
// ============================================================================

export type InquiryExpiryResult = ExpireInquiriesResult;

export async function runInquiryExpiryCron(): Promise<InquiryExpiryResult> {
  return expireInquiries();
}
