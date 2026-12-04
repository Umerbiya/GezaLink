import { inboxUx } from '@Gezalink/api-client';

/**
 * The pure side of the inbox screens (S5.6). The day separators, the unread text, the quick replies and starter prompts, the delivery state
 * and the queue's retry rules are the ones the portal applies (`packages/api-client/src/shared/inbox-ux.ts`, a copy of
 * `@Gezalink/core-sdk/messaging` held equal by a fixture).
 */

export const {
  QUICK_REPLIES,
  STARTER_PROMPTS,
  QUICK_REPLY_MAX_COUNT,
  QUICK_REPLY_MAX_LENGTH,
  dayKey,
  dayLabelKind,
  withDaySeparators,
  unreadBadgeText,
  phraseText,
  normalizeQuickReplies,
  resolveQuickReplies,
  deliveryOf,
  isTransientSendError,
  retryDelayMs,
  reconcilePending,
  mergeMessages,
} = inboxUx;
export type PendingMessage = inboxUx.PendingMessage;
export type ThreadRow<M> = inboxUx.ThreadRow<M>;
export type InboxLocale = inboxUx.InboxLocale;

/** A message waiting in the outgoing queue: the shared shape plus the keys of photos already uploaded (a retry never uploads twice). */
export interface QueuedMessage extends PendingMessage {
  keys: string[];
  /** Epoch ms before which the queue leaves this message alone (a backoff after a failed try), or `null`. */
  retryAt: number | null;
}

/** After this many automatic tries a transient failure waits for the person (the "Retry" button). Offline waits do not count. */
export const MAX_AUTO_ATTEMPTS = 5;

/** Edit or delete for everyone for this long after sending (spec §1). */
export const EDIT_WINDOW_MS = 5 * 60 * 1000;

export const withinEditWindow = (createdAt: string, now: number = Date.now()): boolean => now - Date.parse(createdAt) < EDIT_WINDOW_MS;

/** A new id for a message: a retried send is then one message on the server. */
export function newClientId(): string {
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  // RFC 4122 version 4 shape; the server only needs a UUID.
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${['8', '9', 'a', 'b'][Math.floor(Math.random() * 4)]}${hex(3)}-${hex(12)}`;
}

/** The bare code in whatever a repo threw (`{ message: 'conversation_closed' }`); a real `Error` (a fetch that failed) is `network_error`. */
export function errorCode(err: unknown): string {
  if (err instanceof Error) return 'network_error';
  if (err && typeof err === 'object' && 'message' in err) {
    const m = String((err as { message: unknown }).message).trim();
    return /^[a-z][a-z0-9_]*$/.test(m) ? m : 'network_error';
  }
  return 'network_error';
}

// ---------------------------------------------------------------------------------------------
// Times, in Addis Ababa (a fixed UTC+3, so no timezone database is needed; Hermes-safe, no Intl)
// ---------------------------------------------------------------------------------------------

const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');

/** `14:05`, the time of a message. */
export function clockTime(iso: string): string {
  const d = new Date(Date.parse(iso) + ADDIS_OFFSET_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** The time of a row in the inbox: `14:05` today, `Dec 3` another day. */
export function listTime(iso: string, now: number = Date.now()): string {
  if (dayKey(iso) === dayKey(new Date(now))) return clockTime(iso);
  const d = new Date(Date.parse(iso) + ADDIS_OFFSET_MS);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** The heading of a day that is neither today nor yesterday: `Sat, Dec 5, 2026`. */
export function dayHeading(key: string): string {
  const d = new Date(`${key}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}
