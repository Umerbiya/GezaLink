/**
 * Inbox helpers for the portal (S5.6): the pure rules the screens share. The error copy is `chat-errors.ts`, the day separators, quick
 * replies and the queue rules are `@Gezalink/core-sdk/messaging` (the Expo app carries a copy held equal by a fixture).
 */

import type { QueryClient } from '@tanstack/react-query';
import {
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_IMAGE_TYPES,
  MESSAGE_MAX_ATTACHMENT_BYTES,
  MESSAGE_MAX_ATTACHMENTS,
  normalizeQuickReplies,
  type InboxLocale,
} from '@Gezalink/core-sdk/messaging';

export { MESSAGE_MAX_ATTACHMENTS };

/**
 * Refetches the inbox queries (the badge, the list, the open thread's header and its messages) after a realtime event or a write.
 *
 * **The thread's messages go first, alone, and the rest only once they are back.** Next runs Server Actions one at a time, in the order they
 * were called, and the messages are the one answer a reader is waiting for. Invalidating `['inbox']` as a whole called the badge, the list
 * and the header ahead of them, and then `markRead` called the lot again: about nine actions per incoming message, so the next message
 * queued behind the last one's housekeeping and showed 7 to 15 s late (dec-13 R5.3 F3, `docs/dec_13/r5_3_rerun2.md`).
 *
 * `messages: false` is for a write that cannot change the messages (the read pointer moving), so they are not fetched again for nothing.
 */
export async function refreshInbox(qc: QueryClient, opts: { messages?: boolean } = {}): Promise<void> {
  if (opts.messages !== false) await qc.invalidateQueries({ queryKey: ['inbox', 'messages'] });
  await qc.invalidateQueries({ queryKey: ['inbox'], predicate: (q) => q.queryKey[1] !== 'messages' });
}

/**
 * How often the screens ask again. With `NEXT_PUBLIC_API_BASE_URL` set the screens also listen to the SSE topics (`conversation:<id>`,
 * `inbox:<profile>`) and refetch the moment one fires, so the interval is only a safety net; without it (a dev setup) the interval is
 * what keeps a thread live.
 */
export const POLL_MS = process.env.NEXT_PUBLIC_API_BASE_URL
  ? ({ thread: 20_000, list: 45_000, unread: 60_000 } as const)
  : ({ thread: 5_000, list: 20_000, unread: 30_000 } as const);

export const INBOX_BOXES = ['all', 'buying', 'listings', 'archived'] as const;
export type InboxBoxName = (typeof INBOX_BOXES)[number];

/** The messages a sender can still edit or delete for everyone. */
export function withinEditWindow(createdAt: string, now: number = Date.now()): boolean {
  return now - new Date(createdAt).getTime() < MESSAGE_EDIT_WINDOW_MS;
}

/** A photo the thread takes: JPG, PNG or WebP, up to 10 MB. Returns the code the copy map knows, or `null`. */
export function imageProblem(file: { type: string; size: number }): 'unsupported_format' | 'file_too_large' | null {
  if (!(MESSAGE_IMAGE_TYPES as readonly string[]).includes(file.type)) return 'unsupported_format';
  if (file.size > MESSAGE_MAX_ATTACHMENT_BYTES) return 'file_too_large';
  return null;
}

/** A new UUID for a message (`client_id`): a retried send is then one message on the server. */
export function newClientId(): string {
  return crypto.randomUUID();
}

// ---------------------------------------------------------------------------------------------
// The lister's own quick replies live on this device (localStorage), one list per language.
// ---------------------------------------------------------------------------------------------

const QUICK_KEY = 'gezalink.quickReplies.v1';

export const QUICK_REPLIES_EVENT = 'gezalink:quick-replies';

/** The stored text as is (a stable snapshot for `useSyncExternalStore`), or `''`. Never throws: storage can be blocked. */
export function readQuickRepliesRaw(): string {
  try {
    return window.localStorage.getItem(QUICK_KEY) ?? '';
  } catch {
    return '';
  }
}

/** The edited list for a language out of the stored text, or `[]` (the defaults apply). */
export function parseQuickReplies(raw: string, locale: InboxLocale): string[] {
  try {
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const list = parsed[locale];
    return Array.isArray(list) ? normalizeQuickReplies(list) : [];
  } catch {
    return [];
  }
}

/** Saves the list for a language (an empty list restores the defaults). Returns what was stored. */
export function saveQuickReplies(locale: InboxLocale, lines: readonly string[]): string[] {
  const clean = normalizeQuickReplies(lines);
  try {
    const raw = window.localStorage.getItem(QUICK_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (clean.length === 0) delete all[locale];
    else all[locale] = clean;
    window.localStorage.setItem(QUICK_KEY, JSON.stringify(all));
    window.dispatchEvent(new Event(QUICK_REPLIES_EVENT));
  } catch {
    /* storage blocked: the list works for this visit only */
  }
  return clean;
}

/** The lines of a quick-reply editor's textarea, one reply per line. */
export function quickRepliesFromText(text: string): string[] {
  return normalizeQuickReplies(text.split('\n'));
}

/** A thread link in the portal. */
export const threadHref = (id: string) => `/inbox/${id}`;
