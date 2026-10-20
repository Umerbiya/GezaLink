'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { sendExpoPush, type PushCategory } from './push';
import { sendSms as _sendSms } from './sms';
import {
  sendTelegram as _sendTelegram,
  sendWhatsApp as _sendWhatsApp,
  processNotificationRetries,
} from './cron/notification-retry';
import { blockedWriteError } from './write-guard';

// ============================================================================
// TEMPLATE REGISTRY
// Maps every template key → human-readable metadata used by the dispatcher.
// ============================================================================

export type NotificationTemplate =
  | 'showing_commission_claim'
  | 'requirement_assigned'
  | 'requirement_reassigned_from'
  | 'requirement_reassigned_to'
  | 'requirement_expiring'
  | 'showing_outcome_recorded'
  | 'offer_draft_ready'
  | 'renewal_reminder'
  | 'renewal_reminder_advance'
  | 'payout_approved'
  | 'payout_settled'
  | 'listing_approved'
  | 'listing_demoted'
  | 'listing_rejected'
  | 'dispute_opened'
  | 'document_expiring'
  | 'ownership_submitted'
  | 'boost_requested'
  | 'showing_requested'
  | 'showing_verification_code'
  | 'showing_scheduled_rep'
  | 'showing_scheduled_tenant'
  | 'showing_rescheduled_rep'
  | 'showing_rescheduled_tenant'
  | 'showing_cancelled_rep'
  | 'showing_cancelled_tenant'
  | 'offer_sla_sms'
  | 'tenant_confirm_amount'
  | 'lease_renewal_reminder'
  | 'post_showing_offer_prompt';

type TemplateMeta = {
  title: string;
  body: (vars: Record<string, string>) => string;
};

const TEMPLATE_REGISTRY: Record<NotificationTemplate, TemplateMeta> = {
  showing_requested: {
    title: 'Showing Requested',
    body: (v) => `A new showing has been requested for listing "${v.listing_title}". Please review it.`,
  },
  showing_verification_code: {
    title: 'Showing Verification Code',
    body: (v) =>
      `Gezalink: Your showing code for "${v.listing_title}" is ${v.code}. ` +
      `Give this code to the Gezalink agent at the property to confirm your visit. ` +
      `Do not share it before the showing.`,
  },
  showing_scheduled_rep: {
    title: 'New Showing Assigned',
    body: (v) =>
      `Gezalink: A showing for "${v.listing_title}" has been assigned to you on ${v.when}` +
      `${v.tenant_name ? ` with ${v.tenant_name}` : ''}. Open the Gezalink app for the appointment details.`,
  },
  showing_scheduled_tenant: {
    title: 'Showing Confirmed',
    body: (v) =>
      `Gezalink: Your showing for "${v.listing_title}" is confirmed for ${v.when}. ` +
      `Your showing code is ${v.code} — give it to the Gezalink agent at the property. ` +
      `Do not share it before the visit.` +
      (v.advisor_name ? ` Your advisor ${v.advisor_name} is looking after your search.` : ''),
  },
  showing_rescheduled_rep: {
    title: 'Showing Rescheduled',
    body: (v) =>
      `Gezalink: The showing for "${v.listing_title}"${v.tenant_name ? ` with ${v.tenant_name}` : ''} ` +
      `has been moved to ${v.when}. Open the Gezalink app for the updated appointment.`,
  },
  showing_rescheduled_tenant: {
    title: 'Showing Rescheduled',
    body: (v) =>
      `Gezalink: Your showing for "${v.listing_title}" has been moved to ${v.when}. ` +
      `Your showing code stays ${v.code} — give it to the Gezalink agent at the property.`,
  },
  showing_cancelled_rep: {
    title: 'Showing Cancelled',
    body: (v) =>
      `Gezalink: The showing for "${v.listing_title}"${v.when ? ` on ${v.when}` : ''} has been cancelled ` +
      `and your calendar slot is free again. No action is needed.`,
  },
  showing_cancelled_tenant: {
    title: 'Showing Cancelled',
    body: (v) =>
      `Gezalink: Your showing for "${v.listing_title}" has been cancelled. ` +
      `Our team is lining up another property for you and will be in touch shortly.`,
  },
  showing_commission_claim: {
    title: 'Showing Commission Claim',
    body: (v) =>
      `Gezalink: A showing has been dispatched for "${v.listing_title}". ` +
      `Our platform commission claim is now legally active for this property. ` +
      `Ref: ${v.entity_id?.slice(0, 8) ?? 'N/A'}`,
  },
  requirement_assigned: {
    title: 'New Customer Assigned',
    body: (v) =>
      `Gezalink: ${v.customer_name ? `${v.customer_name} is` : 'A new customer is'} now yours to look after` +
      `${v.summary ? ` (${v.summary})` : ''}. Open the Gezalink app to review the request.`,
  },
  requirement_reassigned_from: {
    title: 'Customer Reassigned',
    body: (v) =>
      `Gezalink: ${v.customer_name ?? 'A customer'} has been reassigned to ${v.advisor_name ?? 'another advisor'}. ` +
      `No further action is needed from you.`,
  },
  requirement_reassigned_to: {
    title: 'Customer Reassigned to You',
    body: (v) =>
      `Gezalink: ${v.customer_name ?? 'A customer'} has been reassigned to you` +
      `${v.summary ? ` (${v.summary})` : ''}. Their history is on the customer's page.`,
  },
  requirement_expiring: {
    title: 'Customer Search Expiring',
    body: (v) =>
      `Gezalink: ${v.customer_name ?? 'A customer'}'s search has had no activity for a while and will close ` +
      `automatically${v.expires_on ? ` on ${v.expires_on}` : ' soon'}. Follow up to keep it open.`,
  },
  showing_outcome_recorded: {
    title: 'Showing Outcome Recorded',
    body: (v) =>
      `Gezalink: The showing for "${v.listing_title}" was recorded as ${v.outcome ?? 'completed'}` +
      `${v.customer_name ? ` for ${v.customer_name}` : ''}. Check whether an offer should follow.`,
  },
  offer_draft_ready: {
    title: 'Offer Ready to Confirm',
    body: (v) =>
      `Gezalink: Your advisor has prepared an offer on "${v.listing_title}" for you. ` +
      `Review the terms and confirm to send it.`,
  },
  renewal_reminder: {
    title: 'Lease Renewal Reminder',
    body: (v) =>
      `Gezalink: Lease contract ${v.entity_id?.slice(0, 8) ?? 'N/A'} for ` +
      `"${v.listing_title}" is due for renewal. Please coordinate with the tenant.`,
  },
  renewal_reminder_advance: {
    title: 'Listing Renewal Due Soon',
    body: (v) =>
      `Gezalink: Your listing "${v.listing_title}" will expire in 3 days. ` +
      `Renew now to keep your listing active and visible to prospects.`,
  },
  payout_approved: {
    title: 'Payout Approved',
    body: (v) =>
      `Gezalink: Your commission payout of ETB ${v.amount} for deal ` +
      `"${v.listing_title}" has been approved. Transfer is being arranged.`,
  },
  payout_settled: {
    title: 'Payout Settled',
    body: (v) =>
      `Gezalink: Your commission payout of ETB ${v.amount} for deal ` +
      `"${v.listing_title}" has been settled. Check your bank account.`,
  },
  listing_approved: {
    title: 'Listing Approved',
    body: (v) =>
      `Gezalink: Your listing "${v.listing_title}" has been reviewed and is now ` +
      `active on the platform. Prospects can now view and contact you.`,
  },
  listing_demoted: {
    title: 'Listing Demoted',
    body: (v) =>
      `Gezalink: Your listing "${v.listing_title}" has been moved to the bottom ` +
      `of search results due to inactivity. Renew it to restore visibility.`,
  },
  listing_rejected: {
    title: 'Listing Rejected',
    body: (v) =>
      `Gezalink: Your listing "${v.listing_title}" was rejected. ` +
      `Reason: ${v.reason ?? 'See portal for details'}. Please resubmit after corrections.`,
  },
  dispute_opened: {
    title: 'Dispute Opened',
    body: (v) =>
      `Gezalink ALERT: A bypass dispute has been opened for listing ` +
      `"${v.listing_title}" (Ref: ${v.entity_id?.slice(0, 8) ?? 'N/A'}). ` +
      `Review required immediately in the admin portal.`,
  },
  document_expiring: {
    title: 'Legal Document Expiring',
    body: (v) =>
      `Gezalink: A legal document for listing "${v.listing_title}" is expiring ` +
      `in 7 days (Ref: ${v.entity_id?.slice(0, 8) ?? 'N/A'}). Please renew before expiry.`,
  },
  ownership_submitted: {
    title: 'Ownership Verification Submitted',
    body: (v) =>
      `Gezalink Admin: A new ownership verification document has been submitted for listing ` +
      `"${v.listing_title}". Please review it in the admin portal.`,
  },
  boost_requested: {
    title: 'Boost Request Received',
    body: (v) =>
      `Gezalink Admin: Owner has requested a ${v.duration_days}-day boost for listing ` +
      `"${v.listing_title}". Please review and activate in the portal.`,
  },
  // §4 ladder — the 12h auto-SMS leg to the party whose turn it is.
  offer_sla_sms: {
    title: 'Offer awaiting your response',
    body: (v) =>
      `Gezalink: you have an offer awaiting your response on "${v.listing_title}". ` +
      `Open the app to accept, decline, or counter before it lapses.`,
  },
  // §10 premium-broker close — the mandatory tenant confirmation of the amount.
  tenant_confirm_amount: {
    title: 'Confirm your agreed amount',
    body: (v) =>
      `Gezalink: please confirm the agreed monthly rent for "${v.listing_title}" is ${v.amount} ETB. ` +
      `Open the app to confirm or report a mismatch.`,
  },
  // P3.4 — the tenant of a lease with no app account is reached by SMS.
  lease_renewal_reminder: {
    title: 'Lease renewal reminder',
    body: (v) => `Gezalink: your lease for "${v.listing_title}" is due for renewal. Please contact your agent to proceed.`,
  },
  // §3 Path A — a showing completed with no offer on record. Prompt the tenant to
  // submit one in-app so the deal has a commission basis + anti-leakage audit trail.
  post_showing_offer_prompt: {
    title: 'Send your offer',
    body: (v) =>
      `Gezalink: how was the showing for "${v.listing_title}"? If you're interested, ` +
      `send your offer in the app so we can proceed.`,
  },
};

// ============================================================================
// PROVIDER ADAPTERS
// In production swap console.log calls with real SDK calls.
// Africa's Talking → SMS | Telegram Bot API → Telegram | WhatsApp Business API
// ============================================================================

// ── SMS/Telegram/WhatsApp providers live in ./sms and ./cron/notification-retry ──
// Extracted there (migration plan §6.1 for SMS, Phase 9 §12 for the rest)
// because Better Auth's phone-OTP plugin and `apps/scheduler`'s plain Node
// process must be able to send/retry notifications from a non-Next context,
// and this module cannot be imported from one: it carries `'use server'` and
// imports `next/cache`. Keep the dependency one-way — neither file must ever
// import this one back.

// ============================================================================
// CORE DISPATCHER
// Every outbound message goes through here:
//   1. Write NotificationLog { status: queued }
//   2. Fire provider call
//   3. On success → status=sent, provider_message_id, sent_at
//      On failure → status=failed, failure_reason, failed_at, retry_count++
// ============================================================================

export type DispatchPayload = {
  template: NotificationTemplate;
  channel: 'sms' | 'telegram' | 'whatsapp' | 'in_app';
  recipient: string; // phone or telegram chat_id
  vars: Record<string, string>; // template variable substitutions
  entity_type?: string;
  entity_id?: string;
  // For in_app channel — profile uuid of the recipient
  recipient_id?: string;
  // For in_app channel — explicit deep link (mobile route like `/listing/<id>`).
  // Falls back to the entity's admin detail page (defaultAdminLink) when omitted.
  deep_link?: string | null;
};

// The admin page an entity's notification opens when the caller gave no deep link.
// Only entities with a real detail route are listed; anything else gets no link
// rather than a guessed path that 404s.
const ADMIN_DETAIL_ROUTES: Record<string, string> = {
  listing_transaction: '/admin/transactions',
  lease_contract: '/admin/lease-contracts',
  listing: '/admin/listings',
  showing_request: '/admin/showings',
  offer: '/admin/offers',
};

function defaultAdminLink(entityType?: string | null, entityId?: string | null): string | null {
  const base = entityType ? ADMIN_DETAIL_ROUTES[entityType] : undefined;
  return base && entityId ? `${base}/${entityId}` : null;
}

export async function dispatchNotification(payload: DispatchPayload): Promise<{
  logId: string;
  success: boolean;
  error?: string;
}> {
  const meta = TEMPLATE_REGISTRY[payload.template];
  const body = meta.body(payload.vars);

  // ── Step 1: Pre-write log with status=queued ────────────────────────────
  const log = await prisma.notificationLog.create({
    data: {
      channel: payload.channel as any,
      status: 'queued',
      recipient: payload.recipient,
      template: payload.template,
      payload: { vars: payload.vars, body } as any,
      entity_type: payload.entity_type ?? null,
      entity_id: payload.entity_id ?? null,
    },
  });

  // ── Step 2: Fire the provider ───────────────────────────────────────────
  try {
    let msgId: string;

    if (payload.channel === 'sms') {
      const r = await _sendSms(payload.recipient, body);
      msgId = r.messageId;
    } else if (payload.channel === 'telegram') {
      const r = await _sendTelegram(payload.recipient, body);
      msgId = r.messageId;
    } else if (payload.channel === 'whatsapp') {
      const r = await _sendWhatsApp(payload.recipient, body);
      msgId = r.messageId;
    } else {
      // in_app — write to in_app_notifications table + fan out to Expo push.
      if (payload.recipient_id) {
        const deepLink = payload.deep_link ?? defaultAdminLink(payload.entity_type, payload.entity_id);
        await prisma.inAppNotification.create({
          data: {
            recipient_id: payload.recipient_id,
            template_id: payload.template,
            title: meta.title,
            body,
            deep_link: deepLink,
            payload: { vars: payload.vars } as any,
          } as any,
        });
        // Mirror to the device as a push banner (best-effort; never throws).
        await sendExpoPush([payload.recipient_id], {
          title: meta.title,
          body,
          data: { deepLink, template: payload.template, entityId: payload.entity_id ?? null },
        });
      }
      msgId = `IN-APP-${log.id.slice(0, 8)}`;
    }

    // ── Step 3a: Mark sent ────────────────────────────────────────────────
    await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'sent',
        sent_at: new Date(),
        provider_message_id: msgId,
        failure_reason: null,
      },
    });

    return { logId: log.id, success: true };
  } catch (err: any) {
    const reason = err?.message ?? 'Unknown provider error';

    // ── Step 3b: Mark failed ──────────────────────────────────────────────
    await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'failed',
        failed_at: new Date(),
        failure_reason: reason,
        retry_count: { increment: 1 },
      } as any,
    });

    return { logId: log.id, success: false, error: reason };
  }
}

// ============================================================================
// MULTI-CHANNEL DISPATCH HELPER
// Used by templates that must fire on multiple channels simultaneously
// (e.g. showing_commission_claim → SMS + WhatsApp)
// ============================================================================

export async function dispatchMultiChannel(
  channels: Array<'sms' | 'telegram' | 'whatsapp' | 'in_app'>,
  base: Omit<DispatchPayload, 'channel'>,
): Promise<void> {
  await Promise.allSettled(
    channels.map((ch) => dispatchNotification({ ...base, channel: ch })),
  );
}

// ============================================================================
// DIRECT IN-APP NOTIFY  (for events whose template isn't in TEMPLATE_REGISTRY,
// e.g. cron lifecycle/renewal warnings). Writes the in_app_notifications row,
// mirrors it to Expo push, and records an audit NotificationLog. Best-effort:
// callers pass a Prisma tx client when they need the write inside a transaction
// (push is always fired after, outside any tx). Never throws.
// ============================================================================
export type NotifyInAppInput = {
  recipientId: string;
  template: string;
  title: string;
  body: string;
  /** Mobile-friendly deep link, e.g. `/listing/<id>` or `/owner`. */
  deepLink?: string | null;
  payload?: Record<string, unknown>;
  entityType?: string;
  entityId?: string;
  /** Set false to skip the Expo push banner (in-app row still written). */
  push?: boolean;
};

/**
 * Insert an in-app notification for a mobile recipient and (unless disabled)
 * send an Expo push. Returns nothing and swallows all errors so notification
 * plumbing never breaks a business action.
 *
 * Pass `tx` to enlist the DB writes in an existing transaction; the push is
 * still dispatched afterwards, outside the tx, so it only reflects committed
 * rows when the caller awaits it post-commit.
 */
export async function notifyInApp(
  input: NotifyInAppInput,
  tx?: {
    inAppNotification: typeof prisma.inAppNotification;
    notificationLog: typeof prisma.notificationLog;
  },
): Promise<void> {
  const db = tx ?? prisma;
  try {
    await db.inAppNotification.create({
      data: {
        recipient_id: input.recipientId,
        template_id: input.template,
        title: input.title,
        body: input.body,
        deep_link: input.deepLink ?? null,
        payload: (input.payload ?? {}) as any,
      } as any,
    });
    // Audit trail for the portal notification viewer.
    await db.notificationLog.create({
      data: {
        channel: 'in_app' as any,
        status: 'sent' as any,
        recipient: input.recipientId,
        template: input.template,
        payload: { body: input.body, ...(input.payload ?? {}) } as any,
        entity_type: input.entityType ?? null,
        entity_id: input.entityId ?? null,
        sent_at: new Date(),
      } as any,
    });
  } catch (e) {
    console.error('[notifyInApp] write failed', e);
    return; // don't attempt push if we couldn't even record it
  }

  if (input.push === false) return;
  await sendExpoPush(
    [input.recipientId],
    {
      title: input.title,
      body: input.body,
      data: { deepLink: input.deepLink ?? null, template: input.template, entityId: input.entityId ?? null },
    },
    { category: pushCategoryForTemplate(input.template) },
  );
}

/**
 * Map a notification template to its preference category so per-user push
 * settings can gate delivery (get_notification_prefs). Unknown templates map to
 * 'account' — a conservative default the user can still silence.
 */
function pushCategoryForTemplate(template: string): PushCategory {
  if (template.startsWith('listing')) return 'listings';
  if (template.startsWith('payout') || template.startsWith('deal') || template.startsWith('commission')) return 'deals';
  if (template.startsWith('showing')) return 'showings';
  return 'account';
}

// ============================================================================
// RETRY WORKER
// Lives in ./cron/notification-retry (Phase 9 §12) so `apps/scheduler`'s
// plain Node process can call it without importing this 'use server' file.
// Re-exported here for existing callers (the portal's now-legacy
// /api/cron/notifications route, admin server actions importing it via
// `@Gezalink/api`).
// ============================================================================

export { processNotificationRetries };

// ============================================================================
// NOTIFICATION LOG VIEWER (Portal — Super Admin + City Admin)
// ============================================================================

export async function getNotificationLogs(filters?: {
  status?: string;
  channel?: string;
  template?: string;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const where: any = {};
    if (filters?.status && filters.status !== '__all__') where.status = filters.status;
    if (filters?.channel && filters.channel !== '__all__') where.channel = filters.channel;
    if (filters?.template && filters.template !== '__all__') where.template = filters.template;

    const logs = await prisma.notificationLog.findMany({
      where,
      orderBy: { created_at: 'desc' },
      take: 200,
    });

    return { data: logs, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// RETRY BUTTON — idempotent manual re-queue from the portal UI
// No-op if provider_message_id already exists (already sent successfully).
// ============================================================================

export async function retryNotification(logId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const log = await prisma.notificationLog.findUnique({ where: { id: logId } });
    if (!log) return { data: null, error: appError('NOT_FOUND', 'Log not found') };

    // Idempotent guard: already sent successfully
    if (log.provider_message_id && log.status === 'sent') {
      return { data: { success: true, idempotent: true }, error: null };
    }

    const payload = log.payload as any;
    const body: string = payload?.body ?? `Retry: template ${log.template}`;

    try {
      let msgId: string;
      if (log.channel === 'sms') {
        const r = await _sendSms(log.recipient, body);
        msgId = r.messageId;
      } else if (log.channel === 'telegram') {
        const r = await _sendTelegram(log.recipient, body);
        msgId = r.messageId;
      } else if (log.channel === 'whatsapp') {
        const r = await _sendWhatsApp(log.recipient, body);
        msgId = r.messageId;
      } else {
        msgId = `IN-APP-MANUAL-${log.id.slice(0, 8)}`;
      }

      await prisma.notificationLog.update({
        where: { id: logId },
        data: {
          status: 'sent',
          sent_at: new Date(),
          provider_message_id: msgId,
          failure_reason: null,
        },
      });
    } catch (err: any) {
      await prisma.notificationLog.update({
        where: { id: logId },
        data: {
          status: 'failed',
          failed_at: new Date(),
          failure_reason: err.message,
          retry_count: { increment: 1 },
        } as any,
      });
    }

    revalidatePath('/admin/notifications');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// IN-APP NOTIFICATION BELL HELPERS
// ============================================================================

export async function getInAppNotifications() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const notifications = await prisma.inAppNotification.findMany({
      where: { recipient_id: actor.id, is_read: false },
      orderBy: { created_at: 'desc' },
      take: 30,
    });

    return { data: notifications, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getUnreadCount() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: 0, error: null };

    const count = await prisma.inAppNotification.count({
      where: { recipient_id: actor.id, is_read: false },
    });

    return { data: count, error: null };
  } catch (e: any) {
    return { data: 0, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}

export async function markInAppNotificationsRead(ids?: string[]) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const where: any = { recipient_id: actor.id, is_read: false };
    if (ids && ids.length > 0) where.id = { in: ids };

    await prisma.inAppNotification.updateMany({
      where,
      data: { is_read: true, read_at: new Date() } as any,
    });

    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function markSingleRead(notificationId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    await prisma.inAppNotification.updateMany({
      where: { id: notificationId, recipient_id: actor.id },
      data: { is_read: true, read_at: new Date() } as any,
    });

    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
