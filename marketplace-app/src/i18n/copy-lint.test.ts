import { describe, expect, it } from '@jest/globals';

import { messages } from '@/i18n/messages';

/**
 * The copy guideline lint (S6.5, spec engagement §5 and decision D17), run on the app catalog in both languages.
 * The portal runs the same rules on its own catalog (`apps/portal/components/marketplace/__guards__/copy-lint.test.ts`).
 *
 *   1. No exclamation mark and no emoji in a notification namespace (`notifPrefs.*`, `account.notification*`).
 *   2. "Verified" belongs to the trust badges. Outside `badges.trust.*` the English word may appear only on a key listed
 *      in VERIFIED_OK, with the reason.
 *   3. The Amharic word for it may appear only where the English line says "verif...", "confirm..." or "check...", or
 *      under `badges.trust.*`.
 */

const en = messages.en as Record<string, string>;
const am = messages.am as Record<string, string>;

const NOTICE_NAMESPACE = /^(notifPrefs\.|account\.notification|notification)/;
const EMOJI = /\p{Extended_Pictographic}/u;
const EXCLAMATION = /[!！፧]/u;
const EN_VERIFIED = /\b(un)?verified\b/i;
const AM_VERIFIED = /ያልተረጋገጠ|የተረጋገጠ|ተረጋገጠ|ተረጋግጧል|ተረጋግጦ|ተረጋግጠ/;

/** Every key outside `badges.trust.*` whose English says "verified", and what it says it of. */
const VERIFIED_OK: Record<string, string> = {
  'profile.phoneLocked': 'a sign-in number confirmed with a code',
  'profile.emailLocked': 'a sign-in email confirmed with a link',
  'wizard.review.submitHint': 'a lister with an approved document',
  'wizard.review.phoneBody': 'a phone confirmed with a code',
  'lister.gate.verifyTitle': 'the call to submit an ID',
  'lister.gate.verifyBodyOwner': 'a lister with an approved ID',
  'lister.gate.verifyBodyAgency': 'a lister with an approved licence',
  'phone.body': 'a phone confirmed with a code',
  'phone.done': 'a phone confirmed with a code',
  'filters.verifiedListers': 'names the Verified Owner and Verified Agency filter in a saved search',
  'verify.phoneVerified': 'a phone confirmed with a code',
  'verify.phoneNot': 'a phone not yet confirmed',
  'verify.badge.identity': 'names the Verified Owner badge',
  'verify.badge.business_license': 'names the Verified Agency badge',
  'verify.status.approved': 'the status of a document a moderator approved',
  'verify.needPhone': 'a phone confirmed with a code',
  'listingError.already_verified': 'a document a moderator approved',
  'notifPrefs.category.security.hint': 'the trust badges, in the security category',
  'onboarding.slide2.subtitle': 'names the two trust badges',
  'filters.verifiedOnly': 'the smart search filter on the two trust badges',
  'filters.verifiedOnlyHint': 'names the two trust badges',
};

describe('copy lint: notices', () => {
  for (const [locale, catalog] of [['en', en], ['am', am]] as const) {
    it(`${locale}: no exclamation mark and no emoji in a notification namespace`, () => {
      const bad = Object.entries(catalog)
        .filter(([k, v]) => NOTICE_NAMESPACE.test(k) && (EXCLAMATION.test(v) || EMOJI.test(v)))
        .map(([k, v]) => `${k}: ${v}`);
      expect(bad).toEqual([]);
    });
  }
});

describe('copy lint: "verified" belongs to the trust badges', () => {
  it('English: the word appears outside badges.trust.* only on a listed key', () => {
    const bad = Object.entries(en)
      .filter(([k, v]) => !k.startsWith('badges.trust.') && EN_VERIFIED.test(v) && !(k in VERIFIED_OK))
      .map(([k, v]) => `${k}: ${v}`);
    expect(bad).toEqual([]);
  });

  it('the allow-list holds no key that no longer says it', () => {
    const stale = Object.keys(VERIFIED_OK).filter((k) => !(k in en) || !EN_VERIFIED.test(en[k]));
    expect(stale).toEqual([]);
  });

  it('no status badge says verified, in either language', () => {
    const bad = [...Object.entries(en), ...Object.entries(am)]
      .filter(([k, v]) => k.startsWith('badges.status.') && (EN_VERIFIED.test(v) || AM_VERIFIED.test(v)))
      .map(([k, v]) => `${k}: ${v}`);
    expect(bad).toEqual([]);
  });

  it('Amharic: the word appears only where the English says verif..., confirm... or check..., or under badges.trust.*', () => {
    const bad = Object.entries(am)
      .filter(([k, v]) => !k.startsWith('badges.trust.') && AM_VERIFIED.test(v) && !/verif|confirm|check/i.test(en[k] ?? ''))
      .map(([k, v]) => `${k}: ${v}  (en: ${en[k]})`);
    expect(bad).toEqual([]);
  });

  it('Amharic: where the English says "verified" outside the trust badges, the key is on the same allow-list', () => {
    const bad = Object.entries(am)
      .filter(([k, v]) => !k.startsWith('badges.trust.') && AM_VERIFIED.test(v) && EN_VERIFIED.test(en[k] ?? '') && !(k in VERIFIED_OK))
      .map(([k]) => k);
    expect(bad).toEqual([]);
  });
});
