import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The copy guideline lint (S6.5, spec engagement §5 and decision D17), run on the portal catalog in both languages.
 *
 *   1. No exclamation mark and no emoji in a notification namespace (`notificationsCenter.*`, `notificationPrefs.*`).
 *   2. "Verified" belongs to the trust badges. Outside `badges.trust.*` the English word `verified` / `unverified` may
 *      appear only on a key listed in VERIFIED_OK, with the reason. A new line of copy that says "verified" therefore
 *      fails here until somebody decides it is a statement about a document a moderator checked, or about a phone number
 *      confirmed with a code, and writes that down.
 *   3. The Amharic word for it (የተረጋገጠ, ተረጋግጧል, ...) may appear only where the English line says "verif...",
 *      "confirm..." or "check..." (Amharic has one root for all three, as in a viewing, a payment or a document), or
 *      under `badges.trust.*`. A status badge, a plan or a boost that picks it up fails.
 *
 * Packages/api's `catalog.test.ts` runs rule 1 on the notification templates themselves.
 */

const ROOT = resolve(__dirname, '../../..');
type Tree = { [k: string]: string | Tree };

const read = (locale: string): Tree => JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8'));

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix + k;
    if (typeof v === 'string') out[key] = v;
    else Object.assign(out, flatten(v, `${key}.`));
  }
  return out;
}

const en = flatten(read('en'));
const am = flatten(read('am'));

const NOTICE_NAMESPACE = /^notification/;
const EMOJI = /\p{Extended_Pictographic}/u;
const EXCLAMATION = /[!！፧]/u;
const EN_VERIFIED = /\b(un)?verified\b/i;
const AM_VERIFIED = /ያልተረጋገጠ|የተረጋገጠ|ተረጋገጠ|ተረጋግጧል|ተረጋግጦ|ተረጋግጠ/;

/** Every key outside `badges.trust.*` whose English says "verified", and what it says it of. */
const VERIFIED_OK: Record<string, string> = {
  'home.statsVerifiedListings': 'listers who carry a trust badge',
  'home.ownerBandBody': 'names the two trust badges',
  'home.badgesSubtitle': 'says a plan or boost never buys one',
  'listingContact.revealNote': 'a phone confirmed with a code',
  'account.identityUnverified': 'the lister has no approved ID',
  'phoneVerify.verified': 'a phone confirmed with a code',
  'phoneVerify.same': 'a phone confirmed with a code',
  'company.faq2a': 'explains the badges',
  'company.terms.feesBody': 'says a plan or boost never buys one',
  'company.aboutVerifyPublishBody': 'a lister whose ID or licence was checked',
  'badges.explain.trustBody': 'the badge explainer',
  'dashboard.account.verifyTitle': 'the call to submit an ID',
  'dashboard.account.verifyBodyOwner': 'a lister with an approved ID',
  'verification.phoneVerified': 'a phone confirmed with a code',
  'verification.phoneNot': 'a phone not yet confirmed',
  'verification.badge.identity': 'names the Verified Owner badge',
  'verification.badge.business_license': 'names the Verified Agency badge',
  'verification.status.approved': 'the status of a document a moderator approved',
  'verification.needContact': 'a phone or email confirmed with a code',
  'verification.failure.already_verified': 'a document a moderator already approved',
  'dashboard.account.verifyBodyAgency': 'a lister with an approved licence',
  'wizard.review.submitHint': 'a lister with an approved document',
  'wizard.review.phoneBody': 'a phone confirmed with a code',
  'agencyForm.licenceBody': 'the Verified Agency badge',
  'notificationPrefs.categories.security.hint': 'the trust badges, in the security category',
  'agencies.subtitle': 'the Verified Agency badge',
  'help.pages.posting.sections.3.body': 'a lister with an approved document',
  'help.pages.payments.sections.0.items.1': 'says a boost adds none',
  'help.pages.safety.sections.3.body': 'the two trust badges',
  'help.pages.badges.intro': 'the badge explainer',
  'help.pages.badges.sections.1.body': 'how to ask for the two trust badges',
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

  it('no status badge, plan, boost or price line says verified, in either language', () => {
    const bad = Object.entries({ ...en, ...Object.fromEntries(Object.entries(am).map(([k, v]) => [`am:${k}`, v])) })
      .filter(([k, v]) => /^(am:)?badges\.status\./.test(k) && (EN_VERIFIED.test(v) || AM_VERIFIED.test(v)))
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
