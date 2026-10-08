import { describe, expect, it } from '@jest/globals';

import {
  canWithdrawOffer,
  isMyTurn,
  isOfferClosed,
  isOfferOpen,
  needsDraftConfirmation,
  offerStatusMeta,
  splitStatusClasses,
} from '@/lib/offer-status';
import type { OfferState } from '@/types/offer';

const STATES: OfferState[] = [
  'draft',
  'submitted',
  'countered',
  'accepted',
  'rejected',
  'withdrawn',
  'expired',
  'fell_through',
];

describe('whose turn it is', () => {
  it('submitted waits on the owner, countered on the customer — the server rule', () => {
    expect(isMyTurn('submitted', 'owner')).toBe(true);
    expect(isMyTurn('submitted', 'tenant')).toBe(false);
    expect(isMyTurn('countered', 'tenant')).toBe(true);
    expect(isMyTurn('countered', 'owner')).toBe(false);
  });

  it('nobody has a turn in a draft or a terminal state', () => {
    for (const s of ['draft', 'accepted', 'rejected', 'withdrawn', 'expired', 'fell_through'] as const) {
      expect(isMyTurn(s, 'tenant')).toBe(false);
      expect(isMyTurn(s, 'owner')).toBe(false);
    }
  });

  it('only the customer confirms a draft', () => {
    expect(needsDraftConfirmation('draft', 'tenant')).toBe(true);
    expect(needsDraftConfirmation('draft', 'owner')).toBe(false);
    expect(needsDraftConfirmation('submitted', 'tenant')).toBe(false);
  });

  it('the customer can withdraw only an offer the owner has not answered', () => {
    expect(canWithdrawOffer('submitted', 'tenant')).toBe(true);
    expect(canWithdrawOffer('countered', 'tenant')).toBe(false);
    expect(canWithdrawOffer('submitted', 'owner')).toBe(false);
  });
});

describe('open vs closed', () => {
  it('draft, submitted and countered are open; everything else is closed (accepted included)', () => {
    expect(STATES.filter(isOfferOpen)).toEqual(['draft', 'submitted', 'countered']);
    expect(STATES.filter(isOfferClosed)).toEqual(['accepted', 'rejected', 'withdrawn', 'expired', 'fell_through']);
  });
});

describe('offerStatusMeta', () => {
  const label = (...a: Parameters<typeof offerStatusMeta>) => offerStatusMeta(...a).label;

  it('gives the customer an actionable label in their own turn', () => {
    expect(label('countered', false, null, 'tenant')).toBe('Your turn');
    expect(label('draft', false, null, 'tenant')).toBe('Confirm offer');
  });

  it('says the owner has it while the owner owes a reply', () => {
    expect(label('submitted', false, null, 'tenant')).toBe('With owner');
  });

  it('reads a ghosted offer as GezaLink following up, not as a stuck one', () => {
    expect(label('submitted', true, null, 'tenant')).toBe("We're following up");
    expect(label('countered', true, null, 'owner')).toBe('Awaiting tenant');
  });

  it('a ghost flag never hides an action the viewer owes', () => {
    expect(label('countered', true, null, 'tenant')).toBe('Your turn');
    expect(label('submitted', true, null, 'owner')).toBe('Action needed');
  });

  it('shows the owner a draft as a plain draft', () => {
    expect(label('draft', false, null, 'owner')).toBe('Draft');
  });

  it('separates a rejection of the terms from an offer that merely closed', () => {
    expect(label('rejected', false, 'rejected_by_property', 'tenant')).toBe('Declined');
    expect(label('rejected', false, 'rejected_by_customer', 'tenant')).toBe('Declined');
    expect(label('rejected', false, 'competing_offer_won', 'tenant')).toBe('Closed');
    expect(label('rejected', false, 'listing_unavailable', 'tenant')).toBe('Closed');
    expect(label('rejected', false, 'requirement_closed', 'tenant')).toBe('Closed');
  });

  it('labels every terminal state', () => {
    expect(label('accepted', false, null, 'tenant')).toBe('Accepted');
    expect(label('withdrawn', false, 'customer_withdrew', 'tenant')).toBe('Withdrawn');
    expect(label('expired', false, 'ttl_elapsed', 'tenant')).toBe('Expired');
    expect(label('fell_through', false, null, 'tenant')).toBe('Fell through');
  });

  it('never throws on a state this build does not know', () => {
    expect(label('someday' as OfferState, false, null, 'tenant')).toBe('Offer');
  });

  it('returns a pill background and text classes that splitStatusClasses separates', () => {
    const { pill, text } = splitStatusClasses(offerStatusMeta('accepted', false, null, 'tenant').className);
    expect(pill).toBe('bg-brand-primary');
    expect(text).toBe('text-white');
  });
});
