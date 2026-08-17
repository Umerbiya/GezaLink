import 'server-only';
import { prisma, Prisma } from '@Gezalink/database';
import { dispatchNotification } from '../notifications';
import { createListerVerificationTask } from '../lister-verification-core';

// ============================================================================
// OFFER SLA GHOST LADDER CRON  (§4, Phase 5)
// ============================================================================
//
// Schedule: hourly (so the 12h/48h/5d transitions fire promptly).
//
// The single reconciled offer timer — replaces the retired 3d/7d idle-expiry
// windows. Per-turn, driven by `offers.updated_at` (bumped on every round, so a
// counter resets the clock and flips direction):
//
//   0h    push + in-app — already sent by submit_offer / respond_offer.
//   12h   Auto-SMS to the party whose turn it is (Stage 1). `reminder_sent_at`
//         is the once-per-turn idempotency marker (re-armed by any fresh round),
//         written via raw SQL so it does NOT bump the idle clock it measures.
//   48h   Turn → `ghost` (Stage 2). Non-terminal queue state: the WAITING party
//         (the counterpart of `awaiting_party`) sees "we're following up with
//         [other party]" — never silence, never a dead state. Call center works
//         it from the ghost queue (getGhostOfferQueue).
//   exit  A ghost offer with ≥3 logged call attempts OR ≥5 days in ghost →
//         terminal `expired` (Stage 3): the tenant is notified with the §5b
//         decline-recovery deep-link, and the listing is flagged for
//         re-verification (stale-inventory signal). The ≥3-attempts bound also
//         fires immediately from logGhostCallAttempt; this stage is the 5-day
//         backstop.
//
// Applies platform-wide (owner-direct offers included) — ghost is not
// advisor-scoped. Backup-queued offers (§6) have their SLA suspended and are
// skipped by every stage.
//
// Each stage is its own transaction; the WHERE re-checks status so a party action
// landing mid-sweep is never clobbered. The active (non-tenant) party resolves to
// coalesce(local_broker_id, owner_id), the same rule as respond_offer.
// ============================================================================

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SMS_AFTER_H = 12;
const GHOST_AFTER_H = 48;
const GHOST_EXIT_DAYS = 5;
const GHOST_EXIT_ATTEMPTS = 3;

export interface OfferSlaResult {
  smsed: number;
  ghosted: number;
  ghostExpired: number;
}

interface SmsTarget {
  id: string;
  listing_title: string;
  recipient_phone: string | null;
}

export async function runOfferSlaCron(): Promise<OfferSlaResult> {
  const now = Date.now();
  const smsCutoff = new Date(now - SMS_AFTER_H * HOUR_MS); // updated_at ≤ this ⇒ idle ≥12h
  const ghostCutoff = new Date(now - GHOST_AFTER_H * HOUR_MS); // updated_at ≤ this ⇒ idle ≥48h
  const ghostExitCutoff = new Date(now - GHOST_EXIT_DAYS * DAY_MS);

  // ── Stage 1: 12h auto-SMS to the awaiting party ────────────────────────────
  // Window: idle ≥12h but <48h (before it ghosts), once per turn. Select the
  // awaiting party's phone via the same coalesce(broker, owner)/tenant rule.
  const smsTargets = await prisma.$queryRaw<SmsTarget[]>`
    SELECT o.id, l.title AS listing_title,
           CASE WHEN o.status = 'awaiting_owner'
                THEN rp.phone_number
                ELSE tp.phone_number END AS recipient_phone
      FROM public.offers o
      JOIN public.listings l ON l.id = o.listing_id
      LEFT JOIN public.profiles rp ON rp.id = coalesce(l.local_broker_id, l.owner_id)
      LEFT JOIN public.profiles tp ON tp.id = o.tenant_id
     WHERE o.status IN ('awaiting_owner', 'awaiting_tenant')
       AND o.backup_queued_at IS NULL
       AND o.updated_at <= ${smsCutoff}
       AND o.updated_at > ${ghostCutoff}
       AND (o.reminder_sent_at IS NULL OR o.reminder_sent_at < o.updated_at)
  `;
  let smsed = 0;
  for (const t of smsTargets) {
    // Mark first (raw, no updated_at bump) so a send failure retries next run
    // rather than being suppressed — SMS is best-effort, the ghost stage is the
    // real backstop, so we never block the marker on a flaky provider.
    await prisma.$executeRaw`UPDATE public.offers SET reminder_sent_at = now() WHERE id = ${t.id}::uuid`;
    if (!t.recipient_phone) continue;
    try {
      await dispatchNotification({
        template: 'offer_sla_sms',
        channel: 'sms',
        recipient: t.recipient_phone,
        vars: { listing_title: t.listing_title },
        entity_type: 'offer',
        entity_id: t.id,
      });
      smsed += 1;
    } catch (e) {
      console.error(`[cron/offer-sla] SMS failed for offer ${t.id}:`, e);
    }
  }

  // ── Stage 2: 48h → ghost ───────────────────────────────────────────────────
  // Flip the idle turn to `ghost`, then tell the WAITING party "we're following
  // up" — never silence. The waiting party is the last actor (whoever made the
  // current standing offer/counter and is now awaiting the other side's reply);
  // `last_actor_role` survives the status flip, so direction is unambiguous.
  const ghostedIds = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE public.offers o
       SET status = 'ghost', ghost_at = now()
      FROM public.listings l
     WHERE l.id = o.listing_id
       AND o.status IN ('awaiting_owner', 'awaiting_tenant')
       AND o.backup_queued_at IS NULL
       AND o.updated_at <= ${ghostCutoff}
    RETURNING o.id
  `;
  let ghostNotified = 0;
  for (const { id } of ghostedIds) {
    const offer = await prisma.offer.findUnique({
      where: { id },
      select: {
        last_actor_role: true,
        listing_id: true,
        tenant: { select: { id: true } },
        listing: { select: { title: true, local_broker_id: true, owner_id: true } },
      },
    });
    if (!offer) continue;
    const waitingIsTenant = offer.last_actor_role === 'tenant';
    const recipientId = waitingIsTenant
      ? offer.tenant.id
      : (offer.listing.local_broker_id ?? offer.listing.owner_id);
    if (!recipientId) continue;
    await prisma.$transaction(async (tx) => {
      await tx.inAppNotification.create({
        data: {
          recipient_id: recipientId,
          template_id: 'offer_following_up',
          payload: { offer_id: id, listing_id: offer.listing_id } as Prisma.InputJsonValue,
          title: 'We’re following up on your offer',
          body: `We’re following up with the other party on your offer for "${offer.listing.title}". We’ll let you know as soon as we hear back.`,
          deep_link: `/offers/${id}`,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'offer_ghosted',
          entity_type: 'offer',
          entity_id: id,
          actor_id: null,
          note: 'Offer turn idle ≥48h with no response — surfaced to the call-center ghost queue.',
        },
      });

      // §3 Obj 4 (Phase 6): when the unresponsive party is the LISTER (the tenant
      // is waiting), spawn a Lister Verification Task so the lister-chase is tracked
      // as its own job — not folded into the offer's tenant-conversion metrics.
      // Owner-awaited ghosts (tenant unresponsive) are a tenant chase, not this.
      if (waitingIsTenant) {
        await createListerVerificationTask(tx, {
          listingId: offer.listing_id,
          trigger: 'ghost_ladder',
          offerId: id,
        });
      }
    });
    ghostNotified += 1;
  }

  // ── Stage 3: terminal ghost exit (≥5 days OR ≥3 attempts) → expired ─────────
  const ghostOffers = await prisma.offer.findMany({
    where: { status: 'ghost' },
    select: { id: true, tenant_id: true, listing_id: true, ghost_at: true },
  });
  let ghostExpired = 0;
  for (const g of ghostOffers) {
    const attempts = await prisma.callCenterOnBehalfAction.count({
      where: { offer_id: g.id, action_type: 'ghost_call_attempt' },
    });
    const timedOut = g.ghost_at ? g.ghost_at <= ghostExitCutoff : false;
    if (attempts < GHOST_EXIT_ATTEMPTS && !timedOut) continue;

    await prisma.$transaction(async (tx) => {
      // Re-check status under the write so a concurrent resolution wins.
      const updated = await tx.offer.updateMany({
        where: { id: g.id, status: 'ghost' },
        data: { status: 'expired' },
      });
      if (updated.count === 0) return;

      await tx.inAppNotification.create({
        data: {
          recipient_id: g.tenant_id,
          template_id: 'offer_ghost_expired',
          payload: { offer_id: g.id, listing_id: g.listing_id } as Prisma.InputJsonValue,
          title: 'Offer closed — send a new one',
          body: 'We couldn’t reach the other party on your offer. Send a new offer or explore similar listings.',
          deep_link: `/offers/${g.id}`,
        },
      });
      // Flag the listing as stale-inventory (unreachable lister) — idempotent.
      await tx.listing.updateMany({
        where: { id: g.listing_id, reverification_flagged_at: null },
        data: { reverification_flagged_at: new Date() },
      });
      await tx.auditLog.createMany({
        data: [
          {
            action: 'offer_ghost_expired',
            entity_type: 'offer',
            entity_id: g.id,
            actor_id: null,
            note: `Terminal ghost exit (${timedOut ? '≥5 days' : `${attempts} call attempts`}).`,
          },
          {
            action: 'listing_flagged_reverification',
            entity_type: 'listing',
            entity_id: g.listing_id,
            actor_id: null,
            note: 'Lister unreachable after ghost resolution — flagged for re-verification.',
          },
        ],
      });
      ghostExpired += 1;
    });
  }

  console.log(`[cron/offer-sla] smsed=${smsed} ghosted=${ghostNotified} ghostExpired=${ghostExpired}`);
  return { smsed, ghosted: ghostNotified, ghostExpired };
}
