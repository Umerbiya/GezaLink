/**
 * Inbox UX rules shared by the portal and (copied, held equal by a fixture) the Expo app (S5.6, spec `engagement.md` §1 "Professional UX
 * requirements"): day separators, the unread badge text, the quick replies and starter prompts, the delivery state of a message, and what
 * the outgoing queue does with a failed send.
 *
 * Pure and dependency free. `packages/api-client/src/shared/inbox-ux.ts` carries the same functions for React Native, and
 * `__fixtures__/inbox-ux.json` holds both suites to the same answers.
 */

/** Addis Ababa is UTC+3 all year (no daylight saving), so a day is the UTC clock moved by a fixed offset. */
const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;

/** The Addis Ababa calendar day of a moment, `YYYY-MM-DD`. A thread's separators and "today" follow it, as the rest of the product does. */
export function dayKey(iso: string | Date): string {
  const ms = (iso instanceof Date ? iso : new Date(iso)).getTime();
  return new Date(ms + ADDIS_OFFSET_MS).toISOString().slice(0, 10);
}

export type DayLabelKind = 'today' | 'yesterday' | 'date';

/** How a day separator reads: "Today", "Yesterday", or the date (each client formats the date in the reader's language). */
export function dayLabelKind(key: string, now: string | Date): DayLabelKind {
  const today = dayKey(now);
  if (key === today) return 'today';
  const yesterday = dayKey(new Date((now instanceof Date ? now : new Date(now)).getTime() - 24 * 60 * 60 * 1000));
  return key === yesterday ? 'yesterday' : 'date';
}

export type ThreadRow<M> = { type: 'day'; key: string; kind: DayLabelKind } | { type: 'message'; message: M };

/** The messages of a thread, oldest first, with a separator row before the first message of each day. */
export function withDaySeparators<M extends { created_at: string }>(messages: readonly M[], now: string | Date): ThreadRow<M>[] {
  const rows: ThreadRow<M>[] = [];
  let current: string | null = null;
  for (const message of messages) {
    const key = dayKey(message.created_at);
    if (key !== current) {
      current = key;
      rows.push({ type: 'day', key, kind: dayLabelKind(key, now) });
    }
    rows.push({ type: 'message', message });
  }
  return rows;
}

/** The text of an unread badge: nothing for zero, the number up to 99, then `99+`. */
export function unreadBadgeText(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(Math.trunc(count));
}

export type InboxLocale = 'en' | 'am';

export interface Phrase {
  id: string;
  en: string;
  am: string;
}

/** What a lister can answer with one tap (spec §1). The lister edits the list on their own device; these are the defaults. */
export const QUICK_REPLIES: readonly Phrase[] = [
  { id: 'available', en: "Yes, it's available", am: 'አዎ፣ ይገኛል' },
  { id: 'when_view', en: 'When would you like to view?', am: 'መቼ ማየት ይፈልጋሉ?' },
  { id: 'move_in', en: 'Please share your move-in date', am: 'እባክዎ የሚገቡበትን ቀን ያሳውቁኝ' },
];

/** What a seeker can start a thread with (spec §1): the empty thread offers these instead of a blank box. */
export const STARTER_PROMPTS: readonly Phrase[] = [
  { id: 'still_available', en: 'Is this still available?', am: 'ይህ አሁንም ይገኛል?' },
  { id: 'schedule_viewing', en: 'Can I schedule a viewing?', am: 'ቀጠሮ ይዤ ማየት እችላለሁ?' },
  { id: 'negotiable', en: 'Is the price negotiable?', am: 'ዋጋው ድርድር አለው?' },
];

export const QUICK_REPLY_MAX_COUNT = 6;
export const QUICK_REPLY_MAX_LENGTH = 200;

/** The text of a default phrase in the reader's language. */
export function phraseText(phrase: Phrase, locale: InboxLocale): string {
  return locale === 'am' ? phrase.am : phrase.en;
}

/**
 * A lister's edited list, made safe to store and show: trimmed, empty and repeated lines dropped, each cut to 200 characters, at most six.
 * An empty result means "use the defaults".
 */
export function normalizeQuickReplies(lines: readonly unknown[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of lines ?? []) {
    if (typeof raw !== 'string') continue;
    const line = raw.replace(/\s+/g, ' ').trim().slice(0, QUICK_REPLY_MAX_LENGTH);
    if (!line || seen.has(line)) continue;
    seen.add(line);
    out.push(line);
    if (out.length === QUICK_REPLY_MAX_COUNT) break;
  }
  return out;
}

/** The quick replies to show: the lister's own list for this language, or the defaults. */
export function resolveQuickReplies(custom: readonly unknown[] | null | undefined, locale: InboxLocale): string[] {
  const own = normalizeQuickReplies(custom);
  return own.length > 0 ? own : QUICK_REPLIES.map((p) => phraseText(p, locale));
}

export type DeliveryState = 'queued' | 'sending' | 'failed' | 'sent' | 'seen';

/**
 * The tick under one of the caller's own messages. A message the server has is `sent`, or `seen` once the other side's read pointer
 * (`counterpart_read_seq`, from the thread header) has reached it.
 */
export function deliveryOf(seq: number, counterpartReadSeq: number): 'sent' | 'seen' {
  return counterpartReadSeq >= seq ? 'seen' : 'sent';
}

/** A message the person sent that the server has not confirmed yet. `client_id` makes every retry of it one message. */
export interface PendingMessage {
  client_id: string;
  conversation_id: string;
  body: string | null;
  /** Local file URIs of images still to upload (the mobile queue); empty on the web. */
  local_images: string[];
  created_at: string;
  state: 'queued' | 'sending' | 'failed';
  attempts: number;
  /** The bare error code of the last refusal, for the copy under a failed message. */
  error: string | null;
}

/**
 * Is a failed send worth trying again by itself? A lost connection, a busy server and the rate limit are; a refusal that retrying cannot
 * change (a closed or blocked thread, a message that is too long, an unverified phone) is not, and the person sees it with a Retry button.
 */
export function isTransientSendError(code: string | null | undefined): boolean {
  if (!code) return true;
  return code === 'network_error' || code === 'rate_limited' || code === 'internal_error' || code === 'service_unavailable' || code === 'timeout';
}

/** How long to wait before retry number `attempt` (1 for the first retry): 2, 4, 8, 16 then 30 seconds. */
export function retryDelayMs(attempt: number): number {
  const n = Math.max(1, Math.trunc(attempt));
  return Math.min(2000 * 2 ** (n - 1), 30_000);
}

/** The pending messages that the server has not echoed yet: one the thread already holds under the same `client_id` is done. */
export function reconcilePending<P extends { client_id: string }>(server: ReadonlyArray<{ client_id: string | null }>, pending: readonly P[]): P[] {
  const known = new Set(server.map((m) => m.client_id).filter((v): v is string => !!v));
  return pending.filter((p) => !known.has(p.client_id));
}

/** Adds a page of server messages to the ones held, by `seq` (the thread's total order), newest copy winning. */
export function mergeMessages<M extends { id: string; seq: number }>(held: readonly M[], incoming: readonly M[]): M[] {
  const byId = new Map<string, M>();
  for (const m of held) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}
