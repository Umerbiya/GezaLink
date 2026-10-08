import { describe, expect, it } from 'vitest';

import { myOfferStatusPill, threadStatusPill } from './offer-status';

const base = { state: 'submitted', closeReason: null, ghost: false } as const;

describe('offer status pills', () => {
  it('shows an advisor draft as "confirm", not "your turn", unlike an owner counter', () => {
    const draft = { ...base, state: 'draft' } as const;
    const counter = { ...base, state: 'countered' } as const;
    expect(myOfferStatusPill(draft).labelKey).toBe('status.toConfirm');
    expect(myOfferStatusPill(counter).labelKey).toBe('status.yourTurn');
    expect(threadStatusPill(draft, false).labelKey).toBe('status.toConfirm');
  });

  it('says we are following up on a ghost, never that it is dead', () => {
    const ghost = { ...base, state: 'submitted', ghost: true } as const;
    expect(myOfferStatusPill(ghost).labelKey).toBe('status.followingUp');
    expect(threadStatusPill(ghost, false).labelKey).toBe('status.followingUp');
  });

  it('reads a closed offer by why it closed', () => {
    const rejected = { ...base, state: 'rejected' } as const;
    expect(myOfferStatusPill({ ...rejected, closeReason: 'rejected_by_property' }).labelKey).toBe('status.declined');
    expect(myOfferStatusPill({ ...rejected, closeReason: 'competing_offer_won' }).labelKey).toBe('status.closed');
    expect(myOfferStatusPill({ ...rejected, closeReason: 'listing_unavailable' }).labelKey).toBe('status.closed');
  });

  it('role-aware thread header: "your turn" only for the party whose move it is', () => {
    const submitted = { ...base, state: 'submitted' } as const;
    expect(threadStatusPill(submitted, true).labelKey).toBe('status.yourTurn');
    expect(threadStatusPill(submitted, false).labelKey).toBe('status.withTheOwner');
    expect(myOfferStatusPill(submitted).labelKey).toBe('status.withOwner');
  });

  it('reads accepted, withdrawn, fell through and expired by state', () => {
    for (const [state, key] of [
      ['accepted', 'status.accepted'],
      ['withdrawn', 'status.withdrawn'],
      ['fell_through', 'status.fellThrough'],
      ['expired', 'status.expired'],
    ] as const) {
      expect(myOfferStatusPill({ ...base, state }).labelKey).toBe(key);
    }
  });
});
