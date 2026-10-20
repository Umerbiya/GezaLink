import 'server-only';
import { prisma, Prisma } from '@Gezalink/database';
import { dispatchNotification } from '../notifications';
import { createListerVerificationTask } from '../lister-verification-core';
import { exitGhostOffer } from '../domain/offers';
import { getSystemSettings } from '../system-settings';

// ============================================================================
// OFFER SLA GHOST LADDER CRON  (§4, Phase 5; rewritten for the workflow model, 2.7)
// ============================================================================
//
// Schedule: hourly (so the 12h/48h/5d transitions fire promptly).
//
// The single reconciled offer timer. Per-turn, driven by `offers.updated_at`
// (bumped on every round, so a counter resets the clock and flips direction). The
// turn is `status` — `submitted` is the PROPERTY side's, `countered` the
// CUSTOMER's — and a ghost is `ghost_at IS NOT NULL`, never a status:
//
//   0h    push + in-app — already sent by submit_offer / _apply_offer_response.
//   12h   Auto-SMS to the party whose turn it is (Stage 1). `reminder_sent_at`
//         is the once-per-turn idempotency marker (re-armed by any fresh round),
//         written via raw SQL so it does NOT bump the idle clock it measures.
//   48h   `ghost_at = now()` (Stage 2). The status does NOT change: the offer is
//         still `submitted` / `countered`, so whose turn it is stays unambiguous.
//         (The legacy `status` column reads `ghost` for as long as ghost_at is
//         set — `trg_offer_legacy_status` derives it; this job never writes it.)
//         The WAITING party is told "we're following up", the requirement's
//         advisor is told the offer has gone quiet, and when the unresponsive
//         party is the LISTER a Lister Verification Task tracks the chase.
//   exit  A ghost with ≥3 logged call attempts OR ≥5 days in ghost →
//         `_transition_offer(→expired, 'ghost_exit')` (Stage 3), through
//         `domain/offers.ts#exitGhostOffer` — the same function the third logged
//         dial calls, so the two exits cannot drift. The ≥3-attempts bound also
//         fires immediately from logGhostCallAttempt; this stage is the 5-day
//         backstop.
//   ttl   A live offer that SLA-suspension kept out of the ladder (a backup-queued
//         offer, §6) and that nothing has touched for OFFER_TTL_DAYS →
//         `_transition_offer(→expired, 'ttl_elapsed')`.
//
// **The requirement's status is never touched** — a dead offer is not a dead
// search. Drafts are skipped everywhere: a draft is between the customer and
// their advisor and has no property-side clock to run.
//
// Applies platform-wide (owner-direct offers included). Backup-queued offers
// (§6) have their SLA suspended and are skipped by stages 1–3.
//
// Each stage is its own transaction; the WHERE re-checks status so a party action
// landing mid-sweep is never clobbered. The property side resolves to
// coalesce(local_broker_id, owner_id), the same rule as respond_offer.
// ============================================================================

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// P4.5: the 12 h reminder, 48 h ghost, and the ghost-exit bounds are system settings
// (offer_reminder_hours, offer_ghost_hours, ghost_exit_calls, ghost_exit_days).
/** How long a SLA-suspended (backup-queued) live offer may sit untouched. */
export const OFFER_TTL_DAYS = 30;

export interface OfferSlaResult {
  smsed: number;
  ghosted: number;
  ghostExpired: number;
  ttlExpired: number;
}

interface SmsTarget {
  id: string;
  listing_title: string;
  recipient_phone: string | null;
}

interface GhostedRow {
  id: string;
  listing_id: string;
  requirement_id: string | null;
  status: 'submitted' | 'countered';
  listing_title: string;
  property_side: string;
  customer_side: string;
  advisor_id: string | null;
}

export async function runOfferSlaCron(): Promise<OfferSlaResult> {
  const now = Date.now();
  const cfg = await getSystemSettings();
  const GHOST_AFTER_H = cfg.offer_ghost_hours;
  const smsCutoff = new Date(now - cfg.offer_reminder_hours * HOUR_MS); // updated_at ≤ this ⇒ idle past the reminder
  const ghostCutoff = new Date(now - GHOST_AFTER_H * HOUR_MS); // updated_at ≤ this ⇒ idle past the ghost line
  const ghostExitCutoff = new Date(now - cfg.ghost_exit_days * DAY_MS);
  const ttlCutoff = new Date(now - OFFER_TTL_DAYS * DAY_MS);

  // ── Stage 1: 12h auto-SMS to the awaiting party ────────────────────────────
  // Window: idle ≥12h but <48h (before it ghosts), once per turn. The awaited
  // party's phone: the property side for `submitted`, the customer for `countered`.
  const smsTargets = await prisma.$queryRaw<SmsTarget[]>`
    SELECT o.id, l.title AS listing_title,
           CASE WHEN o.status = 'submitted'
                THEN rp.phone_number
                ELSE cp.phone_number END AS recipient_phone
      FROM public.offers o
      JOIN public.listings l ON l.id = o.listing_id
      LEFT JOIN public.profiles rp ON rp.id = coalesce(l.local_broker_id, l.owner_id)
      LEFT JOIN public.customers c ON c.id = o.customer_id
      LEFT JOIN public.profiles cp ON cp.id = c.profile_id
     WHERE o.status IN ('submitted', 'countered')
       AND o.ghost_at IS NULL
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
  // Stamp ghost_at on the idle turn. status is untouched; the legacy `status`
  // follows from the trigger. The WAITING party is the opposite of whose turn it
  // is: a `submitted` offer (the property side's move) leaves the CUSTOMER waiting.
  const ghosted = await prisma.$queryRaw<GhostedRow[]>`
    WITH hit AS (
      UPDATE public.offers o
         SET ghost_at = now()
        FROM public.listings l
       WHERE l.id = o.listing_id
         AND o.status IN ('submitted', 'countered')
         AND o.ghost_at IS NULL
         AND o.backup_queued_at IS NULL
         AND o.updated_at <= ${ghostCutoff}
      RETURNING o.id, o.listing_id, o.requirement_id, o.status, o.customer_id
    )
    SELECT h.id, h.listing_id, h.requirement_id, h.status::text AS status,
           l.title AS listing_title,
           coalesce(l.local_broker_id, l.owner_id)::text AS property_side,
           c.profile_id::text AS customer_side,
           r.current_advisor_id::text AS advisor_id
      FROM hit h
      JOIN public.listings l ON l.id = h.listing_id
      LEFT JOIN public.customers c ON c.id = h.customer_id
      LEFT JOIN public.property_requirements r ON r.id = h.requirement_id
  `;
  let ghostNotified = 0;
  for (const g of ghosted) {
    const propertyIsSilent = g.status === 'submitted';
    const waitingId = propertyIsSilent ? g.customer_side : g.property_side;
    await prisma.$transaction(async (tx) => {
      if (waitingId) {
        await tx.inAppNotification.create({
          data: {
            recipient_id: waitingId,
            template_id: 'offer_following_up',
            payload: { offer_id: g.id, listing_id: g.listing_id } as Prisma.InputJsonValue,
            title: 'We’re following up on your offer',
            body: `We’re following up with the other party on your offer for "${g.listing_title}". We’ll let you know as soon as we hear back.`,
            deep_link: `/offers/${g.id}`,
          },
        });
      }
      if (g.advisor_id && g.advisor_id !== waitingId) {
        await tx.inAppNotification.create({
          data: {
            recipient_id: g.advisor_id,
            template_id: 'offer_ghosted_advisor',
            payload: { offer_id: g.id, listing_id: g.listing_id, requirement_id: g.requirement_id } as Prisma.InputJsonValue,
            title: 'An offer has gone quiet',
            body: `Nobody has answered the offer on "${g.listing_title}" for ${GHOST_AFTER_H} hours.`,
            deep_link: `/offers/${g.id}`,
          },
        });
      }
      await tx.auditLog.create({
        data: {
          action: 'offer_ghosted',
          entity_type: 'offer',
          entity_id: g.id,
          actor_id: null,
          note: 'Offer turn idle ≥48h with no response — surfaced to the ghost queue.',
        },
      });

      // §3 Obj 4: when the unresponsive party is the LISTER, spawn a Lister
      // Verification Task so the lister-chase is tracked as its own job — not folded
      // into the offer's customer-conversion metrics. A silent customer is a customer
      // chase, not this.
      if (propertyIsSilent) {
        await createListerVerificationTask(tx, {
          listingId: g.listing_id,
          trigger: 'ghost_ladder',
          offerId: g.id,
          requirementId: g.requirement_id,
        });
      }
    });
    ghostNotified += 1;
  }

  // ── Stage 3: terminal ghost exit (≥5 days OR ≥3 attempts) → expired ─────────
  const ghostOffers = await prisma.offer.findMany({
    where: { status: { in: ['submitted', 'countered'] }, ghost_at: { not: null } },
    select: { id: true, ghost_at: true },
  });
  let ghostExpired = 0;
  for (const g of ghostOffers) {
    const attempts = await prisma.onBehalfAction.count({
      where: { offer_id: g.id, action_type: 'ghost_call_attempt' },
    });
    const timedOut = g.ghost_at ? g.ghost_at <= ghostExitCutoff : false;
    if (attempts < cfg.ghost_exit_calls && !timedOut) continue;

    try {
      const exited = await prisma.$transaction((tx) =>
        exitGhostOffer(tx, g.id, {
          actorId: null,
          why: timedOut ? `≥${cfg.ghost_exit_days} days` : `${attempts} call attempts`,
        }),
      );
      if (exited.expired) ghostExpired += 1;
    } catch (e) {
      // One offer that cannot exit (a concurrent resolution) must not strand the rest.
      console.error(`[cron/offer-sla] ghost exit failed for offer ${g.id}:`, e);
    }
  }

  // ── Stage 4: idle TTL for SLA-suspended offers → expired(ttl_elapsed) ──────
  // Only the offers the ladder never reaches: backup-queued ones. Anything else
  // went through ghost and exited above.
  const stale = await prisma.offer.findMany({
    where: {
      status: { in: ['submitted', 'countered'] },
      backup_queued_at: { not: null },
      updated_at: { lte: ttlCutoff },
    },
    select: { id: true },
  });
  let ttlExpired = 0;
  for (const s of stale) {
    try {
      await prisma.$executeRaw`
        SELECT public._transition_offer(${s.id}::uuid, 'expired'::"OfferStatus", NULL::uuid, 'ttl_elapsed'::"OfferCloseReason")`;
      ttlExpired += 1;
    } catch (e) {
      console.error(`[cron/offer-sla] ttl expiry failed for offer ${s.id}:`, e);
    }
  }

  console.log(
    `[cron/offer-sla] smsed=${smsed} ghosted=${ghostNotified} ghostExpired=${ghostExpired} ttlExpired=${ttlExpired}`,
  );
  return { smsed, ghosted: ghostNotified, ghostExpired, ttlExpired };
}
