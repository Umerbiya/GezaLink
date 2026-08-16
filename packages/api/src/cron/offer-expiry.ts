import 'server-only';
import { prisma, Prisma } from '@Gezalink/database';

// ============================================================================
// OFFER EXPIRY / TTL CRON  (managed-offer audit — P2 lifecycle guard)
// ============================================================================
//
// Schedule: daily.
//
// Stale negotiations otherwise sit in `awaiting_owner` / `awaiting_tenant`
// indefinitely — nothing else reaps them. The advisor SLA queue only chases
// high-value (advisor-assigned) offers, so owner-direct offers have no backstop.
//
// Two stages, driven purely by `offers.updated_at` (bumped on every round). The
// windows are disjoint, so a single sweep never both reminds and expires one offer:
//
//   • Expiry — an offer idle >= EXPIRE_AFTER_DAYS flips to the terminal `expired`
//     status; both parties are told. `expired` is deliberately distinct from
//     `declined`/`withdrawn` (no one rejected terms, the clock ran out). Only
//     `awaiting_*` offers are touched, and those never reserved the listing (that
//     happens on accept), so there is no listing status to reopen.
//   • Reminder — an offer idle in [REMINDER_AFTER_DAYS, EXPIRE_AFTER_DAYS) nudges
//     the party whose turn it is, once per idle period. `reminder_sent_at` is the
//     idempotency marker: a reminder is (re)eligible only when none was sent since
//     the last activity (reminder_sent_at IS NULL OR < updated_at), so a fresh
//     counter re-arms it with no RPC change. It is written via raw SQL precisely so
//     it does NOT bump updated_at — otherwise the reminder would reset the idle /
//     expiry clock it is trying to measure.
//
// Both sweeps are single set-based UPDATE ... RETURNING statements: atomic, and the
// WHERE re-checks status so a party action landing mid-sweep is never clobbered.
// The active (non-tenant) party resolves to coalesce(local_broker_id, owner_id),
// the same rule as respond_offer, so managing brokers get the notifications too.
// ============================================================================

const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_AFTER_DAYS = 3;
const EXPIRE_AFTER_DAYS = 7;

interface SweptOffer {
  id: string;
  status: string;
  tenant_id: string;
  listing_id: string;
  responder_id: string | null;
}

export interface OfferExpiryResult {
  reminded: number;
  expired: number;
}

export async function runOfferExpiryCron(): Promise<OfferExpiryResult> {
  const now = Date.now();
  const reminderCutoff = new Date(now - REMINDER_AFTER_DAYS * DAY_MS);
  const expireCutoff = new Date(now - EXPIRE_AFTER_DAYS * DAY_MS);

  // ── Stage 1: expire offers idle past the hard TTL ──────────────────────────
  // UPDATE + notifications share a transaction so a notification failure rolls the
  // status flip back and the offer is retried next run (at-least-once notify).
  const expired = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<SweptOffer[]>`
      UPDATE public.offers o
         SET status = 'expired', updated_at = now()
        FROM public.listings l
       WHERE l.id = o.listing_id
         AND o.status IN ('awaiting_owner', 'awaiting_tenant')
         AND o.backup_queued_at IS NULL
         AND o.updated_at < ${expireCutoff}
      RETURNING o.id, o.status::text AS status, o.tenant_id, o.listing_id,
                coalesce(l.local_broker_id, l.owner_id) AS responder_id
    `;
    if (rows.length > 0) {
      await tx.inAppNotification.createMany({
        data: rows.flatMap((o) => {
          // Both sides hear it — the mover-on and the party who left it hanging.
          const recipients = [o.tenant_id, o.responder_id].filter(
            (id, i, arr): id is string => Boolean(id) && arr.indexOf(id) === i
          );
          return recipients.map((recipient_id) => ({
            recipient_id,
            template_id: 'offer_expired',
            payload: { offer_id: o.id, listing_id: o.listing_id } as Prisma.InputJsonValue,
            title: 'Offer expired',
            body: `This offer expired after ${EXPIRE_AFTER_DAYS} days without a response.`,
            deep_link: `/offers/${o.id}`,
          }));
        }),
      });
    }
    return rows;
  });

  // ── Stage 2: remind the awaiting party before the offer ages out ───────────
  // Same atomicity: marking reminder_sent_at and sending the nudge must both land,
  // or a lost notification would be suppressed forever (marker already advanced).
  const reminded = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<SweptOffer[]>`
      UPDATE public.offers o
         SET reminder_sent_at = now()
        FROM public.listings l
       WHERE l.id = o.listing_id
         AND o.status IN ('awaiting_owner', 'awaiting_tenant')
         AND o.backup_queued_at IS NULL
         AND o.updated_at < ${reminderCutoff}
         AND o.updated_at >= ${expireCutoff}
         AND (o.reminder_sent_at IS NULL OR o.reminder_sent_at < o.updated_at)
      RETURNING o.id, o.status::text AS status, o.tenant_id, o.listing_id,
                coalesce(l.local_broker_id, l.owner_id) AS responder_id
    `;
    if (rows.length > 0) {
      await tx.inAppNotification.createMany({
        // Only the party whose turn it is: awaiting_owner → responder, else tenant.
        data: rows
          .map((o) => {
            const recipient_id = o.status === 'awaiting_owner' ? o.responder_id : o.tenant_id;
            return recipient_id
              ? {
                  recipient_id,
                  template_id: 'offer_reminder',
                  payload: { offer_id: o.id, listing_id: o.listing_id } as Prisma.InputJsonValue,
                  title: 'Offer awaiting your response',
                  body: `You have a pending offer that's been waiting ${REMINDER_AFTER_DAYS} days. Respond before it expires.`,
                  deep_link: `/offers/${o.id}`,
                }
              : null;
          })
          .filter((row): row is NonNullable<typeof row> => row !== null),
      });
    }
    return rows;
  });

  console.log(`[cron/offer-expiry] reminded=${reminded.length} expired=${expired.length}`);

  return { reminded: reminded.length, expired: expired.length };
}
