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
