/**
 * `notifications` — the template catalog (v2 S3.3 to S5.5, spec `engagement.md` §5).
 *
 * Every notice the platform sends has a **key** (`listing.approved`, `order.confirmed`, `offer.countered`, ...), a **category** the person can
 * switch (`NOTIFICATION_CATEGORIES`), the **channels** it goes out on, a zod schema for its **variables**, and its **words**: a title and a
 * body per language with `{{placeholder}}` slots, plus an app route and a web path for the deep link.
 *
 * The words live in the `notification_templates` table (S5.5), editable by Admin for WORDING only. This file is what that table is seeded from
 * (`scripts/generate-notification-seed.ts` writes the block in the migration; `seed.test.ts` fails if it is stale), and what a send falls back to
 * if a row has been deleted. Nothing in a row can name a placeholder the key does not declare: the table's trigger refuses it, and so does the
 * renderer.
 *
 * A placeholder is either a validated variable (`{{listing_title}}`) or a **derived** value the code computes in the recipient's language from
 * the validated variables (`{{reason_clause}}`: "the photos do not meet our quality standards"; `{{when_phrase}}`: "in 3 days"). That is what
 * keeps plurals, reason codes and times out of the editable text: an editor changes the sentence, never the logic.
 *
 * Copy rules (spec §5, "professional message"): sentence case, no exclamation marks, no emoji, no all-caps; start with the fact and end with
 * the action; always name the listing and give a deep link. `templates.test.ts` pins the rules on every default string, in both languages, and
 * the database trigger pins the two a machine can check on every edit. The Amharic is a draft for the native-speaker pass
 * (`docs/nov_30/amharic_review.md`), not machine output.
 */

import { z } from 'zod';

import {
  NOTIFICATION_LOCALES,
  isNotificationChannelOf,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationLocale,
} from '@Gezalink/core-sdk/notifications';

import { ORDER_REJECTION_REASONS } from '../billing/rules';
import { REJECTION_REASONS } from '../listings/rules';
import { formatViewingWhen } from '../engagement/rules';
import { REJECTION_REASONS as VERIFICATION_REJECTION_REASONS, REVOCATION_REASONS } from '../identity/rules';

export { NOTIFICATION_LOCALES };
export type { NotificationChannel, NotificationLocale };

export const LISTING_NOTIFICATION_KEYS = ['listing.approved', 'listing.rejected', 'listing.removed', 'listing.slot_expiring'] as const;
export const ORDER_NOTIFICATION_KEYS = ['order.confirmed', 'order.rejected', 'order.refunded', 'order.expired', 'order.reminder'] as const;
export const VERIFICATION_NOTIFICATION_KEYS = [
  'verification.approved',
  'verification.rejected',
  'verification.revoked',
  'verification.expiring',
  'verification.expired',
] as const;
export const BOOST_NOTIFICATION_KEYS = ['boost.started', 'boost.ending', 'boost.cancelled'] as const;
export const SUBSCRIPTION_NOTIFICATION_KEYS = [
  'subscription.renewal_due',
  'subscription.past_due',
  'subscription.lapsed',
  'subscription.cancelled',
] as const;
/** The reminders a cron queues (S5.3). The state changes of a viewing are `VIEWING_EVENT_NOTIFICATION_KEYS`. */
export const VIEWING_NOTIFICATION_KEYS = ['viewing.reminder_24h', 'viewing.reminder_1h', 'viewing.outcome_due'] as const;
/** What a viewing card tells the other person (S5.3). One key per `viewing_events.kind`. */
export const VIEWING_EVENT_NOTIFICATION_KEYS = [
  'viewing.requested',
  'viewing.rescheduled',
  'viewing.confirmed',
  'viewing.declined',
  'viewing.cancelled',
  'viewing.completed',
  'viewing.no_show',
  'viewing.expired',
] as const;
/** What an offer card tells the other person (S5.2). One key per `offer_events.kind`. */
export const OFFER_NOTIFICATION_KEYS = [
  'offer.submitted',
  'offer.countered',
  'offer.accepted',
  'offer.declined',
  'offer.withdrawn',
  'offer.expired',
  'offer.rescinded',
] as const;
export const MESSAGE_NOTIFICATION_KEYS = ['message.new', 'message.digest'] as const;
export const SAVED_SEARCH_NOTIFICATION_KEYS = ['saved_search.alert'] as const;
/** What staff do to an account that the person is told about (S6.2): a suspension and its reversal. A removal of access sends none. */
export const ACCOUNT_NOTIFICATION_KEYS = ['account.suspended', 'account.reinstated'] as const;
/**
 * The person's own deletion (R3.1, dec-13). Told by email only, to the address the account had BEFORE it was scrubbed (the job carries it:
 * the row no longer does), so it is the one key sent to a deleted profile.
 */
export const ACCOUNT_DELETED_NOTIFICATION_KEYS = ['account.deleted'] as const;

export const NOTIFICATION_KEYS = [
  ...LISTING_NOTIFICATION_KEYS,
  ...VERIFICATION_NOTIFICATION_KEYS,
  ...ORDER_NOTIFICATION_KEYS,
  ...BOOST_NOTIFICATION_KEYS,
  ...SUBSCRIPTION_NOTIFICATION_KEYS,
  ...VIEWING_NOTIFICATION_KEYS,
  ...VIEWING_EVENT_NOTIFICATION_KEYS,
  ...OFFER_NOTIFICATION_KEYS,
  ...MESSAGE_NOTIFICATION_KEYS,
  ...SAVED_SEARCH_NOTIFICATION_KEYS,
  ...ACCOUNT_NOTIFICATION_KEYS,
  ...ACCOUNT_DELETED_NOTIFICATION_KEYS,
] as const;
export type ViewingNotificationKey = (typeof VIEWING_NOTIFICATION_KEYS)[number];
export type ViewingEventNotificationKey = (typeof VIEWING_EVENT_NOTIFICATION_KEYS)[number];
export type OfferNotificationKey = (typeof OFFER_NOTIFICATION_KEYS)[number];
export type SubscriptionNotificationKey = (typeof SUBSCRIPTION_NOTIFICATION_KEYS)[number];
export type BoostNotificationKey = (typeof BOOST_NOTIFICATION_KEYS)[number];
export type ListingNotificationKey = (typeof LISTING_NOTIFICATION_KEYS)[number];
export type OrderNotificationKey = (typeof ORDER_NOTIFICATION_KEYS)[number];
export type VerificationNotificationKey = (typeof VERIFICATION_NOTIFICATION_KEYS)[number];
export type NotificationKey = (typeof NOTIFICATION_KEYS)[number];

export function isNotificationLocale(value: unknown): value is NotificationLocale {
  return value === 'en' || value === 'am';
}

export function isNotificationKey(value: unknown): value is NotificationKey {
  return (NOTIFICATION_KEYS as readonly unknown[]).includes(value);
}

// ---------------------------------------------------------------------------------------------
// Variables
// ---------------------------------------------------------------------------------------------

const title = z.string().trim().min(1).max(200);
const person = z.string().trim().min(1).max(120);
const docKind = z.enum(['identity', 'business_license']);
const boostKind = z.enum(['premium', 'featured']);
// An order has no title of its own: `reference` is the six characters the buyer put in the transfer reason.
const reference = z.string().trim().min(1).max(40);
const startsAt = z.string().max(40);

const SCHEMAS = {
  'listing.approved': z.object({ listing_title: title }),
  'listing.rejected': z.object({ listing_title: title, reason_code: z.enum(REJECTION_REASONS), note: z.string().trim().max(1000).nullish() }),
  'listing.removed': z.object({ listing_title: title, reason: z.string().trim().min(1).max(1000) }),
  'listing.slot_expiring': z.object({ listing_title: title, days: z.number().int().min(0).max(30) }),

  'verification.approved': z.object({ kind: docKind }),
  'verification.rejected': z.object({ kind: docKind, reason_code: z.enum(VERIFICATION_REJECTION_REASONS), note: z.string().trim().max(1000).nullish() }),
  'verification.revoked': z.object({ kind: docKind, reason_code: z.enum(REVOCATION_REASONS), note: z.string().trim().max(1000).nullish() }),
  'verification.expiring': z.object({ kind: docKind, days: z.number().int().min(0).max(60) }),
  'verification.expired': z.object({ kind: docKind }),

  'order.confirmed': z.object({ reference }),
  'order.rejected': z.object({ reference, reason_code: z.string().trim().max(80).nullish() }),
  'order.refunded': z.object({ reference }),
  'order.expired': z.object({ reference }),
  'order.reminder': z.object({ reference, expires_at: z.string().max(40).nullish() }),

  // `kind` is the product, named in the copy; a Refresh is instant and never notified.
  'boost.started': z.object({ listing_title: title, kind: boostKind }),
  'boost.ending': z.object({ listing_title: title, kind: boostKind }),
  'boost.cancelled': z.object({ listing_title: title, kind: boostKind, days: z.number().int().min(0).max(365) }),

  // They name no plan: the plan page is one tap away and a name would need both languages in the variables.
  'subscription.renewal_due': z.object({ days: z.number().int().min(1).max(7) }),
  'subscription.past_due': z.object({ grace_days: z.number().int().min(1).max(30) }),
  'subscription.lapsed': z.object({ paused: z.number().int().min(0).max(100000) }),
  'subscription.cancelled': z.object({}),

  // `starts_at` is the confirmed start (ISO); the copy formats it for Addis Ababa.
  'viewing.reminder_24h': z.object({ listing_title: title, starts_at: startsAt }),
  'viewing.reminder_1h': z.object({ listing_title: title, starts_at: startsAt }),
  'viewing.outcome_due': z.object({ listing_title: title, starts_at: startsAt }),

  'viewing.requested': z.object({ sender_name: person, listing_title: title, starts_at: startsAt.nullish() }),
  'viewing.rescheduled': z.object({ sender_name: person, listing_title: title, starts_at: startsAt.nullish() }),
  'viewing.confirmed': z.object({ sender_name: person, listing_title: title, starts_at: startsAt.nullish() }),
  'viewing.declined': z.object({ sender_name: person, listing_title: title, starts_at: startsAt.nullish() }),
  'viewing.cancelled': z.object({ sender_name: person, listing_title: title, starts_at: startsAt.nullish() }),
  'viewing.completed': z.object({ sender_name: person, listing_title: title, starts_at: startsAt.nullish() }),
  'viewing.no_show': z.object({ sender_name: person, listing_title: title, starts_at: startsAt.nullish() }),
  'viewing.expired': z.object({ sender_name: person, listing_title: title, starts_at: startsAt.nullish() }),

  // `amount` is ETB: a number, or the decimal string an offer row carries.
  'offer.submitted': z.object({ sender_name: person, listing_title: title, amount: z.union([z.string().max(40), z.number()]).nullish() }),
  'offer.countered': z.object({ sender_name: person, listing_title: title, amount: z.union([z.string().max(40), z.number()]).nullish() }),
  'offer.accepted': z.object({ sender_name: person, listing_title: title, amount: z.union([z.string().max(40), z.number()]).nullish() }),
  'offer.declined': z.object({ sender_name: person, listing_title: title, amount: z.union([z.string().max(40), z.number()]).nullish() }),
  'offer.withdrawn': z.object({ sender_name: person, listing_title: title, amount: z.union([z.string().max(40), z.number()]).nullish() }),
  'offer.expired': z.object({ sender_name: person, listing_title: title, amount: z.union([z.string().max(40), z.number()]).nullish() }),
  'offer.rescinded': z.object({ sender_name: person, listing_title: title, amount: z.union([z.string().max(40), z.number()]).nullish() }),

  // A chat message's push: the preview is the sender's own words (a photo has none).
  'message.new': z.object({ sender_name: person, listing_title: title, preview: z.string().max(300), photo: z.boolean() }),
  'message.digest': z.object({
    total: z.number().int().min(1).max(100000),
    threads: z.array(z.object({ counterpart_name: person, listing_title: title, unread_count: z.number().int().min(1).max(100000) })).min(1).max(50),
  }),

  'saved_search.alert': z.object({ search_name: title, count: z.number().int().min(1).max(100000) }),

  // The staff member's written reason, as typed (at most 500 characters; the door refuses a longer one).
  'account.suspended': z.object({ reason: z.string().trim().min(1).max(500) }),
  'account.reinstated': z.object({}),
  // Nothing to fill: the notice says what the deletion did, which is the same for everyone.
  'account.deleted': z.object({}),
} as const satisfies Record<NotificationKey, z.ZodTypeAny>;

export type NotificationVars<K extends NotificationKey> = z.infer<(typeof SCHEMAS)[K]>;

/** The zod schema of a key's variables. */
export function notificationSchema(key: NotificationKey): z.ZodTypeAny {
  return SCHEMAS[key];
}

export interface RenderedNotification {
  title: string;
  body: string;
  /** A mobile route (`/owner/<id>`); the clients drop one they do not know. */
  deep_link: string;
}

/** Drop a trailing full stop (Latin or Ethiopic) so the template's own punctuation is not doubled. */
function stopped(text: string): string {
  return text.trim().replace(/[.።]+$/u, '');
}

type DocKind = z.infer<typeof docKind>;
type BoostProduct = z.infer<typeof boostKind>;

// ---------------------------------------------------------------------------------------------
// Clause tables (the reason codes and names that the derived placeholders pick from)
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

/** Spec monetization §2 reason codes, as the clause that follows "because". A code Finance typed freehand gets the general clause. */
const ORDER_REJECTION_CLAUSE: Record<NotificationLocale, Record<(typeof ORDER_REJECTION_REASONS)[number], string>> = {
  en: {
    amount_mismatch: 'the amount does not match the order total',
    reference_missing: 'the order reference is missing from the transfer',
    unreadable_receipt: 'the receipt could not be read',
    not_received: 'we did not receive the transfer',
    duplicate_receipt: 'the same receipt was already used',
    other: 'of a problem with the receipt',
  },
  am: {
    amount_mismatch: 'መጠኑ ከትዕዛዙ ጠቅላላ ድምር ጋር ስለማይመሳሰል',
    reference_missing: 'የትዕዛዙ ማጣቀሻ በዝውውሩ ላይ ስለሌለ',
    unreadable_receipt: 'ደረሰኙ ሊነበብ ስላልቻለ',
    not_received: 'ዝውውሩ ስላልደረሰን',
    duplicate_receipt: 'ተመሳሳይ ደረሰኝ ቀደም ብሎ ጥቅም ላይ ስለዋለ',
    other: 'በደረሰኙ ላይ ችግር ስላለ',
  },
};

/** The product's name as the lister bought it. A status name: never "verified" (D17). */
const BOOST_NAME: Record<NotificationLocale, Record<BoostProduct, string>> = {
  en: { premium: 'Premium', featured: 'Featured' },
  am: { premium: 'ፕሪሚየም', featured: 'ተመራጭ' },
};

/** Where the product puts the listing, as the clause after "now shows". */
const BOOST_PLACE: Record<NotificationLocale, Record<BoostProduct, string>> = {
  en: { premium: 'at the top of matching searches', featured: 'on the home page and in its city' },
  am: { premium: 'በሚመሳሰሉ ፍለጋዎች አናት ላይ', featured: 'በመነሻ ገጽና በከተማው ውስጥ' },
};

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

// ---------------------------------------------------------------------------------------------
// Derived placeholders
// ---------------------------------------------------------------------------------------------

type Vars = Record<string, unknown>;
type Derive = (v: Vars, locale: NotificationLocale) => Record<string, string>;

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** ` Moderator note: <note>.` (empty when there is none). */
const noteSentence = (locale: NotificationLocale, note: unknown): string => {
  const n = text(note).trim();
  if (!n) return '';
  return locale === 'en' ? ` Moderator note: ${n}.` : ` የገምጋሚ ማስታወሻ፦ ${n}።`;
};

/** "today", "in 1 day", "in 3 days" (the listing and the badge both end on a day count). */
const whenPhrase = (locale: NotificationLocale, days: number): string =>
  locale === 'en' ? (days <= 0 ? 'today' : days === 1 ? 'in 1 day' : `in ${days} days`) : days <= 0 ? 'ዛሬ' : `በ${days} ቀን ውስጥ`;

/** `12000` -> `12,000` (ETB, no decimals unless there are some); `null` when it is not a number. */
function formatBirr(amount: unknown): string | null {
  if (amount === null || amount === undefined || amount === '') return null;
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

const deriveListingRejected: Derive = (v, l) => ({
  reason_clause: (REASON_CLAUSE[l] as Record<string, string>)[text(v.reason_code)] ?? REASON_CLAUSE[l].other,
  note_sentence: noteSentence(l, v.note),
});

const deriveOrderRejected: Derive = (v, l) => {
  const code = text(v.reason_code).trim();
  return { reason_clause: (ORDER_REJECTION_CLAUSE[l] as Record<string, string>)[code] ?? ORDER_REJECTION_CLAUSE[l].other };
};

const deriveBoost: Derive = (v, l) => {
  const kind = v.kind as BoostProduct;
  const name = BOOST_NAME[l][kind];
  const days = num(v.days);
  const credit =
    l === 'en'
      ? days >= 3
        ? ` The ${days} days left were added to your account as a ${name} credit you can use on another listing.`
        : ' It had less than 3 days left, so nothing was credited.'
      : days >= 3
        ? ` የቀሩት ${days} ቀናት በሌላ ዝርዝር ላይ መጠቀም የሚችሉት የ${name} ክሬዲት ሆነው ወደ መለያዎ ተጨምረዋል።`
        : ' ከ3 ቀን በታች ስለቀረ ምንም ክሬዲት አልተጨመረም።';
  return { product: name, place: BOOST_PLACE[l][kind], credit_sentence: credit };
};

const deriveSubscription: Derive = (v, l) => {
  const days = num(v.days);
  const paused = num(v.paused);
  const headline =
    l === 'en' ? (days === 1 ? 'Your plan renews tomorrow' : `Your plan renews in ${days} days`) : days === 1 ? 'ዕቅድዎ ነገ ይታደሳል' : `ዕቅድዎ በ${days} ቀናት ውስጥ ይታደሳል`;
  const lapsed =
    l === 'en'
      ? paused > 0
        ? `${paused} of your listings were paused. Renew them with a posting fee, or start a plan again.`
        : 'Listings that no plan slot covers will expire. Start a plan again, or renew them with a posting fee.'
      : paused > 0
        ? `ከዝርዝሮችዎ ${paused} ታግደዋል። በዝርዝር ክፍያ ያድሷቸው፣ ወይም ዕቅድ እንደገና ይጀምሩ።`
        : 'በዕቅድ ቦታ ያልተሸፈኑ ዝርዝሮች ጊዜያቸው ያበቃል። ዕቅድ እንደገና ይጀምሩ፣ ወይም በዝርዝር ክፍያ ያድሷቸው።';
  return { headline, lapsed_detail: lapsed };
};

const deriveViewingReminder: Derive = (v, l) => ({ when: formatViewingWhen(text(v.starts_at), l) });

const verificationDerive = (key: VerificationNotificationKey): Derive => (v, l) => {
  const kind = v.kind as DocKind;
  const reason = text(v.reason_code);
  return {
    badge: BADGE_NAME[l][kind],
    doc: DOC_NAME[l][kind],
    place: BADGE_PLACE[l][kind],
    reason_clause:
      key === 'verification.rejected'
        ? ((VERIFICATION_REJECTION_CLAUSE[l] as Record<string, string>)[reason] ?? VERIFICATION_REJECTION_CLAUSE[l].other)
        : key === 'verification.revoked'
          ? ((REVOCATION_CLAUSE[l] as Record<string, string>)[reason] ?? REVOCATION_CLAUSE[l].other)
          : '',
    note_sentence: noteSentence(l, v.note),
    when_phrase: whenPhrase(l, num(v.days)),
  };
};

/** The amount and the time, as the clause that fits each language's sentence. */
const deriveOffer: Derive = (v, l) => {
  const birr = formatBirr(v.amount);
  return { amount_clause: birr ? (l === 'en' ? ` of ETB ${birr}` : `፦ ብር ${birr}`) : '' };
};

const deriveViewingEvent: Derive = (v, l) => {
  const when = text(v.starts_at) ? formatViewingWhen(text(v.starts_at), l) : '';
  return {
    from_when: when ? (l === 'en' ? `, from ${when}` : `፣ ከ${when}`) : '',
    for_when: when ? (l === 'en' ? ` for ${when}` : `፦ ${when}`) : '',
  };
};

const deriveMessage: Derive = (v, l) => {
  const raw = text(v.preview).replace(/\s+/g, ' ').trim();
  return { line: raw || (l === 'am' ? 'ፎቶ ልከዋል' : 'Sent a photo') };
};

const deriveDigest: Derive = (v, l) => {
  const total = num(v.total);
  const threads = (Array.isArray(v.threads) ? v.threads : []) as Array<{ counterpart_name: string; listing_title: string; unread_count: number }>;
  const line = (t: (typeof threads)[number]): string =>
    l === 'am'
      ? `- ${t.counterpart_name} ስለ ${t.listing_title}: ${t.unread_count} ያልተነበበ መልእክት`
      : `- ${t.counterpart_name} about ${t.listing_title}: ${t.unread_count} unread ${t.unread_count === 1 ? 'message' : 'messages'}`;
  return { messages_word: total === 1 ? 'message' : 'messages', thread_lines: threads.map(line).join('\n') };
};

const deriveSavedSearch: Derive = (v, l) => {
  const n = num(v.count);
  return { count_phrase: l === 'en' ? `${n} new propert${n === 1 ? 'y' : 'ies'}` : `${n} አዲስ ${n === 1 ? 'ንብረት' : 'ንብረቶች'}` };
};

const deriveSlotExpiring: Derive = (v, l) => {
  const days = num(v.days);
  return {
    headline: l === 'en' ? (days <= 1 ? 'Your listing ends tomorrow' : 'Your listing ends soon') : days <= 1 ? 'ዝርዝርዎ ነገ ያበቃል' : 'ዝርዝርዎ ሊያበቃ ነው',
    when_phrase: whenPhrase(l, days),
  };
};

// ---------------------------------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------------------------------

interface Copy {
  title: string;
  body: string;
}

interface KeyDef {
  category: NotificationCategory;
  /** The channels this key goes out on. Each must exist for the category (`NOTIFICATION_CHANNELS_OF`); a test pins it. */
  channels: readonly NotificationChannel[];
  /** The placeholders `derive` returns, besides the validated variables. */
  derived: readonly string[];
  derive?: Derive;
  /** The app route and the web path (the portal's, under the locale prefix). `{{entity_id}}` is the only slot. */
  link: string;
  web: string;
  copy: Record<NotificationLocale, Copy>;
}

const APP_ONLY = ['in_app', 'push'] as const;
const ALL_THREE = ['in_app', 'push', 'email'] as const;
const EMAIL_ONLY = ['email'] as const;

const OWN_LISTING_LINK = '/owner/{{entity_id}}';
const THREAD_LINK = '/inbox/{{entity_id}}';
const PERSON_TITLE = '{{sender_name}} · {{listing_title}}';

const offerDef = (en: string, am: string): KeyDef => ({
  category: 'offers',
  channels: ['push'],
  derived: ['amount_clause'],
  derive: deriveOffer,
  link: THREAD_LINK,
  web: THREAD_LINK,
  copy: { en: { title: PERSON_TITLE, body: en }, am: { title: PERSON_TITLE, body: am } },
});

const viewingEventDef = (en: string, am: string): KeyDef => ({
  category: 'viewings',
  channels: ['push'],
  derived: ['from_when', 'for_when'],
  derive: deriveViewingEvent,
  link: THREAD_LINK,
  web: THREAD_LINK,
  copy: { en: { title: PERSON_TITLE, body: en }, am: { title: PERSON_TITLE, body: am } },
});

const DEFS: Record<NotificationKey, KeyDef> = {
  // ---- the lister's listing (S3.3, S4.4) -----------------------------------------------------
  'listing.approved': {
    category: 'listing_status',
    channels: APP_ONLY,
    derived: [],
    link: '/listing/{{entity_id}}',
    web: '/listings/{{entity_id}}',
    copy: {
      en: { title: 'Your listing is live', body: 'Your listing {{listing_title}} was approved and is now live. Open it to check how it appears in search.' },
      am: { title: 'ዝርዝርዎ ታትሟል', body: 'ዝርዝርዎ {{listing_title}} ጸድቆ አሁን ለእይታ ቀርቧል። በፍለጋ ውስጥ እንዴት እንደሚታይ ለማየት ይክፈቱት።' },
    },
  },
  'listing.rejected': {
    category: 'listing_status',
    channels: ALL_THREE,
    derived: ['reason_clause', 'note_sentence'],
    derive: deriveListingRejected,
    link: OWN_LISTING_LINK,
    web: '/dashboard/listings/{{entity_id}}/edit',
    copy: {
      en: {
        title: 'Your listing needs changes',
        body: 'Your listing {{listing_title}} was not approved because {{reason_clause}}.{{note_sentence}} Edit the listing and submit it again.',
      },
      am: {
        title: 'ዝርዝርዎ ማስተካከያ ይፈልጋል',
        body: 'ዝርዝርዎ {{listing_title}} {{reason_clause}} አልጸደቀም።{{note_sentence}} ዝርዝሩን አስተካክለው እንደገና ያቅርቡ።',
      },
    },
  },
  'listing.removed': {
    category: 'listing_status',
    channels: ALL_THREE,
    derived: ['reason_text'],
    derive: (v) => ({ reason_text: stopped(text(v.reason)) }),
    link: OWN_LISTING_LINK,
    web: '/dashboard',
    copy: {
      en: {
        title: 'Your listing was removed',
        body: 'Your listing {{listing_title}} was removed by a moderator. Reason: {{reason_text}}. Review the reason before you post again.',
      },
      am: {
        title: 'ዝርዝርዎ ተወግዷል',
        body: 'ዝርዝርዎ {{listing_title}} በገምጋሚ ተወግዷል። ምክንያት፦ {{reason_text}}። እንደገና ከማውጣትዎ በፊት ምክንያቱን ይመልከቱ።',
      },
    },
  },
  'listing.slot_expiring': {
    category: 'listing_status',
    channels: APP_ONLY,
    derived: ['headline', 'when_phrase'],
    derive: deriveSlotExpiring,
    link: OWN_LISTING_LINK,
    web: '/dashboard',
    copy: {
      en: { title: '{{headline}}', body: 'Your listing {{listing_title}} ends {{when_phrase}}. Renew it to keep it visible in search.' },
      am: { title: '{{headline}}', body: 'ዝርዝርዎ {{listing_title}} {{when_phrase}} ያበቃል። በፍለጋ ውስጥ እንዲታይ ለማድረግ ያድሱት።' },
    },
  },

  // ---- the lister's verification (S3.4): a security notice, locked on -------------------------
  'verification.approved': {
    category: 'security',
    channels: ALL_THREE,
    derived: ['badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase'],
    derive: verificationDerive('verification.approved'),
    link: '/account/verification',
    web: '/account/profile',
    copy: {
      en: { title: 'Your {{doc}} was approved', body: 'Your {{doc}} was approved and the {{badge}} badge now shows on {{place}}. Open your profile to see it.' },
      am: { title: '{{doc}} ጸድቋል', body: '{{doc}} ጸድቆ {{badge}} ምልክት አሁን {{place}} ይታያል። ለማየት መገለጫዎን ይክፈቱ።' },
    },
  },
  'verification.rejected': {
    category: 'security',
    channels: ALL_THREE,
    derived: ['badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase'],
    derive: verificationDerive('verification.rejected'),
    link: '/account/verification',
    web: '/account/profile',
    copy: {
      en: {
        title: 'Your {{doc}} was not approved',
        body: 'Your {{doc}} was not approved because {{reason_clause}}.{{note_sentence}} Check the details and submit it again.',
      },
      am: { title: '{{doc}} አልጸደቀም', body: '{{doc}} {{reason_clause}} አልጸደቀም።{{note_sentence}} ዝርዝሮቹን ይመልከቱና እንደገና ያቅርቡ።' },
    },
  },
  'verification.revoked': {
    category: 'security',
    channels: ALL_THREE,
    derived: ['badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase'],
    derive: verificationDerive('verification.revoked'),
    link: '/account/verification',
    web: '/account/profile',
    copy: {
      en: {
        title: 'Your {{badge}} badge was removed',
        body: 'The {{badge}} badge was removed from {{place}} because {{reason_clause}}.{{note_sentence}} Your listings stay live. Submit a new document to earn the badge again.',
      },
      am: {
        title: '{{badge}} ምልክትዎ ተወግዷል',
        body: '{{badge}} ምልክት {{reason_clause}} ተወግዷል።{{note_sentence}} ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት አዲስ ሰነድ ያቅርቡ።',
      },
    },
  },
  'verification.expiring': {
    category: 'security',
    channels: ALL_THREE,
    derived: ['badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase'],
    derive: verificationDerive('verification.expiring'),
    link: '/account/verification',
    web: '/account/profile',
    copy: {
      en: {
        title: 'Your {{badge}} badge ends soon',
        body: 'The document behind your {{badge}} badge expires {{when_phrase}}. Submit the renewed document before then to keep the badge.',
      },
      am: {
        title: '{{badge}} ምልክትዎ ሊያበቃ ነው',
        body: 'ከ{{badge}} ምልክትዎ ጀርባ ያለው ሰነድ {{when_phrase}} ጊዜው ያበቃል። ምልክቱን ለማቆየት የታደሰውን ሰነድ ከዚያ በፊት ያቅርቡ።',
      },
    },
  },
  'verification.expired': {
    category: 'security',
    channels: ALL_THREE,
    derived: ['badge', 'doc', 'place', 'reason_clause', 'note_sentence', 'when_phrase'],
    derive: verificationDerive('verification.expired'),
    link: '/account/verification',
    web: '/account/profile',
    copy: {
      en: {
        title: 'Your {{badge}} badge has ended',
        body: 'The document behind your {{badge}} badge has expired, so the badge was removed. Your listings stay live. Submit the renewed document to earn it back.',
      },
      am: {
        title: '{{badge}} ምልክትዎ አብቅቷል',
        body: 'ከ{{badge}} ምልክትዎ ጀርባ ያለው ሰነድ ጊዜው ስላለፈ ምልክቱ ተወግዷል። ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት የታደሰውን ሰነድ ያቅርቡ።',
      },
    },
  },

  // ---- the buyer's payment (S4.4): a billing notice, locked on --------------------------------
  'order.confirmed': {
    category: 'billing',
    channels: ALL_THREE,
    derived: [],
    link: '/orders/{{entity_id}}',
    web: '/dashboard/orders/{{entity_id}}',
    copy: {
      en: { title: 'Payment confirmed', body: 'We confirmed your payment for order {{reference}}. What it covers is now ready to use. Open the order to see the details.' },
      am: { title: 'ክፍያዎ ተረጋግጧል', body: 'ለትዕዛዝ {{reference}} ያደረጉትን ክፍያ አረጋግጠናል። ክፍያው የሚሸፍነው አሁን ለአገልግሎት ዝግጁ ነው። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ።' },
    },
  },
  'order.rejected': {
    category: 'billing',
    channels: ALL_THREE,
    derived: ['reason_clause'],
    derive: deriveOrderRejected,
    link: '/orders/{{entity_id}}',
    web: '/dashboard/orders/{{entity_id}}',
    copy: {
      en: { title: 'Payment not accepted', body: 'We could not accept the receipt for order {{reference}} because {{reason_clause}}. Open the order and upload a new receipt.' },
      am: { title: 'ክፍያዎ አልተቀበልንም', body: 'ለትዕዛዝ {{reference}} የላኩትን ደረሰኝ {{reason_clause}} መቀበል አልቻልንም። ትዕዛዙን ከፍተው አዲስ ደረሰኝ ይጫኑ።' },
    },
  },
  'order.refunded': {
    category: 'billing',
    channels: ALL_THREE,
    derived: [],
    link: '/orders/{{entity_id}}',
    web: '/dashboard/orders/{{entity_id}}',
    copy: {
      en: { title: 'Order refunded', body: 'Order {{reference}} was refunded and anything you had not used yet was taken back. Open the order to see the details.' },
      am: { title: 'ትዕዛዝዎ ተመላሽ ተደርጓል', body: 'ትዕዛዝ {{reference}} ተመላሽ ተደርጓል፤ ያልተጠቀሙበት ሁሉ ተመልሷል። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ።' },
    },
  },
  'order.expired': {
    category: 'billing',
    channels: ALL_THREE,
    derived: [],
    link: '/orders/{{entity_id}}',
    web: '/dashboard/orders/{{entity_id}}',
    copy: {
      en: {
        title: 'Order expired',
        body: 'Order {{reference}} expired because we did not receive a payment in time. A listing that was waiting on it is a draft again. Open your listings to start again.',
      },
      am: {
        title: 'ትዕዛዝዎ ጊዜው አልፎበታል',
        body: 'ክፍያ በጊዜው ስላልደረሰን ትዕዛዝ {{reference}} ጊዜው አልፎበታል። በትዕዛዙ ላይ ይጠባበቅ የነበረ ዝርዝር ወደ ረቂቅ ተመልሷል። እንደገና ለመጀመር ዝርዝሮችዎን ይክፈቱ።',
      },
    },
  },
  'order.reminder': {
    category: 'billing',
    channels: ALL_THREE,
    derived: [],
    link: '/orders/{{entity_id}}',
    web: '/dashboard/orders/{{entity_id}}',
    copy: {
      en: { title: 'Your order expires soon', body: 'Order {{reference}} expires in less than 24 hours. Pay and upload your receipt before then, or the order will be cancelled.' },
      am: { title: 'ትዕዛዝዎ ሊያበቃ ነው', body: 'ትዕዛዝ {{reference}} ከ24 ሰዓት በታች ጊዜ ውስጥ ያበቃል። ከዚያ በፊት ከፍለው ደረሰኝዎን ይጫኑ፤ አለበለዚያ ትዕዛዙ ይሰረዛል።' },
    },
  },

  // ---- boosts (S4.5) -----------------------------------------------------------------------------
  'boost.started': {
    category: 'listing_status',
    channels: APP_ONLY,
    derived: ['product', 'place', 'credit_sentence'],
    derive: deriveBoost,
    link: OWN_LISTING_LINK,
    web: '/dashboard',
    copy: {
      en: { title: 'Your {{product}} boost is live', body: 'The {{product}} boost for {{listing_title}} has started. The listing now shows {{place}}.' },
      am: { title: 'የ{{product}} ማስተዋወቂያዎ ተጀምሯል', body: 'ለ{{listing_title}} የ{{product}} ማስተዋወቂያ ተጀምሯል። ዝርዝሩ አሁን {{place}} ይታያል።' },
    },
  },
  'boost.ending': {
    category: 'listing_status',
    channels: APP_ONLY,
    derived: ['product', 'place', 'credit_sentence'],
    derive: deriveBoost,
    link: OWN_LISTING_LINK,
    web: '/dashboard',
    copy: {
      en: {
        title: 'Your {{product}} boost ends tomorrow',
        body: 'The {{product}} boost for {{listing_title}} ends within a day. Open the listing to boost it again if you want it to keep its place.',
      },
      am: {
        title: 'የ{{product}} ማስተዋወቂያዎ ነገ ያበቃል',
        body: 'ለ{{listing_title}} የ{{product}} ማስተዋወቂያ በአንድ ቀን ውስጥ ያበቃል። ቦታውን ማቆየት ከፈለጉ ዝርዝሩን ከፍተው እንደገና ያስተዋውቁት።',
      },
    },
  },
  'boost.cancelled': {
    category: 'listing_status',
    channels: APP_ONLY,
    derived: ['product', 'place', 'credit_sentence'],
    derive: deriveBoost,
    link: OWN_LISTING_LINK,
    web: '/dashboard',
    copy: {
      en: {
        title: 'Your {{product}} boost was cancelled',
        body: 'The {{product}} boost for {{listing_title}} was cancelled because the listing is no longer on the marketplace.{{credit_sentence}}',
      },
      am: {
        title: 'የ{{product}} ማስተዋወቂያዎ ተሰርዟል',
        body: 'ዝርዝሩ ከገበያው ስለወጣ ለ{{listing_title}} የ{{product}} ማስተዋወቂያ ተሰርዟል።{{credit_sentence}}',
      },
    },
  },

  // ---- plans (S4.6): billing notices, locked on --------------------------------------------------
  'subscription.renewal_due': {
    category: 'billing',
    channels: ALL_THREE,
    derived: ['headline', 'lapsed_detail'],
    derive: deriveSubscription,
    link: '/plan',
    web: '/dashboard/plan',
    copy: {
      en: { title: '{{headline}}', body: 'Pay the renewal order to keep your plan without a gap. The new period starts the day this one ends.' },
      am: { title: '{{headline}}', body: 'ያለ ክፍተት ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ። አዲሱ ጊዜ የዚህ ጊዜ በሚያበቃበት ቀን ይጀምራል።' },
    },
  },
  'subscription.past_due': {
    category: 'billing',
    channels: ALL_THREE,
    derived: ['headline', 'lapsed_detail'],
    derive: deriveSubscription,
    link: '/plan',
    web: '/dashboard/plan',
    copy: {
      en: {
        title: 'Your plan payment is overdue',
        body: 'Your plan period ended and the renewal was not paid. Your listings stay live for {{grace_days}} more days. Pay the renewal order to keep your plan.',
      },
      am: {
        title: 'የዕቅድዎ ክፍያ ዘግይቷል',
        body: 'የዕቅድዎ ጊዜ አብቅቷል፤ እድሳቱም አልተከፈለም። ዝርዝሮችዎ ለተጨማሪ {{grace_days}} ቀናት ክፍት ሆነው ይቆያሉ። ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ።',
      },
    },
  },
  'subscription.lapsed': {
    category: 'billing',
    channels: ALL_THREE,
    derived: ['headline', 'lapsed_detail'],
    derive: deriveSubscription,
    link: '/plan',
    web: '/dashboard/plan',
    copy: {
      en: { title: 'Your plan has ended', body: 'Your plan ended because the renewal was not paid. {{lapsed_detail}}' },
      am: { title: 'ዕቅድዎ አብቅቷል', body: 'እድሳቱ ስላልተከፈለ ዕቅድዎ አብቅቷል። {{lapsed_detail}}' },
    },
  },
  'subscription.cancelled': {
    category: 'billing',
    channels: ALL_THREE,
    derived: ['headline', 'lapsed_detail'],
    derive: deriveSubscription,
    link: '/plan',
    web: '/dashboard/plan',
    copy: {
      en: { title: 'Your plan has ended', body: 'Your plan ended as you asked. Your listings stay live until their own end date. You can start a plan again at any time.' },
      am: { title: 'ዕቅድዎ አብቅቷል', body: 'እንደጠየቁት ዕቅድዎ አብቅቷል። ዝርዝሮችዎ እስከ ራሳቸው የመጨረሻ ቀን ድረስ ክፍት ሆነው ይቆያሉ። በማንኛውም ጊዜ ዕቅድ እንደገና መጀመር ይችላሉ።' },
    },
  },

  // ---- viewing reminders (S5.3) ------------------------------------------------------------------
  'viewing.reminder_24h': {
    category: 'viewings',
    channels: APP_ONLY,
    derived: ['when'],
    derive: deriveViewingReminder,
    link: '/viewings/{{entity_id}}',
    web: '/viewings/{{entity_id}}',
    copy: {
      en: { title: 'Viewing tomorrow', body: 'Your viewing of {{listing_title}} is on {{when}}. Open the viewing to see the location and your notes.' },
      am: { title: 'ነገ ቀጠሮ አለዎት', body: 'የ{{listing_title}} ቀጠሮዎ {{when}} ነው። ቦታውንና ማስታወሻዎችዎን ለማየት ቀጠሮውን ይክፈቱ።' },
    },
  },
  'viewing.reminder_1h': {
    category: 'viewings',
    channels: APP_ONLY,
    derived: ['when'],
    derive: deriveViewingReminder,
    link: '/viewings/{{entity_id}}',
    web: '/viewings/{{entity_id}}',
    copy: {
      en: { title: 'Viewing in one hour', body: 'Your viewing of {{listing_title}} starts at {{when}}. Open the viewing to find the location.' },
      am: { title: 'ቀጠሮው በአንድ ሰዓት ውስጥ ይጀምራል', body: 'የ{{listing_title}} ቀጠሮዎ {{when}} ይጀምራል። ቦታውን ለማግኘት ቀጠሮውን ይክፈቱ።' },
    },
  },
  'viewing.outcome_due': {
    category: 'viewings',
    channels: APP_ONLY,
    derived: ['when'],
    derive: deriveViewingReminder,
    link: '/viewings/{{entity_id}}',
    web: '/viewings/{{entity_id}}',
    copy: {
      en: {
        title: 'Record how the viewing went',
        body: 'The viewing of {{listing_title}} on {{when}} has ended. Mark it as completed, or as a no-show if the visitor did not come.',
      },
      am: {
        title: 'ቀጠሮው እንዴት እንደሄደ ይመዝግቡ',
        body: 'የ{{listing_title}} ቀጠሮ በ{{when}} አብቅቷል። እንደተጠናቀቀ ወይም ጎብኚው ካልመጣ እንዳልመጣ ምልክት ያድርጉ።',
      },
    },
  },

  // ---- what a viewing card tells the other person (S5.3) -----------------------------------------
  'viewing.requested': viewingEventDef(
    'Viewing requested{{from_when}}. Open it to confirm a time or propose others.',
    'የቀጠሮ ጥያቄ{{from_when}}። ሰዓት ለማረጋገጥ ወይም ሌላ ለመጠቆም ይክፈቱት።',
  ),
  'viewing.rescheduled': viewingEventDef(
    'New viewing times proposed{{from_when}}. Open it to confirm one.',
    'አዲስ የቀጠሮ ሰዓቶች ቀርበዋል{{from_when}}። አንዱን ለማረጋገጥ ይክፈቱት።',
  ),
  'viewing.confirmed': viewingEventDef(
    'Viewing confirmed{{for_when}}. Open it to see the location.',
    'ቀጠሮ ተረጋግጧል{{for_when}}። ቦታውን ለማየት ይክፈቱት።',
  ),
  'viewing.declined': viewingEventDef(
    'Viewing declined. Open the conversation to propose another time.',
    'ቀጠሮው ውድቅ ተደርጓል። ሌላ ሰዓት ለመጠቆም ውይይቱን ይክፈቱ።',
  ),
  'viewing.cancelled': viewingEventDef(
    'Viewing cancelled. Open the conversation to arrange another time.',
    'ቀጠሮው ተሰርዟል። ሌላ ሰዓት ለመስማማት ውይይቱን ይክፈቱ።',
  ),
  'viewing.completed': viewingEventDef(
    'Viewing marked as completed. Open the conversation to continue.',
    'ቀጠሮው እንደተጠናቀቀ ተመዝግቧል። ለመቀጠል ውይይቱን ይክፈቱ።',
  ),
  'viewing.no_show': viewingEventDef(
    'Viewing marked as a no-show. Open the conversation to continue.',
    'ጎብኚው እንዳልመጣ ተመዝግቧል። ለመቀጠል ውይይቱን ይክፈቱ።',
  ),
  'viewing.expired': viewingEventDef(
    'Viewing request expired because it was not answered in time. Open the conversation to ask again.',
    'የቀጠሮ ጥያቄው በጊዜው ምላሽ ስላላገኘ ጊዜው አልፏል። እንደገና ለመጠየቅ ውይይቱን ይክፈቱ።',
  ),

  // ---- what an offer card tells the other person (S5.2) ------------------------------------------
  'offer.submitted': offerDef(
    'New offer{{amount_clause}}. Open it to accept, counter or decline.',
    'አዲስ ቅናሽ{{amount_clause}}። ለመቀበል፣ ተቃራኒ ቅናሽ ለማቅረብ ወይም ውድቅ ለማድረግ ይክፈቱት።',
  ),
  'offer.countered': offerDef(
    'Counter-offer{{amount_clause}}. Open it to accept, counter or decline.',
    'ተቃራኒ ቅናሽ{{amount_clause}}። ለመቀበል፣ ተቃራኒ ቅናሽ ለማቅረብ ወይም ውድቅ ለማድረግ ይክፈቱት።',
  ),
  'offer.accepted': offerDef(
    'Offer{{amount_clause}} accepted. Open the conversation to agree the next step.',
    'ቅናሽ ተቀባይነት አግኝቷል{{amount_clause}}። የሚቀጥለውን ደረጃ ለመስማማት ውይይቱን ይክፈቱ።',
  ),
  'offer.declined': offerDef('Offer declined. Open the conversation to continue.', 'ቅናሹ ውድቅ ተደርጓል። ለመቀጠል ውይይቱን ይክፈቱ።'),
  'offer.withdrawn': offerDef('Offer withdrawn. Open the conversation to continue.', 'ቅናሹ ተመልሷል። ለመቀጠል ውይይቱን ይክፈቱ።'),
  'offer.expired': offerDef(
    'Offer expired because it was not answered in time. Open the conversation to continue.',
    'ቅናሹ በጊዜው ምላሽ ስላላገኘ ጊዜው አልፏል። ለመቀጠል ውይይቱን ይክፈቱ።',
  ),
  'offer.rescinded': offerDef(
    'Accepted offer withdrawn. Open the conversation to continue.',
    'ተቀባይነት ያገኘው ቅናሽ ተሰርዟል። ለመቀጠል ውይይቱን ይክፈቱ።',
  ),

  // ---- chat (S5.1) -------------------------------------------------------------------------------
  'message.new': {
    category: 'messages',
    channels: ['push'],
    derived: ['line'],
    derive: deriveMessage,
    link: THREAD_LINK,
    web: THREAD_LINK,
    copy: { en: { title: PERSON_TITLE, body: '{{line}}' }, am: { title: PERSON_TITLE, body: '{{line}}' } },
  },
  'message.digest': {
    category: 'messages',
    channels: ['email'],
    derived: ['messages_word', 'thread_lines'],
    derive: deriveDigest,
    // The thread when there is one, the inbox when there are several (the entity is then empty).
    link: THREAD_LINK,
    web: THREAD_LINK,
    copy: {
      en: {
        title: 'You have {{total}} unread {{messages_word}} on Gezalink',
        body: 'These conversations are waiting for your reply:\n{{thread_lines}}\nRead and reply at the link below.',
      },
      am: {
        title: '{{total}} ያልተነበቡ መልእክቶች በGezalink ላይ ይጠብቁዎታል',
        body: 'ያልተነበቡ መልእክቶች አልዎት፦\n{{thread_lines}}\nለማንበብና ለመመለስ ከታች ያለውን አገናኝ ይክፈቱ።',
      },
    },
  },

  // ---- saved searches (W59) ----------------------------------------------------------------------
  'saved_search.alert': {
    category: 'saved_search_alerts',
    channels: APP_ONLY,
    derived: ['count_phrase'],
    derive: deriveSavedSearch,
    link: '/saved-searches',
    web: '/saved-searches',
    copy: {
      en: { title: 'New properties matching "{{search_name}}"', body: 'We found {{count_phrase}} that match your saved search. Open it to see them.' },
      am: { title: 'ከ"{{search_name}}" ጋር የሚጣጣሙ አዲስ ንብረቶች', body: 'ከተቀመጠው ፍለጋዎ ጋር የሚጣጣሙ {{count_phrase}} አግኝተናል። ለማየት ይክፈቱት።' },
    },
  },

  // ---- the account (S6.2): a security notice, locked on ---------------------------------------
  'account.suspended': {
    category: 'security',
    channels: ALL_THREE,
    derived: ['reason_text'],
    derive: (v) => ({ reason_text: stopped(text(v.reason)) }),
    link: '/account',
    web: '/account/profile',
    copy: {
      en: {
        title: 'Your account was suspended',
        body: 'Your account was suspended by a moderator. Reason: {{reason_text}}. You can still sign in and read your data, but you cannot post, message or pay until it is reinstated. Contact support if you think this is a mistake.',
      },
      am: {
        title: 'መለያዎ ታግዷል',
        body: 'መለያዎ በገምጋሚ ታግዷል። ምክንያት፦ {{reason_text}}። አሁንም መግባትና መረጃዎን ማየት ይችላሉ፣ ነገር ግን እስኪመለስ ድረስ ማውጣት፣ መልእክት መላክ ወይም መክፈል አይችሉም። ስህተት ነው ብለው ካሰቡ ድጋፍን ያነጋግሩ።',
      },
    },
  },
  'account.reinstated': {
    category: 'security',
    channels: ALL_THREE,
    derived: [],
    link: '/account',
    web: '/account/profile',
    copy: {
      en: { title: 'Your account is active again', body: 'Your account was reinstated. You can post, message and pay again. Open your account to continue.' },
      am: { title: 'መለያዎ እንደገና ንቁ ነው', body: 'መለያዎ ተመልሷል። እንደገና ማውጣት፣ መልእክት መላክና መክፈል ይችላሉ። ለመቀጠል መለያዎን ይክፈቱ።' },
    },
  },
  // ---- the person's own deletion (R3.1): a security notice by email, to the address from before the scrub ------
  'account.deleted': {
    category: 'security',
    channels: EMAIL_ONLY,
    derived: [],
    link: '/account',
    web: '/',
    copy: {
      en: {
        title: 'Your account was deleted',
        body: 'Your account was deleted at your request. Your listings were taken down, your plan ended and your personal details were removed. Invoices already issued stay on record for tax. If you did not ask for this, contact support.',
      },
      am: {
        title: 'መለያዎ ተሰርዟል',
        body: 'መለያዎ በጥያቄዎ ተሰርዟል። ማስታወቂያዎችዎ ተነስተዋል፣ እቅድዎ ተቋርጧል፣ የግል መረጃዎም ተወግዷል። ቀደም ሲል የተሰጡ ደረሰኞች ለግብር ሲባል ይቆያሉ። ይህን ያልጠየቁ ከሆነ ድጋፍን ያነጋግሩ።',
      },
    },
  },
};

// ---------------------------------------------------------------------------------------------
// Describing, rendering
// ---------------------------------------------------------------------------------------------

/** What a key is: its category, its channels, its default words and links, and the placeholders it can fill. */
export interface NotificationDescription {
  key: NotificationKey;
  category: NotificationCategory;
  channels: readonly NotificationChannel[];
  link: string;
  web: string;
  variables: string[];
  copy: Record<NotificationLocale, Copy>;
}

/** The validated variables a template may name (the arrays of a digest are not placeholders) plus the derived ones. */
export function notificationVariables(key: NotificationKey): string[] {
  const shape = (SCHEMAS[key] as unknown as z.ZodObject<z.ZodRawShape>).shape;
  const plain = Object.entries(shape)
    .filter(([, type]) => !(type instanceof z.ZodArray))
    .map(([name]) => name);
  return [...plain, ...DEFS[key].derived];
}

export function describeNotification(key: NotificationKey): NotificationDescription {
  const d = DEFS[key];
  return { key, category: d.category, channels: d.channels, link: d.link, web: d.web, variables: notificationVariables(key), copy: d.copy };
}

/** The category of a key. */
export function notificationCategory(key: NotificationKey): NotificationCategory {
  return DEFS[key].category;
}

/** The channels a key goes out on. */
export function notificationChannels(key: NotificationKey): readonly NotificationChannel[] {
  return DEFS[key].channels;
}

const PLACEHOLDER = /\{\{([a-z0-9_]+)\}\}/g;

/** Fill `{{name}}` slots in one pass (a value that itself contains `{{x}}` is not expanded). A slot with no value is an error, never a blank. */
export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`notifications: template slot {{${name}}} has no value`);
    return value;
  });
}

/** A link pattern's slot, with a trailing slash dropped (a digest of several threads has no entity: `/inbox/` -> `/inbox`). */
const fillLink = (pattern: string, entityId: string): string => {
  const link = fillTemplate(pattern, { entity_id: entityId });
  return link.length > 1 ? link.replace(/\/+$/, '') : link;
};

export interface RenderedTemplate extends RenderedNotification {
  /** The web path under the locale prefix, for an email's link. */
  web_path: string;
}

/**
 * Render a key for a person. `row` is the wording the table holds for this channel and language; without it the code default is used (the
 * seed, and the fallback when a row was deleted). Throws a `ZodError` when the variables do not fit the key's schema, and for a key that is
 * not registered (a job written by a newer build than the worker), so the drain retries instead of dropping the notice.
 */
export function renderTemplate(
  key: string,
  locale: NotificationLocale,
  vars: unknown,
  entityId: string,
  row?: { title: string; body: string } | null,
): RenderedTemplate {
  if (!isNotificationKey(key)) throw new Error(`notifications: no template for ${key}`);
  const def = DEFS[key];
  const parsed = SCHEMAS[key].parse(vars) as Vars;
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (typeof value === 'string') values[name] = value;
    else if (typeof value === 'number' || typeof value === 'boolean') values[name] = String(value);
    else if (value === null || value === undefined) values[name] = '';
  }
  Object.assign(values, def.derive?.(parsed, locale) ?? {});
  const words = row ?? def.copy[locale];
  return {
    title: fillTemplate(words.title, values),
    body: fillTemplate(words.body, values),
    deep_link: fillLink(def.link, entityId),
    web_path: fillLink(def.web, entityId),
  };
}

/** The code's own words, with no table in the way. What the S3.3 to S5.3 callers and the seed use. */
export function renderNotification(key: string, locale: NotificationLocale, vars: unknown, entityId: string): RenderedNotification {
  const { title, body, deep_link } = renderTemplate(key, locale, vars, entityId);
  return { title, body, deep_link };
}

/** Where an order's notice opens (`/orders/<id>` on mobile); kept for the callers that build the same link elsewhere. */
export const ORDER_DEEP_LINK = (orderId: string): string => `/orders/${orderId}`;
export const VIEWING_DEEP_LINK = (viewingId: string): string => `/viewings/${viewingId}`;
export const VERIFICATION_DEEP_LINK = '/account/verification';

/** Every channel/locale row the table is seeded with. A push-only key has a `push` row; any other key's push reads its `in_app` row. */
export interface SeedRow {
  key: NotificationKey;
  channel: NotificationChannel;
  locale: NotificationLocale;
  category: NotificationCategory;
  title: string;
  body: string;
  deep_link_pattern: string;
  web_link_pattern: string;
  variables: string[];
}

export function seedRows(only?: readonly NotificationKey[]): SeedRow[] {
  const rows: SeedRow[] = [];
  for (const key of only ?? NOTIFICATION_KEYS) {
    const d = DEFS[key];
    const channels: NotificationChannel[] = [];
    if (d.channels.includes('in_app')) channels.push('in_app');
    else if (d.channels.includes('push')) channels.push('push');
    if (d.channels.includes('email')) channels.push('email');
    for (const channel of channels) {
      for (const locale of NOTIFICATION_LOCALES) {
        rows.push({
          key,
          channel,
          locale,
          category: d.category,
          title: d.copy[locale].title,
          body: d.copy[locale].body,
          deep_link_pattern: d.link,
          web_link_pattern: d.web,
          variables: notificationVariables(key),
        });
      }
    }
  }
  return rows;
}

/** A key's channel exists for its category (a guard for `DEFS`; the test calls it for every key). */
export function channelsAreValid(key: NotificationKey): boolean {
  const d = DEFS[key];
  return d.channels.every((c) => isNotificationChannelOf(d.category, c));
}
