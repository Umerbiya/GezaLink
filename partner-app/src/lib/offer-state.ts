import type { OfferBucket, OfferCloseReason, OfferState } from '@/types';

/**
 * How an offer's v2 `state` is presented to the broker, and what the broker may do with it —
 * one place, so the offers list, the thread and the deal entry points never disagree.
 *
 * The broker is always the property side (`'property'` in the RPCs). The turn follows from the
 * state alone, exactly as the server decides it in `_apply_offer_response`: `submitted` waits
 * on the property side, `countered` waits on the customer. "Ghost" is a flag on top of an open
 * state (`ghost_at`), never a state of its own, so a quiet offer keeps its turn.
 *
 * Dependency-free (types only) so it runs under `node --test`.
 */

export type OfferTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

/** A draft or a live negotiation — the offer can still change. */
export function isOfferOpen(state: OfferState): boolean {
  return state === 'draft' || state === 'submitted' || state === 'countered';
}

/** No further negotiation actions. `accepted` counts: it can only be reported as fallen through. */
export function isOfferClosed(state: OfferState): boolean {
  return !isOfferOpen(state);
}

/** Accepted, but another tenant signed first and holds the reserve (Tier-2 hard reserve). */
export function isBackupOffer(state: OfferState, backupQueuedAt: string | null): boolean {
  return state === 'accepted' && backupQueuedAt !== null;
}

/** The broker may accept / counter / decline right now. */
export function isMyTurn(state: OfferState): boolean {
  return state === 'submitted';
}

/**
 * The entry point for the agreement and the deal: an accepted offer that is not a backup. This
 * is what the server's `_agreement_capturers` / `close_broker_deal_v2` require
 * (`offer_not_accepted` otherwise).
 */
export function isDealReady(state: OfferState, backupQueuedAt: string | null): boolean {
  return state === 'accepted' && backupQueuedAt === null;
}

/** Filter tab an offer belongs to. `draft` never reaches the property side; it reads as pending. */
export function offerBucket(state: OfferState): OfferBucket {
  switch (state) {
    case 'draft':
    case 'submitted':
    case 'countered':
      return 'pending';
    case 'accepted':
      return 'accepted';
    case 'rejected':
    case 'withdrawn':
    case 'fell_through':
    case 'expired':
      return 'declined';
    default:
      // A state a newer server adds: file it with the closed offers rather than crash.
      return 'declined';
  }
}

/**
 * The offer closed without anyone rejecting the terms — another offer won, the listing went
 * away, or the requirement was closed. Presented as "Closed", not "Declined".
 */
export function closedWithoutRejection(reason: OfferCloseReason | null): boolean {
  return reason === 'competing_offer_won' || reason === 'listing_unavailable' || reason === 'requirement_closed';
}

export function offerStatusBadge(
  state: OfferState,
  ghost: boolean,
  closeReason: OfferCloseReason | null,
  backupQueuedAt: string | null,
): { label: string; tone: OfferTone } {
  if (isBackupOffer(state, backupQueuedAt)) {
    return { label: 'Backup — another offer is reserved', tone: 'info' };
  }
  switch (state) {
    case 'draft':
      // Never shown to the property side; defensive for a newer server.
      return { label: 'Draft', tone: 'neutral' };
    case 'submitted':
      return { label: 'Action needed', tone: 'warning' };
    case 'countered':
      return ghost ? { label: 'Following up', tone: 'warning' } : { label: 'Awaiting tenant', tone: 'neutral' };
    case 'accepted':
      return { label: 'Accepted', tone: 'success' };
    case 'rejected':
      return { label: closedWithoutRejection(closeReason) ? 'Closed' : 'Declined', tone: 'neutral' };
    case 'withdrawn':
      return { label: 'Withdrawn', tone: 'neutral' };
    case 'fell_through':
      return { label: 'Fell through', tone: 'neutral' };
    case 'expired':
      return { label: 'Expired', tone: 'neutral' };
    default:
      // A state this build does not know (a newer server): render something rather than crash.
      return { label: 'Offer', tone: 'neutral' };
  }
}

/** Inline "why the actions are gone" for a closed, non-accepted offer; null when nothing needs saying. */
export function closedNotice(state: OfferState, closeReason: OfferCloseReason | null): string | null {
  if (state === 'withdrawn') return 'The tenant withdrew this offer.';
  if (state !== 'rejected') return null;
  switch (closeReason) {
    case 'competing_offer_won':
      return 'This offer closed automatically — another offer on the listing was accepted.';
    case 'listing_unavailable':
      return 'This offer closed because the listing is no longer available.';
    case 'requirement_closed':
      return "This offer closed because the tenant's request was closed.";
    default:
      return 'This offer was declined — the negotiation is closed.';
  }
}
