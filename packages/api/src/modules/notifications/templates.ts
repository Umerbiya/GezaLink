/**
 * `notifications` — template registry (v2 S3.3, spec `engagement.md` §5).
 *
 * Three keys so far, the lister's side of a moderation decision: `listing.approved`, `listing.rejected`, `listing.removed`.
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

export const NOTIFICATION_LOCALES = ['en', 'am'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

export const LISTING_NOTIFICATION_KEYS = ['listing.approved', 'listing.rejected', 'listing.removed'] as const;
export type NotificationKey = (typeof LISTING_NOTIFICATION_KEYS)[number];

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
} as const satisfies Record<NotificationKey, z.ZodTypeAny>;

export type NotificationVars<K extends NotificationKey> = z.infer<(typeof VARS)[K]>;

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
const DEEP_LINK: Record<NotificationKey, (listingId: string) => string> = {
  'listing.approved': (id) => `/listing/${id}`,
  'listing.rejected': (id) => `/owner/${id}`,
  'listing.removed': (id) => `/owner/${id}`,
};

export function isNotificationKey(value: unknown): value is NotificationKey {
  return (LISTING_NOTIFICATION_KEYS as readonly unknown[]).includes(value);
}

/**
 * Render a template. Throws a `ZodError` when the variables do not fit the key's schema, and for a key that is not registered
 * (a job written by a newer build than the worker), so the drain retries instead of dropping the notice.
 */
export function renderNotification(
  key: string,
  locale: NotificationLocale,
  vars: unknown,
  listingId: string,
): RenderedNotification {
  if (!isNotificationKey(key)) throw new Error(`notifications: no template for ${key}`);
  const parsed = VARS[key].parse(vars);
  // One call per key: the union of three differently-typed builders cannot be called through an index.
  const copy =
    key === 'listing.approved'
      ? COPY[locale][key](parsed as NotificationVars<'listing.approved'>)
      : key === 'listing.rejected'
        ? COPY[locale][key](parsed as NotificationVars<'listing.rejected'>)
        : COPY[locale][key](parsed as NotificationVars<'listing.removed'>);
  return { ...copy, deep_link: DEEP_LINK[key](listingId) };
}
