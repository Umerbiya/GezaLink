'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { getCurrentSystemConfig } from '../system-config-core';
import { checkRateLimit, getLeadSubmitLimit } from './rate-limit';
import { logger } from '../logger';
import { resolveCustomerIdentity } from '../customer-identity';
import { z } from 'zod';
import * as Sentry from '@sentry/nextjs';

/**
 * Managed-marketplace "Talk to GezaLink" channels, resolved from the current
 * SystemConfiguration version. Nulls when a channel isn't configured yet.
 */
export interface ContactChannels {
  callCenterPhone: string | null;
  companyWhatsapp: string | null;
  companyTelegram: string | null;
}

/**
 * Result of recording a "Talk to GezaLink" contact attempt on a high-value
 * listing. Mirrors the mobile `services/contact.ts` shape: `ok` is always true
 * so a network/DB hiccup never blocks the tenant from actually reaching the call
 * center — the channels are returned regardless. `error` (a machine code) is set
 * only when the attempt was NOT recorded server-side.
 */
export interface ContactAttemptResult extends ContactChannels {
  ok: true;
  contactAttemptId?: string;
  /** Machine code when the attempt wasn't recorded: LISTING_NOT_FOUND | NOT_HIGH_VALUE | RATE_LIMITED | INTERNAL. */
  error?: string;
}

/**
 * R1: the managed-marketplace contact channels for the "Talk to GezaLink" sheet.
 * Safe to expose publicly — these are company-owned numbers, not owner PII.
 */
export async function getContactChannels(): Promise<ContactChannels> {
  try {
    const config = await getCurrentSystemConfig();
    return {
      callCenterPhone: config.call_center_phone || null,
      companyWhatsapp: config.company_whatsapp || null,
      companyTelegram: config.company_telegram || null,
    };
  } catch (err: any) {
    logger.error({ action: 'getContactChannels', error_type: err.name });
    return { callCenterPhone: null, companyWhatsapp: null, companyTelegram: null };
  }
}

/**
 * Records a managed-marketplace ContactAttempt for a HIGH-VALUE listing — the web
 * counterpart of the mobile `create_contact_attempt` RPC (pr.md Stage 2). A
 * ContactAttempt is NOT a Lead: the call center creates the Lead only once the
 * customer actually reaches them ("Convert to Lead"). Un-answered attempts are
 * swept to `expired` by the TTL cron.
 *
 * Gating uses the FROZEN `is_high_value` column (§0/§1.3) so a later threshold
 * change never re-gates an existing listing. Degrades gracefully: on any failure
 * the tenant still receives the call-center channels so the connect never breaks.
 */
export async function createContactAttempt(
  listingId: string,
  deviceId?: string,
): Promise<ContactAttemptResult> {
  const channels = await getContactChannels();
  const fallback = (error?: string): ContactAttemptResult => ({ ok: true, ...channels, error });

  return Sentry.startSpan({ name: 'createContactAttempt', op: 'function' }, async () => {
    try {
      if (!z.string().uuid().safeParse(listingId).success) {
        return fallback('LISTING_NOT_FOUND');
      }

      // Light anti-spam: same 5/IP/hour envelope as lead submission. Fails open
      // (no Upstash configured → no-op) so local/dev is never blocked.
      try {
        await checkRateLimit(getLeadSubmitLimit());
      } catch {
        return fallback('RATE_LIMITED');
      }

      // Listing must be publicly visible.
      const listing = await prisma.listing.findUnique({
        where: { id: listingId, status: 'active', is_public: true, deleted_at: null },
        select: { id: true, is_high_value: true },
      });
      if (!listing) return fallback('LISTING_NOT_FOUND');

      // Only high-value listings route through the managed call center.
      if (!listing.is_high_value) return fallback('NOT_HIGH_VALUE');

      // Per-device velocity guard: max 10 attempts per device per hour (matches
      // the RPC). Only enforceable when the client supplies a device id.
      if (deviceId) {
        const recent = await prisma.contactAttempt.count({
          where: {
            device_id: deviceId,
            created_at: { gt: new Date(Date.now() - 60 * 60 * 1000) },
          },
        });
        if (recent >= 10) return fallback('RATE_LIMITED');
      }

      const { data: { user } } = await getServerSession();
      const config = await getCurrentSystemConfig();
      const ttlHours = config.contact_attempt_ttl_hours ?? 2;

      // Cross-listing customer identity (Phase 2). Only resolvable for a signed-in
      // tenant here: this path deliberately records no phone (a tap on "Call
      // GezaLink" launches the dialer; nothing is typed), so a GUEST legitimately
      // gets no identity until the agent captures their contact details on the call
      // via captureCustomerContact / matchContactAttempt. Null is the normal,
      // expected outcome for a guest, not a failure.
      const customerIdentityId = user?.id
        ? await resolveCustomerIdentity({ profileId: user.id })
        : null;

      const attempt = await prisma.contactAttempt.create({
        data: {
          listing_id: listing.id,
          device_id: deviceId || null,
          authenticated_prospect_id: user?.id ?? null,
          customer_identity_id: customerIdentityId,
          status: 'pending',
          expires_at: new Date(Date.now() + ttlHours * 60 * 60 * 1000),
        },
        select: { id: true },
      });

      logger.info({ action: 'createContactAttempt', success: true, listing_id: listing.id });
      return { ok: true, ...channels, contactAttemptId: attempt.id };
    } catch (err: any) {
      logger.error({
        action: 'createContactAttempt',
        error_type: err.name,
        stack_truncated: err.stack?.slice(0, 500),
      });
      Sentry.captureException(err);
      return fallback('INTERNAL');
    }
  });
}
