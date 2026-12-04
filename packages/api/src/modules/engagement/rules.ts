/**
 * `engagement` — the pure rules of messaging (spec `engagement.md` §1, decision R10).
 *
 * No database and no storage here, so each rule has a table test (`rules.test.ts`). The limits themselves live in
 * `@Gezalink/core-sdk/messaging`, which the portal and (as a copy held equal by a fixture) the Expo app read too.
 */

import {
  MESSAGE_IMAGE_TYPES,
  MESSAGE_LIMITS,
  MESSAGE_MAX_ATTACHMENTS,
  MESSAGE_MAX_ATTACHMENT_BYTES,
  MESSAGE_MAX_LENGTH,
} from '@Gezalink/core-sdk/messaging';

export {
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_IMAGE_TYPES,
  MESSAGE_LIMITS,
  MESSAGE_MAX_ATTACHMENTS,
  MESSAGE_MAX_ATTACHMENT_BYTES,
  MESSAGE_MAX_LENGTH,
  MESSAGE_REPORT_REASONS,
  detectSafetyHint,
} from '@Gezalink/core-sdk/messaging';
export type { MessageReportReason, SafetyHint } from '@Gezalink/core-sdk/messaging';

export const INBOX_BOXES = ['all', 'buying', 'listings', 'archived'] as const;
export type InboxBox = (typeof INBOX_BOXES)[number];

export const ATTACHMENT_PRESIGN_PUT_SECONDS = 300;
/** A participant's view of an image: long enough to look at it, short enough that a leaked link dies. */
export const ATTACHMENT_PRESIGN_GET_SECONDS = 300;
/** Staff reading a reported thread. */
export const MODERATION_PRESIGN_GET_SECONDS = 600;

/** Push: one per thread per recipient per window (spec §1 Realtime), and the unread age after which a digest email goes out. */
export const PUSH_DEBOUNCE_SECONDS = 120;
export const DIGEST_AFTER_HOURS = 12;
/** Decision Q8: the messages of a deleted account are hard-deleted this long after. */
export const RETENTION_PURGE_DAYS = 90;

const EXTENSIONS: Record<(typeof MESSAGE_IMAGE_TYPES)[number], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function imageExtension(contentType: string): string | null {
  return (EXTENSIONS as Record<string, string>)[contentType] ?? null;
}

/** Where a conversation's images live, in the private bucket. The key is always minted server-side under this prefix. */
export function attachmentPrefix(conversationId: string): string {
  return `messages/${conversationId}/`;
}

export function isAttachmentKeyOf(conversationId: string, key: string): boolean {
  const prefix = attachmentPrefix(conversationId);
  if (!key.startsWith(prefix) || key.length > 200 || key.includes('..')) return false;
  return /^[A-Za-z0-9._-]+$/.test(key.slice(prefix.length));
}

/** Redis keys of the three limits (spec §1 Safety). */
export const rateKeys = {
  messages: (profile: string) => `chat:msg:${profile}`,
  uploads: (profile: string) => `chat:up:${profile}`,
  conversationsHour: (profile: string) => `chat:conv:h:${profile}`,
  conversationsDay: (profile: string) => `chat:conv:d:${profile}`,
};

export const RATE_WINDOWS = {
  messages: { limit: MESSAGE_LIMITS.messagesPerMinute, windowMs: 60_000 },
  uploads: { limit: MESSAGE_LIMITS.messagesPerMinute, windowMs: 60_000 },
  conversationsHour: { limit: MESSAGE_LIMITS.newConversationsPerHour, windowMs: 3_600_000 },
  conversationsDay: { limit: MESSAGE_LIMITS.newConversationsPerDay, windowMs: 86_400_000 },
} as const;

// Characters that carry no meaning in a chat line and are used to hide text or reorder it: control characters except the newline and the tab,
// zero-width spaces and joiners, bidirectional overrides, the byte-order mark.
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁩﻿]/g;

/**
 * Clean the text of a message the way the server stores it: one newline convention, no invisible or control characters, no HTML tags,
 * trimmed, and no more than one blank line in a row. Returns `null` for a message with nothing left. Never truncates: a body over
 * {@link MESSAGE_MAX_LENGTH} is refused by the caller (`message_too_long`), not cut.
 */
export function cleanMessageBody(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const text = input
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text === '' ? null : text;
}

export function validateImage(contentType: string, sizeBytes: number): 'unsupported_format' | 'file_too_large' | null {
  if (!(MESSAGE_IMAGE_TYPES as readonly string[]).includes(contentType)) return 'unsupported_format';
  if (!(sizeBytes > 0) || sizeBytes > MESSAGE_MAX_ATTACHMENT_BYTES) return 'file_too_large';
  return null;
}

export { MESSAGE_MAX_ATTACHMENTS as MAX_ATTACHMENTS };

// ---------------------------------------------------------------------------------------------
// Offers (S5.2, spec `engagement.md` §2)
// ---------------------------------------------------------------------------------------------

export {
  OFFER_DEFAULT_COUNTER_CAP,
  OFFER_DEFAULT_RESPONSE_HOURS,
  OFFER_LIMITS,
  isOfferAmountInBand,
  isOfferOpen,
  offerAmountBand,
  validateOfferDraft,
} from '@Gezalink/core-sdk/offers';
export type { OfferDraft, OfferDraftError, OfferEventKind, OfferPurpose, OfferStatus } from '@Gezalink/core-sdk/offers';

export interface OfferActions {
  accept: boolean;
  decline: boolean;
  counter: boolean;
  withdraw: boolean;
  rescind: boolean;
}

/**
 * What a person may do with an offer right now. The doors in SQL are the authority (each re-checks all of it); this is what a card shows.
 * Accept, decline and counter belong to the side that did NOT make the last move; a counter also needs the listing `active` and a counter
 * left under the cap; the seeker may take an open offer back at any time; an accepted offer may be rescinded while its listing is still
 * `under_offer` (the lister reopens the listing, the seeker withdraws).
 */
export function offerActionsFor(o: {
  status: string;
  myRole: 'seeker' | 'lister';
  awaitingMe: boolean;
  myCounters: number;
  counterCap: number;
  listingStatus: string;
}): OfferActions {
  const open = o.status === 'pending' || o.status === 'countered';
  const live = o.listingStatus === 'active';
  return {
    accept: open && o.awaitingMe && live,
    decline: open && o.awaitingMe,
    counter: open && o.awaitingMe && live && o.myCounters < o.counterCap,
    withdraw: open && o.myRole === 'seeker',
    rescind: o.status === 'accepted' && o.listingStatus === 'under_offer',
  };
}

// ---------------------------------------------------------------------------------------------
// Viewings (S5.3, spec `engagement.md` §3)
// ---------------------------------------------------------------------------------------------

export {
  VIEWING_LIMITS,
  VIEWING_OPEN_STATUSES,
  VIEWING_TERMINAL_STATUSES,
  buildViewingIcs,
  isLocationRevealed,
  isViewingOpen,
  slotFromStart,
  sortSlots,
  validateViewingSlots,
} from '@Gezalink/core-sdk/viewings';
export type { ViewingSlot, ViewingSlotError, ViewingStatus } from '@Gezalink/core-sdk/viewings';

export interface ViewingActions {
  confirm: boolean;
  decline: boolean;
  reschedule: boolean;
  cancel: boolean;
  complete: boolean;
  no_show: boolean;
}

/**
 * What a person may do with a viewing right now. The doors in SQL are the authority (each re-checks all of it); this is what a card shows.
 * The side that did NOT put the times on the table confirms one that is still ahead; only the lister declines a request, proposes other
 * times, or records the outcome, and the outcome only after the confirmed slot has ended; either side cancels while it is open. Confirm and
 * reschedule also need the listing still discoverable (a paused listing keeps its viewings but nobody moves them).
 */
export function viewingActionsFor(v: {
  status: string;
  myRole: 'seeker' | 'lister';
  awaitingMe: boolean;
  /** Some proposed time has not started yet. */
  hasFutureSlot: boolean;
  /** The confirmed slot has ended. */
  slotEnded: boolean;
  listingStatus: string;
}): ViewingActions {
  const open = v.status === 'requested' || v.status === 'rescheduled' || v.status === 'confirmed';
  const live = v.listingStatus === 'active' || v.listingStatus === 'under_offer';
  const lister = v.myRole === 'lister';
  return {
    confirm: (v.status === 'requested' || v.status === 'rescheduled') && v.awaitingMe && v.hasFutureSlot && live,
    decline: v.status === 'requested' && lister,
    reschedule: open && lister && live,
    cancel: open,
    complete: v.status === 'confirmed' && lister && v.slotEnded,
    no_show: v.status === 'confirmed' && lister && v.slotEnded,
  };
}

const WHEN_DAYS = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  am: ['እሑድ', 'ሰኞ', 'ማክሰኞ', 'ረቡዕ', 'ሐሙስ', 'አርብ', 'ቅዳሜ'],
} as const;
const WHEN_MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  am: ['ጃንዋሪ', 'ፌብሩዋሪ', 'ማርች', 'ኤፕሪል', 'ሜይ', 'ጁን', 'ጁላይ', 'ኦገስት', 'ሴፕቴምበር', 'ኦክቶበር', 'ኖቬምበር', 'ዲሴምበር'],
} as const;

/**
 * A moment as a person in Addis Ababa reads it, for a push or an in-app notice: "Mon 8 Dec, 10:00". The country has one time zone (UTC+3, no
 * daylight saving), and a notice is written for the listing's own city, so the offset is a constant rather than the reader's device. The
 * Gregorian calendar, 24-hour clock; the Amharic is a draft for the review sheet.
 */
export function formatViewingWhen(iso: string | Date, locale: 'en' | 'am'): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const d = new Date(t + 3 * 3_600_000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const day = WHEN_DAYS[locale][d.getUTCDay()];
  const month = WHEN_MONTHS[locale][d.getUTCMonth()];
  return locale === 'am' ? `${day} ${month} ${d.getUTCDate()}፣ ${hh}:${mm}` : `${day} ${d.getUTCDate()} ${month}, ${hh}:${mm}`;
}
