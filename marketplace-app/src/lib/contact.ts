import { contact } from '@Gezalink/api-client';

/**
 * Contact reveal and analytics rules (S5.4). The pure functions live once in `packages/api-client/src/shared/contact.ts`, a copy of
 * `packages/core-sdk/src/contact` held equal to it by `core-sdk/src/__fixtures__/contact.json`; the app keeps this thin re-export.
 */
export const {
  CONTACT_CHANNELS,
  COUNTER_KEYS,
  LISTING_EVENT_LIMITS,
  REVEAL_DEFAULT_DAILY_LIMIT,
  benchmarkVerdict,
  buildTelUrl,
  buildTelegramUrl,
  buildWhatsappMessage,
  buildWhatsappUrl,
  formatPhone,
  normalizeTelegramUsername,
  contactsOf,
  percentOf,
  phoneDigits,
  trendMax,
} = contact;
export type ListingCounters = contact.ListingCounters;
export type ListingEventSource = contact.ListingEventSource;
