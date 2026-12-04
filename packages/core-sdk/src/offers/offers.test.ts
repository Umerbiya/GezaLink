import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  isMyTurn,
  isOfferAmountInBand,
  OFFER_DEFAULT_COUNTER_CAP,
  OFFER_DEFAULT_RESPONSE_HOURS,
  OFFER_LIMITS,
  offerAmountBand,
  validateOfferDraft,
  type OfferDraft,
  type OfferDraftError,
} from './index';

const fixture = JSON.parse(readFileSync(join(__dirname, '../__fixtures__/offers.json'), 'utf8')) as {
  band: Array<{ price: number; min: number; max: number }>;
  inBand: Array<{ price: number; amount: number; ok: boolean }>;
  draft: Array<{ name: string; draft: OfferDraft; error: OfferDraftError | null }>;
};

describe('offer amount band (spec engagement §2: -50% .. +20%)', () => {
  it.each(fixture.band)('$price → $min .. $max', ({ price, min, max }) => {
    expect(offerAmountBand(price)).toEqual({ min, max });
  });
  it.each(fixture.inBand)('$amount on $price → $ok', ({ price, amount, ok }) => {
    expect(isOfferAmountInBand(price, amount)).toBe(ok);
  });
});

describe('offer draft validation', () => {
  it.each(fixture.draft.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(validateOfferDraft(c.draft)).toBe(c.error);
  });
  it('refuses a note over the limit', () => {
    const base: OfferDraft = { purpose: 'sale', price: 100, amount: 90, today: '2026-12-04' };
    expect(validateOfferDraft({ ...base, financingNote: 'x'.repeat(OFFER_LIMITS.financingNoteMax + 1) })).toBe('invalid_offer');
    expect(validateOfferDraft({ ...base, message: 'x'.repeat(OFFER_LIMITS.messageMax + 1) })).toBe('invalid_offer');
    expect(validateOfferDraft({ ...base, message: 'x'.repeat(OFFER_LIMITS.messageMax) })).toBeNull();
  });
});

describe('turns and defaults', () => {
  it('the side that did not make the last move holds the turn, and only while the offer is open', () => {
    expect(isMyTurn({ status: 'pending', lastActorId: 'seeker' }, 'lister')).toBe(true);
    expect(isMyTurn({ status: 'pending', lastActorId: 'seeker' }, 'seeker')).toBe(false);
    expect(isMyTurn({ status: 'countered', lastActorId: 'lister' }, 'seeker')).toBe(true);
    expect(isMyTurn({ status: 'accepted', lastActorId: 'lister' }, 'seeker')).toBe(false);
  });
  it('carries the spec defaults', () => {
    expect(OFFER_DEFAULT_COUNTER_CAP).toBe(3);
    expect(OFFER_DEFAULT_RESPONSE_HOURS).toBe(72);
  });
});
