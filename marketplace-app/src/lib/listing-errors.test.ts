import { CONTRACTS } from '@Gezalink/api-client';
import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import { errorCode, LISTING_ERROR_MESSAGES, listingErrorMessage } from '@/lib/listing-errors';

/** The contracts the lister screens call. A code any of them can answer needs copy, in both languages. */
const USED = [
  'listings.saveDraft', 'listings.update', 'listings.listMine', 'listings.getMine', 'listings.getChecks', 'listings.previewChecks',
  'listings.submit', 'listings.cancelSubmission', 'listings.pause', 'listings.resume', 'listings.close', 'listings.reopen',
  'listings.renew', 'listings.archive', 'listings.listMedia', 'listings.addMedia', 'listings.setMediaOrder',
  'listings.setPrimaryMedia', 'listings.deleteMedia', 'listings.requestVideo',
  'identity.listMyVerifications', 'identity.requestEvidenceUpload', 'identity.submitVerification',
  // the posting fee (S4.4)
  'listings.getSubmitPlan', 'billing.getPaymentInstructions', 'billing.requestReceiptUpload', 'billing.submitReceipt', 'billing.cancelOrder',
  // boosts (S4.5)
  'billing.getBoostPlan', 'billing.applyBoost', 'billing.buyBoost', 'billing.cancelBoost',
] as const;

// `invalid_input` is a bug in the app (a body the contract refuses) and `rate_limited` / `internal_error` are not the lister's
// doing: they get the generic line. Every other code a screen can meet is named.
const GENERIC = new Set(['invalid_input', 'rate_limited', 'internal_error']);

describe('lister error copy', () => {
  const codes: string[] = [...new Set(USED.flatMap((name): string[] => [...CONTRACTS[name].errors]))].filter((c) => !GENERIC.has(c)).sort();

  it('names every code the contracts it calls can answer', () => {
    expect(codes.filter((c) => !(c in LISTING_ERROR_MESSAGES))).toEqual([]);
  });

  it.each(codes)('%s has the same English in the map and the catalog, and an Amharic line', (code) => {
    const key = `listingError.${code}` as MessageKey;
    expect(messages.en[key]).toBe(LISTING_ERROR_MESSAGES[code]);
    expect(String(messages.am[key]).length).toBeGreaterThan(0);
  });

  it('holds no code that no contract can answer, except the sign-in one and the release-flag one', () => {
    const extra = Object.keys(LISTING_ERROR_MESSAGES).filter((c) => !codes.includes(c) && c !== 'unauthenticated' && c !== 'feature_disabled');
    expect(extra).toEqual([]);
  });

  it('feature_disabled (any paid action while its release flag is off) has the same English in the map and the catalog, and an Amharic line', () => {
    expect(messages.en['listingError.feature_disabled']).toBe(LISTING_ERROR_MESSAGES.feature_disabled);
    expect(String(messages.am['listingError.feature_disabled']).length).toBeGreaterThan(0);
  });
});

describe('listingErrorMessage', () => {
  const en = (key: MessageKey) => messages.en[key] as string;
  const am = (key: MessageKey) => (messages.am[key] ?? messages.en[key]) as string;

  it('reads the bare code of whatever was thrown', () => {
    expect(errorCode({ message: ' phone_not_verified ' })).toBe('phone_not_verified');
    expect(errorCode(new Error('invalid_price'))).toBe('invalid_price');
    expect(errorCode(null)).toBe('');
    expect(errorCode('nope')).toBe('');
  });

  it('answers in the language of the catalog', () => {
    expect(listingErrorMessage({ message: 'phone_not_verified' }, en)).toBe('Verify your phone number before you submit a listing.');
    expect(listingErrorMessage({ message: 'phone_not_verified' }, am)).toBe(messages.am['listingError.phone_not_verified']);
  });

  it('says so when the network failed, and falls back to one generic line for a code it does not know', () => {
    expect(listingErrorMessage({ message: 'network_error' }, en)).toBe(en('listingError.network_error'));
    expect(listingErrorMessage({ message: 'something_new' }, en)).toBe(en('listingError.generic'));
    expect(listingErrorMessage(undefined, en)).toBe(en('listingError.generic'));
  });
});
