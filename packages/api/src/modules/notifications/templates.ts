/**
 * `notifications` — template registry (v2 S3.3, spec `engagement.md` §5).
 *
 * The lister's side of a moderation decision (S3.3): `listing.approved`, `listing.rejected`, `listing.removed`. The end of a slot
 * (S4.4): `listing.slot_expiring` (T-7d, T-1d). The buyer's side of a payment (S4.4): `order.confirmed`, `.rejected`, `.refunded`,
 * `.expired` and `.reminder` (T-24h).
 * The lister's side of a boost (S4.5): `boost.started` (a queued Featured boost reached its date), `boost.ending` (T-1d) and `boost.cancelled`
 * (the listing left the marketplace, so the days left came back as credit, or none did).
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

import { ORDER_REJECTION_REASONS } from '../billing/rules';
import { REJECTION_REASONS } from '../listings/rules';
import { formatViewingWhen } from '../engagement/rules';
import { REJECTION_REASONS as VERIFICATION_REJECTION_REASONS, REVOCATION_REASONS } from '../identity/rules';

export const NOTIFICATION_LOCALES = ['en', 'am'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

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
export const VIEWING_NOTIFICATION_KEYS = ['viewing.reminder_24h', 'viewing.reminder_1h', 'viewing.outcome_due'] as const;
export const NOTIFICATION_KEYS = [
  ...LISTING_NOTIFICATION_KEYS,
  ...VERIFICATION_NOTIFICATION_KEYS,
  ...ORDER_NOTIFICATION_KEYS,
  ...BOOST_NOTIFICATION_KEYS,
  ...SUBSCRIPTION_NOTIFICATION_KEYS,
  ...VIEWING_NOTIFICATION_KEYS,
] as const;
export type ViewingNotificationKey = (typeof VIEWING_NOTIFICATION_KEYS)[number];
export type SubscriptionNotificationKey = (typeof SUBSCRIPTION_NOTIFICATION_KEYS)[number];
export type BoostNotificationKey = (typeof BOOST_NOTIFICATION_KEYS)[number];
export type ListingNotificationKey = (typeof LISTING_NOTIFICATION_KEYS)[number];
export type OrderNotificationKey = (typeof ORDER_NOTIFICATION_KEYS)[number];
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

const expiringVars = z.object({ listing_title: title, days: z.number().int().min(0).max(30) });

const VARS = {
  'listing.approved': approvedVars,
  'listing.rejected': rejectedVars,
  'listing.removed': removedVars,
  'listing.slot_expiring': expiringVars,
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

// The order notices (S4.4). `reference` is the six characters the buyer put in the transfer reason; the order has no title of its own.
const reference = z.string().trim().min(1).max(40);
const ORDER_VARS = {
  'order.confirmed': z.object({ reference }),
  'order.rejected': z.object({ reference, reason_code: z.string().trim().max(80).nullish() }),
  'order.refunded': z.object({ reference }),
  'order.expired': z.object({ reference }),
  'order.reminder': z.object({ reference, expires_at: z.string().max(40).nullish() }),
} as const satisfies Record<OrderNotificationKey, z.ZodTypeAny>;

// The boost notices (S4.5). `kind` is the product, named in the copy; a Refresh is instant and never notified.
const boostKind = z.enum(['premium', 'featured']);
const BOOST_VARS = {
  'boost.started': z.object({ listing_title: title, kind: boostKind }),
  'boost.ending': z.object({ listing_title: title, kind: boostKind }),
  'boost.cancelled': z.object({ listing_title: title, kind: boostKind, days: z.number().int().min(0).max(365) }),
} as const satisfies Record<BoostNotificationKey, z.ZodTypeAny>;

// The subscription notices (S4.6). They name no plan: the plan page is one tap away and a name would need both languages in the variables.
const SUBSCRIPTION_VARS = {
  'subscription.renewal_due': z.object({ days: z.number().int().min(1).max(7) }),
  'subscription.past_due': z.object({ grace_days: z.number().int().min(1).max(30) }),
  'subscription.lapsed': z.object({ paused: z.number().int().min(0).max(100000) }),
  'subscription.cancelled': z.object({}),
} as const satisfies Record<SubscriptionNotificationKey, z.ZodTypeAny>;

// The viewing notices (S5.3). `starts_at` is the confirmed start (ISO); the copy formats it for Addis Ababa. The state changes (requested,
// confirmed, rescheduled, ...) are not notices: they are cards in the thread, and the card's push tells the other person.
const VIEWING_VARS = {
  'viewing.reminder_24h': z.object({ listing_title: title, starts_at: z.string().max(40) }),
  'viewing.reminder_1h': z.object({ listing_title: title, starts_at: z.string().max(40) }),
  'viewing.outcome_due': z.object({ listing_title: title, starts_at: z.string().max(40) }),
} as const satisfies Record<ViewingNotificationKey, z.ZodTypeAny>;

export type NotificationVars<K extends NotificationKey> = K extends ListingNotificationKey
  ? z.infer<(typeof VARS)[K]>
  : K extends VerificationNotificationKey
    ? z.infer<(typeof VERIFICATION_VARS)[K]>
    : K extends OrderNotificationKey
      ? z.infer<(typeof ORDER_VARS)[K]>
      : K extends BoostNotificationKey
        ? z.infer<(typeof BOOST_VARS)[K]>
        : K extends SubscriptionNotificationKey
          ? z.infer<(typeof SUBSCRIPTION_VARS)[K]>
          : K extends ViewingNotificationKey
            ? z.infer<(typeof VIEWING_VARS)[K]>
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
    'listing.slot_expiring': (v: NotificationVars<'listing.slot_expiring'>) => ({
      title: v.days <= 1 ? 'Your listing ends tomorrow' : 'Your listing ends soon',
      body: `Your listing ${v.listing_title} ends ${v.days <= 0 ? 'today' : v.days === 1 ? 'in 1 day' : `in ${v.days} days`}. Renew it to keep it visible in search.`,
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
    'listing.slot_expiring': (v: NotificationVars<'listing.slot_expiring'>) => ({
      title: v.days <= 1 ? 'ዝርዝርዎ ነገ ያበቃል' : 'ዝርዝርዎ ሊያበቃ ነው',
      body: `ዝርዝርዎ ${v.listing_title} ${v.days <= 0 ? 'ዛሬ' : `በ${v.days} ቀን ውስጥ`} ያበቃል። በፍለጋ ውስጥ እንዲታይ ለማድረግ ያድሱት።`,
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
  'listing.slot_expiring': (id) => `/owner/${id}`,
};

export function isNotificationKey(value: unknown): value is NotificationKey {
  return (NOTIFICATION_KEYS as readonly unknown[]).includes(value);
}

function isListingKey(value: string): value is ListingNotificationKey {
  return (LISTING_NOTIFICATION_KEYS as readonly string[]).includes(value);
}

function isBoostKey(value: string): value is BoostNotificationKey {
  return (BOOST_NOTIFICATION_KEYS as readonly string[]).includes(value);
}

function isSubscriptionKey(value: string): value is SubscriptionNotificationKey {
  return (SUBSCRIPTION_NOTIFICATION_KEYS as readonly string[]).includes(value);
}

function isViewingKey(value: string): value is ViewingNotificationKey {
  return (VIEWING_NOTIFICATION_KEYS as readonly string[]).includes(value);
}

function isOrderKey(value: string): value is OrderNotificationKey {
  return (ORDER_NOTIFICATION_KEYS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------------------------
// Order copy (S4.4)
// ---------------------------------------------------------------------------------------------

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

function orderCopy(key: OrderNotificationKey, locale: NotificationLocale, vars: Record<string, unknown>): { title: string; body: string } {
  const ref = vars.reference as string;
  const code = typeof vars.reason_code === 'string' ? vars.reason_code.trim() : '';
  const clause = (ORDER_REJECTION_CLAUSE[locale] as Record<string, string>)[code] ?? ORDER_REJECTION_CLAUSE[locale].other;
  if (locale === 'en') {
    switch (key) {
      case 'order.confirmed':
        return { title: 'Payment confirmed', body: `We confirmed your payment for order ${ref}. What it covers is now ready to use. Open the order to see the details.` };
      case 'order.rejected':
        return { title: 'Payment not accepted', body: `We could not accept the receipt for order ${ref} because ${clause}. Open the order and upload a new receipt.` };
      case 'order.refunded':
        return { title: 'Order refunded', body: `Order ${ref} was refunded and anything you had not used yet was taken back. Open the order to see the details.` };
      case 'order.expired':
        return { title: 'Order expired', body: `Order ${ref} expired because we did not receive a payment in time. A listing that was waiting on it is a draft again. Open your listings to start again.` };
      case 'order.reminder':
        return { title: 'Your order expires soon', body: `Order ${ref} expires in less than 24 hours. Pay and upload your receipt before then, or the order will be cancelled.` };
    }
  }
  switch (key) {
    case 'order.confirmed':
      return { title: 'ክፍያዎ ተረጋግጧል', body: `ለትዕዛዝ ${ref} ያደረጉትን ክፍያ አረጋግጠናል። ክፍያው የሚሸፍነው አሁን ለአገልግሎት ዝግጁ ነው። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ።` };
    case 'order.rejected':
      return { title: 'ክፍያዎ አልተቀበልንም', body: `ለትዕዛዝ ${ref} የላኩትን ደረሰኝ ${clause} መቀበል አልቻልንም። ትዕዛዙን ከፍተው አዲስ ደረሰኝ ይጫኑ።` };
    case 'order.refunded':
      return { title: 'ትዕዛዝዎ ተመላሽ ተደርጓል', body: `ትዕዛዝ ${ref} ተመላሽ ተደርጓል፤ ያልተጠቀሙበት ሁሉ ተመልሷል። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ።` };
    case 'order.expired':
      return { title: 'ትዕዛዝዎ ጊዜው አልፎበታል', body: `ክፍያ በጊዜው ስላልደረሰን ትዕዛዝ ${ref} ጊዜው አልፎበታል። በትዕዛዙ ላይ ይጠባበቅ የነበረ ዝርዝር ወደ ረቂቅ ተመልሷል። እንደገና ለመጀመር ዝርዝሮችዎን ይክፈቱ።` };
    case 'order.reminder':
      return { title: 'ትዕዛዝዎ ሊያበቃ ነው', body: `ትዕዛዝ ${ref} ከ24 ሰዓት በታች ጊዜ ውስጥ ያበቃል። ከዚያ በፊት ከፍለው ደረሰኝዎን ይጫኑ፤ አለበለዚያ ትዕዛዙ ይሰረዛል።` };
  }
}

/** Every order notice opens the order's payment screen (`/orders/<id>` on mobile); a client drops a link it does not know. */
export const ORDER_DEEP_LINK = (orderId: string): string => `/orders/${orderId}`;

// ---------------------------------------------------------------------------------------------
// Boost copy (S4.5)
// ---------------------------------------------------------------------------------------------

type BoostProduct = z.infer<typeof boostKind>;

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

function boostCopy(key: BoostNotificationKey, locale: NotificationLocale, vars: Record<string, unknown>): { title: string; body: string } {
  const listing = vars.listing_title as string;
  const kind = vars.kind as BoostProduct;
  const name = BOOST_NAME[locale][kind];
  const days = typeof vars.days === 'number' ? vars.days : 0;
  if (locale === 'en') {
    switch (key) {
      case 'boost.started':
        return { title: `Your ${name} boost is live`, body: `The ${name} boost for ${listing} has started. The listing now shows ${BOOST_PLACE.en[kind]}.` };
      case 'boost.ending':
        return { title: `Your ${name} boost ends tomorrow`, body: `The ${name} boost for ${listing} ends within a day. Open the listing to boost it again if you want it to keep its place.` };
      case 'boost.cancelled':
        return {
          title: `Your ${name} boost was cancelled`,
          body:
            `The ${name} boost for ${listing} was cancelled because the listing is no longer on the marketplace.` +
            (days >= 3 ? ` The ${days} days left were added to your account as a ${name} credit you can use on another listing.` : ' It had less than 3 days left, so nothing was credited.'),
        };
    }
  }
  switch (key) {
    case 'boost.started':
      return { title: `የ${name} ማስተዋወቂያዎ ተጀምሯል`, body: `ለ${listing} የ${name} ማስተዋወቂያ ተጀምሯል። ዝርዝሩ አሁን ${BOOST_PLACE.am[kind]} ይታያል።` };
    case 'boost.ending':
      return { title: `የ${name} ማስተዋወቂያዎ ነገ ያበቃል`, body: `ለ${listing} የ${name} ማስተዋወቂያ በአንድ ቀን ውስጥ ያበቃል። ቦታውን ማቆየት ከፈለጉ ዝርዝሩን ከፍተው እንደገና ያስተዋውቁት።` };
    case 'boost.cancelled':
      return {
        title: `የ${name} ማስተዋወቂያዎ ተሰርዟል`,
        body:
          `ዝርዝሩ ከገበያው ስለወጣ ለ${listing} የ${name} ማስተዋወቂያ ተሰርዟል።` +
          (days >= 3 ? ` የቀሩት ${days} ቀናት በሌላ ዝርዝር ላይ መጠቀም የሚችሉት የ${name} ክሬዲት ሆነው ወደ መለያዎ ተጨምረዋል።` : ' ከ3 ቀን በታች ስለቀረ ምንም ክሬዲት አልተጨመረም።'),
      };
  }
}

/** A boost notice opens the listing's own screen, where the Boost sheet is. */
export const BOOST_DEEP_LINK = (listingId: string): string => `/owner/${listingId}`;

// ---------------------------------------------------------------------------------------------
// Subscription copy (S4.6)
// ---------------------------------------------------------------------------------------------

function subscriptionCopy(key: SubscriptionNotificationKey, locale: NotificationLocale, vars: Record<string, unknown>): { title: string; body: string } {
  const days = typeof vars.days === 'number' ? vars.days : 0;
  const grace = typeof vars.grace_days === 'number' ? vars.grace_days : 0;
  const paused = typeof vars.paused === 'number' ? vars.paused : 0;
  if (locale === 'en') {
    switch (key) {
      case 'subscription.renewal_due':
        return {
          title: days === 1 ? 'Your plan renews tomorrow' : `Your plan renews in ${days} days`,
          body: 'Pay the renewal order to keep your plan without a gap. The new period starts the day this one ends.',
        };
      case 'subscription.past_due':
        return {
          title: 'Your plan payment is overdue',
          body: `Your plan period ended and the renewal was not paid. Your listings stay live for ${grace} more days. Pay the renewal order to keep your plan.`,
        };
      case 'subscription.lapsed':
        return {
          title: 'Your plan has ended',
          body:
            paused > 0
              ? `Your plan ended because the renewal was not paid. ${paused} of your listings were paused. Renew them with a posting fee, or start a plan again.`
              : 'Your plan ended because the renewal was not paid. Listings that no plan slot covers will expire. Start a plan again, or renew them with a posting fee.',
        };
      case 'subscription.cancelled':
        return {
          title: 'Your plan has ended',
          body: 'Your plan ended as you asked. Your listings stay live until their own end date. You can start a plan again at any time.',
        };
    }
  }
  switch (key) {
    case 'subscription.renewal_due':
      return {
        title: days === 1 ? 'ዕቅድዎ ነገ ይታደሳል' : `ዕቅድዎ በ${days} ቀናት ውስጥ ይታደሳል`,
        body: 'ያለ ክፍተት ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ። አዲሱ ጊዜ የዚህ ጊዜ በሚያበቃበት ቀን ይጀምራል።',
      };
    case 'subscription.past_due':
      return {
        title: 'የዕቅድዎ ክፍያ ዘግይቷል',
        body: `የዕቅድዎ ጊዜ አብቅቷል፤ እድሳቱም አልተከፈለም። ዝርዝሮችዎ ለተጨማሪ ${grace} ቀናት ክፍት ሆነው ይቆያሉ። ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ።`,
      };
    case 'subscription.lapsed':
      return {
        title: 'ዕቅድዎ አብቅቷል',
        body:
          paused > 0
            ? `እድሳቱ ስላልተከፈለ ዕቅድዎ አብቅቷል። ከዝርዝሮችዎ ${paused} ታግደዋል። በዝርዝር ክፍያ ያድሷቸው፣ ወይም ዕቅድ እንደገና ይጀምሩ።`
            : 'እድሳቱ ስላልተከፈለ ዕቅድዎ አብቅቷል። በዕቅድ ቦታ ያልተሸፈኑ ዝርዝሮች ጊዜያቸው ያበቃል። ዕቅድ እንደገና ይጀምሩ፣ ወይም በዝርዝር ክፍያ ያድሷቸው።',
      };
    case 'subscription.cancelled':
      return {
        title: 'ዕቅድዎ አብቅቷል',
        body: 'እንደጠየቁት ዕቅድዎ አብቅቷል። ዝርዝሮችዎ እስከ ራሳቸው የመጨረሻ ቀን ድረስ ክፍት ሆነው ይቆያሉ። በማንኛውም ጊዜ ዕቅድ እንደገና መጀመር ይችላሉ።',
      };
  }
}

/** Every plan notice opens the plan page (`/plan` on mobile). The entity is the subscription; a client drops a link it does not know. */
export const SUBSCRIPTION_DEEP_LINK = '/plan';

// ---------------------------------------------------------------------------------------------
// Viewing copy (S5.3)
// ---------------------------------------------------------------------------------------------

function viewingCopy(key: ViewingNotificationKey, locale: NotificationLocale, vars: Record<string, unknown>): { title: string; body: string } {
  const listing = vars.listing_title as string;
  const when = formatViewingWhen(vars.starts_at as string, locale);
  if (locale === 'en') {
    switch (key) {
      case 'viewing.reminder_24h':
        return { title: 'Viewing tomorrow', body: `Your viewing of ${listing} is on ${when}. Open the viewing to see the location and your notes.` };
      case 'viewing.reminder_1h':
        return { title: 'Viewing in one hour', body: `Your viewing of ${listing} starts at ${when}. Open the viewing to find the location.` };
      case 'viewing.outcome_due':
        return { title: 'Record how the viewing went', body: `The viewing of ${listing} on ${when} has ended. Mark it as completed, or as a no-show if the visitor did not come.` };
    }
  }
  switch (key) {
    case 'viewing.reminder_24h':
      return { title: 'ነገ ቀጠሮ አለዎት', body: `የ${listing} ቀጠሮዎ ${when} ነው። ቦታውንና ማስታወሻዎችዎን ለማየት ቀጠሮውን ይክፈቱ።` };
    case 'viewing.reminder_1h':
      return { title: 'ቀጠሮው በአንድ ሰዓት ውስጥ ይጀምራል', body: `የ${listing} ቀጠሮዎ ${when} ይጀምራል። ቦታውን ለማግኘት ቀጠሮውን ይክፈቱ።` };
    case 'viewing.outcome_due':
      return { title: 'ቀጠሮው እንዴት እንደሄደ ይመዝግቡ', body: `የ${listing} ቀጠሮ በ${when} አብቅቷል። እንደተጠናቀቀ ወይም ጎብኚው ካልመጣ እንዳልመጣ ምልክት ያድርጉ።` };
  }
}

/** A viewing notice opens the viewing's own screen (`/viewings/<id>` on mobile and on the web). */
export const VIEWING_DEEP_LINK = (viewingId: string): string => `/viewings/${viewingId}`;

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
  if (isOrderKey(key)) {
    const parsed = ORDER_VARS[key].parse(vars) as Record<string, unknown>;
    return { ...orderCopy(key, locale, parsed), deep_link: ORDER_DEEP_LINK(entityId) };
  }
  if (isBoostKey(key)) {
    const parsed = BOOST_VARS[key].parse(vars) as Record<string, unknown>;
    return { ...boostCopy(key, locale, parsed), deep_link: BOOST_DEEP_LINK(entityId) };
  }
  if (isSubscriptionKey(key)) {
    const parsed = SUBSCRIPTION_VARS[key].parse(vars) as Record<string, unknown>;
    return { ...subscriptionCopy(key, locale, parsed), deep_link: SUBSCRIPTION_DEEP_LINK };
  }
  if (isViewingKey(key)) {
    const parsed = VIEWING_VARS[key].parse(vars) as Record<string, unknown>;
    return { ...viewingCopy(key, locale, parsed), deep_link: VIEWING_DEEP_LINK(entityId) };
  }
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
        : key === 'listing.removed'
          ? COPY[locale][key](parsed as NotificationVars<'listing.removed'>)
          : COPY[locale][key](parsed as NotificationVars<'listing.slot_expiring'>);
  return { ...copy, deep_link: DEEP_LINK[key](entityId) };
}
