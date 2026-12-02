/**
 * `notifications` — template registry (v2 S3.3, spec `engagement.md` §5).
 *
 * Eight keys so far. The lister's side of a moderation decision (S3.3): `listing.approved`, `listing.rejected`, `listing.removed`.
 * The lister's side of a verification (S3.4): `verification.approved`, `.rejected`, `.revoked`, `.expiring` (T-30d, T-7d) and `.expired`.
 * Each is rendered in `en` or `am` from a variable bag that is validated first, so a caller that forgets the listing's title
 * fails in the job (and is retried and parked with the error) rather than sending "Your listing  is live".
 *
 * The registry is code today. S5.5 moves it to the `notification_templates` table (editable for wording only, variables still
 * validated); the keys, variable schemas and deep-link patterns below are what that table is seeded from, so nothing here is
 * renamed when it moves.
 *
 * Copy rules (spec §5, "professional message"): sentence case, no exclamation marks, no emoji, no all-caps; start with the fact
 * and end with the action; always name the listing and give a deep link. `templates.test.ts` pins the rules on every string, in
 * both languages. The Amharic is a draft for the native-speaker pass (`docs/nov_30/amharic_review.md`), not machine output.
 */

import { z } from 'zod';

import { REJECTION_REASONS } from '../listings/rules';
import { REJECTION_REASONS as VERIFICATION_REJECTION_REASONS, REVOCATION_REASONS } from '../identity/rules';

export const NOTIFICATION_LOCALES = ['en', 'am'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

export const LISTING_NOTIFICATION_KEYS = ['listing.approved', 'listing.rejected', 'listing.removed'] as const;
export const VERIFICATION_NOTIFICATION_KEYS = [
  'verification.approved',
  'verification.rejected',
  'verification.revoked',
  'verification.expiring',
  'verification.expired',
] as const;
export const NOTIFICATION_KEYS = [...LISTING_NOTIFICATION_KEYS, ...VERIFICATION_NOTIFICATION_KEYS] as const;
export type ListingNotificationKey = (typeof LISTING_NOTIFICATION_KEYS)[number];
export type VerificationNotificationKey = (typeof VERIFICATION_NOTIFICATION_KEYS)[number];
export type NotificationKey = (typeof NOTIFICATION_KEYS)[number];

export function isNotificationLocale(value: unknown): value is NotificationLocale {
  return value === 'en' || value === 'am';
}

// ---------------------------------------------------------------------------------------------
// Variables
// ---------------------------------------------------------------------------------------------

const title = z.string().trim().min(1).max(200);

const approvedVars = z.object({ listing_title: title });
const rejectedVars = z.object({
  listing_title: title,
  reason_code: z.enum(REJECTION_REASONS),
  note: z.string().trim().max(1000).nullish(),
});
const removedVars = z.object({ listing_title: title, reason: z.string().trim().min(1).max(1000) });

const VARS = {
  'listing.approved': approvedVars,
  'listing.rejected': rejectedVars,
  'listing.removed': removedVars,
} as const satisfies Record<ListingNotificationKey, z.ZodTypeAny>;

const docKind = z.enum(['identity', 'business_license']);
const VERIFICATION_VARS = {
  'verification.approved': z.object({ kind: docKind }),
  'verification.rejected': z.object({
    kind: docKind,
    reason_code: z.enum(VERIFICATION_REJECTION_REASONS),
    note: z.string().trim().max(1000).nullish(),
  }),
  'verification.revoked': z.object({
    kind: docKind,
    reason_code: z.enum(REVOCATION_REASONS),
    note: z.string().trim().max(1000).nullish(),
  }),
  'verification.expiring': z.object({ kind: docKind, days: z.number().int().min(0).max(60) }),
  'verification.expired': z.object({ kind: docKind }),
} as const satisfies Record<VerificationNotificationKey, z.ZodTypeAny>;

export type NotificationVars<K extends NotificationKey> = K extends ListingNotificationKey
  ? z.infer<(typeof VARS)[K]>
  : K extends VerificationNotificationKey
    ? z.infer<(typeof VERIFICATION_VARS)[K]>
    : never;

// ---------------------------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------------------------

/** Spec `listing-lifecycle.md` §2 reason codes, as the clause that follows "was not approved because". */
const REASON_CLAUSE: Record<NotificationLocale, Record<(typeof REJECTION_REASONS)[number], string>> = {
  en: {
    incomplete_info: 'some required information is missing',
    poor_photos: 'the photos do not meet our quality standards',
    duplicate: 'it duplicates another listing',
    misleading_price: 'the price does not match the property',
    prohibited_content: 'it contains content that is not allowed',
    wrong_category: 'it is in the wrong category',
    suspected_fraud: 'we could not confirm that it is genuine',
    other: 'of the moderator note below',
  },
  am: {
    incomplete_info: 'አስፈላጊ መረጃ ስለጎደለ',
    poor_photos: 'ፎቶዎቹ የጥራት መስፈርታችንን ስለማያሟሉ',
    duplicate: 'ከሌላ ዝርዝር ጋር ተመሳሳይ ስለሆነ',
    misleading_price: 'ዋጋው ከንብረቱ ጋር ስለማይጣጣም',
    prohibited_content: 'ያልተፈቀደ ይዘት ስላለው',
    wrong_category: 'በተሳሳተ ምድብ ውስጥ ስለሆነ',
    suspected_fraud: 'እውነተኛ መሆኑን ማረጋገጥ ስላልቻልን',
    other: 'ከዚህ በታች ባለው የገምጋሚው ማስታወሻ ምክንያት',
  },
};

export interface RenderedNotification {
  title: string;
  body: string;
  /** A mobile route (`/owner/<id>`); the clients drop one they do not know. */
  deep_link: string;
}

const COPY = {
  en: {
    'listing.approved': (v: NotificationVars<'listing.approved'>) => ({
      title: 'Your listing is live',
      body: `Your listing ${v.listing_title} was approved and is now live. Open it to check how it appears in search.`,
    }),
    'listing.rejected': (v: NotificationVars<'listing.rejected'>) => {
      const note = v.note?.trim();
      return {
        title: 'Your listing needs changes',
        body:
          `Your listing ${v.listing_title} was not approved because ${REASON_CLAUSE.en[v.reason_code]}.` +
          (note ? ` Moderator note: ${note}.` : '') +
          ' Edit the listing and submit it again.',
      };
    },
    'listing.removed': (v: NotificationVars<'listing.removed'>) => ({
      title: 'Your listing was removed',
      body: `Your listing ${v.listing_title} was removed by a moderator. Reason: ${stopped(v.reason)}. Review the reason before you post again.`,
    }),
  },
  am: {
    'listing.approved': (v: NotificationVars<'listing.approved'>) => ({
      title: 'ዝርዝርዎ ታትሟል',
      body: `ዝርዝርዎ ${v.listing_title} ጸድቆ አሁን ለእይታ ቀርቧል። በፍለጋ ውስጥ እንዴት እንደሚታይ ለማየት ይክፈቱት።`,
    }),
    'listing.rejected': (v: NotificationVars<'listing.rejected'>) => {
      const note = v.note?.trim();
      return {
        title: 'ዝርዝርዎ ማስተካከያ ይፈልጋል',
        body:
          `ዝርዝርዎ ${v.listing_title} ${REASON_CLAUSE.am[v.reason_code]} አልጸደቀም።` +
          (note ? ` የገምጋሚ ማስታወሻ፦ ${note}።` : '') +
          ' ዝርዝሩን አስተካክለው እንደገና ያቅርቡ።',
      };
    },
    'listing.removed': (v: NotificationVars<'listing.removed'>) => ({
      title: 'ዝርዝርዎ ተወግዷል',
      body: `ዝርዝርዎ ${v.listing_title} በገምጋሚ ተወግዷል። ምክንያት፦ ${stopped(v.reason)}። እንደገና ከማውጣትዎ በፊት ምክንያቱን ይመልከቱ።`,
    }),
  },
} as const;

/** Drop a trailing full stop (Latin or Ethiopic) so the template's own punctuation is not doubled. */
function stopped(text: string): string {
  return text.trim().replace(/[.።]+$/u, '');
}

/** Where the notice opens: the live listing for an approval, the lister's own copy of it to fix or read the rest. */
const DEEP_LINK: Record<ListingNotificationKey, (listingId: string) => string> = {
  'listing.approved': (id) => `/listing/${id}`,
  'listing.rejected': (id) => `/owner/${id}`,
  'listing.removed': (id) => `/owner/${id}`,
};

export function isNotificationKey(value: unknown): value is NotificationKey {
  return (NOTIFICATION_KEYS as readonly unknown[]).includes(value);
}

function isListingKey(value: string): value is ListingNotificationKey {
  return (LISTING_NOTIFICATION_KEYS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------------------------
// Verification copy (S3.4)
// ---------------------------------------------------------------------------------------------

type DocKind = z.infer<typeof docKind>;

/** The two trust badges, named exactly as D17 names them. "Verified" is allowed here: these ARE the trust badges. */
const BADGE_NAME: Record<NotificationLocale, Record<DocKind, string>> = {
  en: { identity: 'Verified Owner', business_license: 'Verified Agency' },
  am: { identity: 'የተረጋገጠ ባለቤት', business_license: 'የተረጋገጠ ኤጀንሲ' },
};

const DOC_NAME: Record<NotificationLocale, Record<DocKind, string>> = {
  en: { identity: 'ID check', business_license: 'business licence' },
  am: { identity: 'የመታወቂያ ማረጋገጫዎ', business_license: 'የንግድ ፈቃድ ማረጋገጫዎ' },
};

/** Where the badge shows, as the clause after "now shows on". */
const BADGE_PLACE: Record<NotificationLocale, Record<DocKind, string>> = {
  en: { identity: 'your profile and listings', business_license: 'your agency page and listings' },
  am: { identity: 'በመገለጫዎና በዝርዝሮችዎ ላይ', business_license: 'በኤጀንሲ ገጽዎና በዝርዝሮችዎ ላይ' },
};

const VERIFICATION_REJECTION_CLAUSE: Record<NotificationLocale, Record<(typeof VERIFICATION_REJECTION_REASONS)[number], string>> = {
  en: {
    unreadable: 'the document could not be read',
    document_mismatch: 'the document does not match the details you entered',
    name_mismatch: 'the name on the document does not match your account',
    expired_document: 'the document has expired',
    document_not_accepted: 'this type of document is not accepted',
    suspected_fraud: 'we could not confirm that the document is genuine',
    other: 'of the moderator note below',
  },
  am: {
    unreadable: 'ሰነዱ ሊነበብ ስላልቻለ',
    document_mismatch: 'ሰነዱ ካስገቡት ዝርዝር ጋር ስለማይጣጣም',
    name_mismatch: 'በሰነዱ ላይ ያለው ስም ከመለያዎ ስም ጋር ስለማይጣጣም',
    expired_document: 'ሰነዱ ጊዜው ስላለፈበት',
    document_not_accepted: 'የሰነዱ ዓይነት ተቀባይነት ስለሌለው',
    suspected_fraud: 'ሰነዱ እውነተኛ መሆኑን ማረጋገጥ ስላልቻልን',
    other: 'ከዚህ በታች ባለው የገምጋሚው ማስታወሻ ምክንያት',
  },
};

const REVOCATION_CLAUSE: Record<NotificationLocale, Record<(typeof REVOCATION_REASONS)[number], string>> = {
  en: {
    document_invalid: 'the document is no longer valid',
    suspected_fraud: 'we could not confirm that the document is genuine',
    licence_lapsed: 'the licence is no longer in force',
    details_changed: 'the details on your account no longer match the document',
    requested_by_user: 'you asked us to remove it',
    other: 'of the moderator note below',
  },
  am: {
    document_invalid: 'ሰነዱ ከእንግዲህ ተቀባይነት ስለሌለው',
    suspected_fraud: 'ሰነዱ እውነተኛ መሆኑን ማረጋገጥ ስላልቻልን',
    licence_lapsed: 'ፈቃዱ ከእንግዲህ ሥራ ላይ ስለሌለ',
    details_changed: 'የመለያዎ ዝርዝር ከሰነዱ ጋር ስለማይጣጣም',
    requested_by_user: 'እርስዎ እንዲወገድ ስለጠየቁ',
    other: 'ከዚህ በታች ባለው የገምጋሚው ማስታወሻ ምክንያት',
  },
};

const withNote = (locale: NotificationLocale, note: string | null | undefined): string => {
  const n = note?.trim();
  if (!n) return '';
  return locale === 'en' ? ` Moderator note: ${n}.` : ` የገምጋሚ ማስታወሻ፦ ${n}።`;
};

function verificationCopy(key: VerificationNotificationKey, locale: NotificationLocale, vars: Record<string, unknown>): { title: string; body: string } {
  const kind = vars.kind as DocKind;
  const badge = BADGE_NAME[locale][kind];
  const doc = DOC_NAME[locale][kind];
  const note = vars.note as string | null | undefined;
  if (locale === 'en') {
    switch (key) {
      case 'verification.approved':
        return {
          title: `Your ${doc} was approved`,
          body: `Your ${doc} was approved and the ${badge} badge now shows on ${BADGE_PLACE.en[kind]}. Open your profile to see it.`,
        };
      case 'verification.rejected':
        return {
          title: `Your ${doc} was not approved`,
          body:
            `Your ${doc} was not approved because ${VERIFICATION_REJECTION_CLAUSE.en[vars.reason_code as (typeof VERIFICATION_REJECTION_REASONS)[number]]}.` +
            withNote('en', note) +
            ' Check the details and submit it again.',
        };
      case 'verification.revoked':
        return {
          title: `Your ${badge} badge was removed`,
          body:
            `The ${badge} badge was removed from ${BADGE_PLACE.en[kind]} because ${REVOCATION_CLAUSE.en[vars.reason_code as (typeof REVOCATION_REASONS)[number]]}.` +
            withNote('en', note) +
            ' Your listings stay live. Submit a new document to earn the badge again.',
        };
      case 'verification.expiring': {
        const days = vars.days as number;
        const when = days <= 0 ? 'today' : days === 1 ? 'in 1 day' : `in ${days} days`;
        return {
          title: `Your ${badge} badge ends soon`,
          body: `The document behind your ${badge} badge expires ${when}. Submit the renewed document before then to keep the badge.`,
        };
      }
      case 'verification.expired':
        return {
          title: `Your ${badge} badge has ended`,
          body: `The document behind your ${badge} badge has expired, so the badge was removed. Your listings stay live. Submit the renewed document to earn it back.`,
        };
    }
  }
  switch (key) {
    case 'verification.approved':
      return {
        title: `${doc} ጸድቋል`,
        body: `${doc} ጸድቆ ${badge} ምልክት አሁን ${BADGE_PLACE.am[kind]} ይታያል። ለማየት መገለጫዎን ይክፈቱ።`,
      };
    case 'verification.rejected':
      return {
        title: `${doc} አልጸደቀም`,
        body:
          `${doc} ${VERIFICATION_REJECTION_CLAUSE.am[vars.reason_code as (typeof VERIFICATION_REJECTION_REASONS)[number]]} አልጸደቀም።` +
          withNote('am', note) +
          ' ዝርዝሮቹን ይመልከቱና እንደገና ያቅርቡ።',
      };
    case 'verification.revoked':
      return {
        title: `${badge} ምልክትዎ ተወግዷል`,
        body:
          `${badge} ምልክት ${REVOCATION_CLAUSE.am[vars.reason_code as (typeof REVOCATION_REASONS)[number]]} ተወግዷል።` +
          withNote('am', note) +
          ' ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት አዲስ ሰነድ ያቅርቡ።',
      };
    case 'verification.expiring': {
      const days = vars.days as number;
      const when = days <= 0 ? 'ዛሬ' : `በ${days} ቀን ውስጥ`;
      return {
        title: `${badge} ምልክትዎ ሊያበቃ ነው`,
        body: `ከ${badge} ምልክትዎ ጀርባ ያለው ሰነድ ${when} ጊዜው ያበቃል። ምልክቱን ለማቆየት የታደሰውን ሰነድ ከዚያ በፊት ያቅርቡ።`,
      };
    }
    case 'verification.expired':
      return {
        title: `${badge} ምልክትዎ አብቅቷል`,
        body: `ከ${badge} ምልክትዎ ጀርባ ያለው ሰነድ ጊዜው ስላለፈ ምልክቱ ተወግዷል። ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት የታደሰውን ሰነድ ያቅርቡ።`,
      };
  }
}

/** Every verification notice opens the lister's verification screen (S3.6 on mobile, S3.5 on web); a client drops a link it does not know. */
export const VERIFICATION_DEEP_LINK = '/account/verification';

/**
 * Render a template. Throws a `ZodError` when the variables do not fit the key's schema, and for a key that is not registered
 * (a job written by a newer build than the worker), so the drain retries instead of dropping the notice. `entityId` is the
 * listing for a `listing.*` key (it makes the deep link) and the verification for a `verification.*` key (it makes none).
 */
export function renderNotification(
  key: string,
  locale: NotificationLocale,
  vars: unknown,
  entityId: string,
): RenderedNotification {
  if (!isNotificationKey(key)) throw new Error(`notifications: no template for ${key}`);
  if (!isListingKey(key)) {
    const parsed = VERIFICATION_VARS[key].parse(vars) as Record<string, unknown>;
    return { ...verificationCopy(key, locale, parsed), deep_link: VERIFICATION_DEEP_LINK };
  }
  const parsed = VARS[key].parse(vars);
  // One call per key: the union of three differently-typed builders cannot be called through an index.
  const copy =
    key === 'listing.approved'
      ? COPY[locale][key](parsed as NotificationVars<'listing.approved'>)
      : key === 'listing.rejected'
        ? COPY[locale][key](parsed as NotificationVars<'listing.rejected'>)
        : COPY[locale][key](parsed as NotificationVars<'listing.removed'>);
  return { ...copy, deep_link: DEEP_LINK[key](entityId) };
}
