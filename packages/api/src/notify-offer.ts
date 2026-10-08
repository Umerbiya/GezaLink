/**
 * Offer counterparty push notification — the in-process replacement for
 * `supabase/functions/notify-offer`. Migration plan Phase 6.
 *
 * The portal's `public/offers.ts` used to reach this by invoking a Supabase Edge
 * Function server-to-server (`getSupabaseAdmin().functions.invoke('notify-offer', …)`)
 * — see phase-2-findings' note that this was "the one former `createClient()`
 * caller that is NOT an identity concern". Since the in-app notification row is
 * always written by the SQL RPC first, this is purely a best-effort Expo push
 * courtesy layer, so it becomes a plain in-process call rather than an HTTP hop.
 *
 * Not routed through `job_outbox`: the plan's disposition table says "enqueue…
 * so a slow SMS gateway can't slow offer submission", but this path sends no SMS
 * (Expo push only), and the caller (`offers.ts`) already fires it un-awaited
 * inside a try/catch — it cannot slow the response today, and job_outbox has no
 * drain scheduler until Phase 9 (`/internal/jobs/drain` is a pull endpoint with no
 * caller yet). Queueing this now would mean the push never fires until Phase 9
 * ships — a regression versus the Edge Function it replaces. Revisit once the
 * Phase 9 scheduler exists.
 *
 * No `'use server'`: this is a plain internal function, not a Server Action, and
 * it must stay importable from `apps/api` alongside `./push` and `./sms`.
 */
import { prisma } from '@Gezalink/database';

import { sendExpoPush } from './push';

function formatEtb(amount: unknown): string {
  if (amount == null) return '';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  return `${Math.round(n).toLocaleString('en-US')} ETB`;
}

/**
 * Push the counterparty (and, on a single-unit accept, every auto-declined
 * tenant) about the latest event on an offer. Never throws — callers already
 * treat this as best-effort, but the guarantee is made here too so a future
 * caller doesn't have to remember to wrap it.
 */
export async function notifyOfferParties(offerId: string): Promise<void> {
  try {
    const offer = await prisma.offer.findUnique({
      where: { id: offerId },
      select: {
        id: true,
        listing_id: true,
        current_amount: true,
        listing: { select: { owner_id: true, local_broker_id: true, title: true, is_single_unit: true } },
        customer: { select: { full_name: true, profile_id: true } },
      },
    });
    if (!offer) return;

    const lastEvent = await prisma.offerEvent.findFirst({
      where: { offer_id: offerId },
      orderBy: { created_at: 'desc' },
      select: { type: true, actor_role: true, amount: true },
    });

    const ownerId = offer.listing.owner_id;
    const brokerId = offer.listing.local_broker_id;
    // The non-tenant party is the managing broker on broker-managed listings,
    // else the owner — the same resolution respond_offer / get_offer_thread use.
    const responderId = brokerId ?? ownerId;
    const listingTitle = offer.listing.title ?? 'the property';
    const isSingleUnit = offer.listing.is_single_unit;
    const tenantName = offer.customer.full_name ?? 'A tenant';

    const actorRole = lastEvent?.actor_role ?? 'customer';
    const eventType = lastEvent?.type ?? 'offer';
    const amount = lastEvent?.amount ?? offer.current_amount;

    // A customer with no account has nobody to push to.
    const recipientId = actorRole === 'customer' ? responderId : offer.customer.profile_id;
    if (!recipientId) return;
    const actorLabel = actorRole === 'customer' ? tenantName : 'The owner';

    let title = 'Offer update';
    let body = '';
    switch (eventType) {
      case 'offer':
        title = 'New offer received';
        body = `${tenantName} offered ${formatEtb(amount)} on "${listingTitle}"`;
        break;
      case 'counter':
        title = 'New counter-offer';
        body = `${actorLabel} countered at ${formatEtb(amount)} on "${listingTitle}"`;
        break;
      case 'accept':
        title = 'Offer accepted';
        body = `${actorLabel} accepted your offer on "${listingTitle}"`;
        break;
      case 'decline':
        title = 'Offer declined';
        body = `${actorLabel} declined the offer on "${listingTitle}"`;
        break;
      case 'withdraw':
        title = 'Offer withdrawn';
        body = `${tenantName} withdrew their offer on "${listingTitle}"`;
        break;
      case 'fell_through':
        title = 'Arrangement fell through';
        body =
          `${actorLabel} reported the accepted offer on "${listingTitle}" fell through — ` +
          `not a rejection of your terms.`;
        break;
      default:
        body = `There's an update on your offer for "${listingTitle}"`;
    }

    await sendExpoPush(
      [recipientId],
      { title, body, data: { deepLink: `/offers/${offerId}`, template: `offer_${eventType}`, offer_id: offerId } },
      { category: 'deals' },
    );

    // Accepting on a single-unit listing closes out the competing offers — push
    // each auto-declined tenant so they learn the listing is gone.
    if (eventType === 'accept' && isSingleUnit) {
      const closed = await prisma.offer.findMany({
        where: { listing_id: offer.listing_id, status: 'rejected', close_reason: 'competing_offer_won', id: { not: offerId } },
        select: { id: true, customer: { select: { profile_id: true } } },
      });
      for (const row of closed) {
        if (!row.customer.profile_id) continue;
        await sendExpoPush(
          [row.customer.profile_id],
          {
            title: 'Offer closed',
            body: `"${listingTitle}" is no longer available — another offer was accepted.`,
            data: { deepLink: `/offers/${row.id}`, template: 'offer_auto_declined', offer_id: row.id },
          },
          { category: 'deals' },
        );
      }
    }
  } catch (e) {
    console.error('[notify-offer] failed', e);
  }
}
