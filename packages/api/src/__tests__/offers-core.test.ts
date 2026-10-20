import { describe, it, expect } from 'vitest';
import {
  OFFERS_PAGE_SIZE,
  OFFER_ERROR_MESSAGES,
  friendlyOfferError,
  isDecimalAmount,
  isOfferClosed,
  isOfferDraft,
  offerTurn,
  offerInputSchema,
  type OfferState,
} from '../public/offers-core';

describe('friendlyOfferError', () => {
  it('maps every known RPC RAISE code to its own copy', () => {
    for (const code of Object.keys(OFFER_ERROR_MESSAGES)) {
      expect(friendlyOfferError(code)).toBe(OFFER_ERROR_MESSAGES[code]);
    }
  });

  it('surfaces the counter-limit and turn-enforcement messages verbatim', () => {
    expect(friendlyOfferError('counter_limit_reached')).toMatch(/counter-offer limit/i);
    expect(friendlyOfferError('not_your_turn')).toMatch(/other party's turn/i);
    expect(friendlyOfferError('offer_too_low')).toMatch(/too low/i);
  });

  it('falls back to a generic message for unknown / empty codes', () => {
    const fallback = 'Something went wrong. Please try again.';
    expect(friendlyOfferError('some_unmapped_code')).toBe(fallback);
    expect(friendlyOfferError('')).toBe(fallback);
    expect(friendlyOfferError(null)).toBe(fallback);
    expect(friendlyOfferError(undefined)).toBe(fallback);
  });
});

describe('isDecimalAmount (no-float money guard)', () => {
  it('accepts unsigned integer and decimal strings', () => {
    for (const v of ['0', '45000', '45000.50', '1200000.00']) {
      expect(isDecimalAmount(v)).toBe(true);
    }
  });

  it('rejects signs, separators, exponents, and empty', () => {
    for (const v of ['-100', '+100', '45,000', '1e5', '', 'abc', '100.']) {
      expect(isDecimalAmount(v)).toBe(false);
    }
  });
});

describe('isOfferClosed (terminal-state guard)', () => {
  const terminal: OfferState[] = ['accepted', 'rejected', 'withdrawn', 'fell_through', 'expired'];
  const active: OfferState[] = ['draft', 'submitted', 'countered'];

  it('reports every closed state as closed', () => {
    for (const s of terminal) expect(isOfferClosed(s)).toBe(true);
  });

  it('reports a live negotiation as open', () => {
    for (const s of active) expect(isOfferClosed(s)).toBe(false);
  });
});

describe('offerInputSchema', () => {
  const base = {
    listingId: '00000000-0000-0000-0000-000000000001',
    amount: '45000',
    occupantCount: 2,
    moveInDate: '2026-09-01',
  };

  it('accepts a well-formed structured offer', () => {
    expect(offerInputSchema.safeParse(base).success).toBe(true);
  });

  it('accepts optional structured fields', () => {
    const res = offerInputSchema.safeParse({
      ...base,
      moveInEndDate: '2026-09-30',
      leaseDurationMonths: 12,
      occupantType: 'family',
      hasPets: true,
    });
    expect(res.success).toBe(true);
  });

  it('rejects a float-unsafe / malformed amount', () => {
    expect(offerInputSchema.safeParse({ ...base, amount: '45,000' }).success).toBe(false);
    expect(offerInputSchema.safeParse({ ...base, amount: '-1' }).success).toBe(false);
  });

  it('rejects a non-uuid listing id', () => {
    expect(offerInputSchema.safeParse({ ...base, listingId: 'not-a-uuid' }).success).toBe(false);
  });

  it('rejects zero / negative occupants', () => {
    expect(offerInputSchema.safeParse({ ...base, occupantCount: 0 }).success).toBe(false);
    expect(offerInputSchema.safeParse({ ...base, occupantCount: -2 }).success).toBe(false);
  });

  it('rejects a malformed move-in date', () => {
    expect(offerInputSchema.safeParse({ ...base, moveInDate: '09/01/2026' }).success).toBe(false);
  });

  it('rejects an unknown occupant type', () => {
    expect(offerInputSchema.safeParse({ ...base, occupantType: 'landlord' }).success).toBe(false);
  });
});

describe('constants', () => {
  it('keeps the keyset page size aligned with the mobile RPC default (20)', () => {
    expect(OFFERS_PAGE_SIZE).toBe(20);
  });
});

describe('draft vs counter (Phase 3.7)', () => {
  // The legacy `status` cannot tell these apart: both derive to `awaiting_tenant`.
  const draft = { state: 'draft' } as const;
  const counter = { state: 'countered' } as const;

  it('tells an advisor-prepared draft from an owner counter', () => {
    expect(isOfferDraft(draft)).toBe(true);
    expect(isOfferDraft(counter)).toBe(false);
    expect(isOfferDraft({ state: null })).toBe(false);
  });

  it('gives a draft and a counter to the customer, and a submitted offer to the property side', () => {
    expect(offerTurn(draft)).toBe('customer');
    expect(offerTurn(counter)).toBe('customer');
    expect(offerTurn({ state: 'submitted' })).toBe('property');
  });

  it('says nobody’s turn once an offer is over', () => {
    for (const state of ['accepted', 'rejected', 'withdrawn', 'expired', 'fell_through'] as const) {
      expect(offerTurn({ state })).toBeNull();
    }
  });

  it('maps the two draft RPC codes to copy rather than the generic error', () => {
    expect(friendlyOfferError('offer_draft_not_found')).not.toBe(friendlyOfferError('nope'));
    expect(friendlyOfferError('listing_not_available')).not.toBe(friendlyOfferError('nope'));
  });
});
