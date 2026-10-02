/**
 * "Representative arrived" tenant notification — the in-process replacement for
 * `supabase/functions/notify-showing-started`. Migration plan Phase 6.
 *
 * **This function is missing from §6's disposition table entirely.** The table
 * lists five Edge Functions; there are six. `partner-app/src/services/showings.ts`
 * calls `supabase.functions.invoke('notify-showing-started', …)` right after
 * `start_broker_showing` succeeds — same shape as `notify-offer`, one function
 * grep missed because Appendix A style counts were built from `marketplace-app`
 * call sites and this one is `partner-app`-only (the same undercount class
 * Phase 3 findings §1 already hit once, for RPCs).
 *
 * Unlike `notify-offer`, nothing on the portal calls this today — only
 * `partner-app`, which stays on Supabase until Phase 8 moves its transport. So
 * this module and the `POST /v1/showings/:id/notify-started` route that wraps it
 * are prepared now (same reasoning as Phase 4 porting `presign-video-upload`
 * ahead of the mobile swap) rather than left for Phase 8 to rediscover.
 *
 * No `'use server'`: must stay importable from `apps/api` alongside `./push`
 * and `./sms`.
 */
import { prisma } from '@Gezalink/database';

import { sendSms } from './sms';
import { sendExpoPush } from './push';

export type NotifyShowingStartedResult = {
  smsSent: boolean;
  smsFailed: boolean;
  pushSent: boolean;
};

/**
 * Resend the showing's verification code by SMS and push a "rep arrived"
 * banner to the tenant. Mirrors `notify-showing-started`'s authorization and
 * idempotency: only the assigned rep/broker may trigger it, and it no-ops
 * (rather than erroring) once the showing has moved past `in_progress`.
 *
 * `callerId` must be the session id of whoever is asking — checked against
 * `assigned_rep_id`/`assigned_broker_id`, exactly as the Edge Function checked
 * the caller's JWT `sub`.
 */
export async function notifyShowingStarted(
  showingId: string,
  callerId: string,
): Promise<{ error: 'not_found' | 'forbidden' } | { error: null; data: NotifyShowingStartedResult | { skipped: true } }> {
  const sr = await prisma.showingRequest.findUnique({
    where: { id: showingId },
    select: {
      id: true,
      status: true,
      client_id: true,
      assigned_rep_id: true,
      assigned_broker_id: true,
      verification_code: true,
      listing: { select: { title: true } },
      lead: { select: { prospect_contact: true } },
    },
  });
  if (!sr) return { error: 'not_found' };

  if (sr.assigned_rep_id !== callerId && sr.assigned_broker_id !== callerId) {
    return { error: 'forbidden' };
  }
  if (sr.status !== 'in_progress') {
    return { error: null, data: { skipped: true } };
  }

  const listingTitle = sr.listing?.title ?? 'the property';
  const code = sr.verification_code ?? null;

  const smsBody = code
    ? `Gezalink: Your representative has arrived at "${listingTitle}". Show them your code: ${code}. Do not share it with anyone else.`
    : `Gezalink: Your Gezalink representative has arrived at "${listingTitle}". Have your showing code ready.`;
  const pushTitle = 'Representative arrived';
  const pushBody = code
    ? `Your rep is at "${listingTitle}". Your code: ${code}`
    : `Your Gezalink rep has arrived at "${listingTitle}". Have your code ready.`;

  let smsSent = false;
  let smsFailed = false;
  let pushSent = false;

  if (sr.client_id) {
    // Resolve tenant phone: lead.prospect_contact → profile.phone_number.
    let tenantPhone: string | null = sr.lead?.prospect_contact ?? null;
    if (!tenantPhone) {
      const profile = await prisma.profile.findUnique({
        where: { id: sr.client_id },
        select: { phone_number: true },
      });
      tenantPhone = profile?.phone_number ?? null;
    }

    if (tenantPhone) {
      try {
        await sendSms(tenantPhone, smsBody);
        await prisma.notificationLog.create({
          data: {
            channel: 'sms',
            status: 'sent',
            recipient: tenantPhone,
            template: 'showing_started',
            payload: { body: smsBody },
            entity_type: 'showing_request',
            entity_id: showingId,
            sent_at: new Date(),
          },
        });
        smsSent = true;
      } catch (e) {
        smsFailed = true;
        await prisma.notificationLog
          .create({
            data: {
              channel: 'sms',
              status: 'failed',
              recipient: tenantPhone,
              template: 'showing_started',
              payload: { body: smsBody },
              entity_type: 'showing_request',
              entity_id: showingId,
              failure_reason: String(e),
              failed_at: new Date(),
              retry_count: 0,
            },
          })
          .catch(() => {});
      }
    }

    // `sendExpoPush` never throws (it swallows and logs internally), so
    // `pushSent` here means "attempted", not "confirmed delivered" — matching
    // every other push call site in this package, none of which get a delivery
    // guarantee either.
    await sendExpoPush(
      [sr.client_id],
      { title: pushTitle, body: pushBody, data: { deepLink: '/applications', template: 'showing_started', showing_id: showingId } },
      { category: 'showings' },
    );
    pushSent = true;
  }

  return { error: null, data: { smsSent, smsFailed, pushSent } };
}
