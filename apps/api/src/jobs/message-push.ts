/**
 * Job `message.push` (v2 S5.1, spec `engagement.md` §1 Realtime and §5): the push for a message, only if it is still worth sending.
 *
 * Queued by `_send_message` in the sender's transaction and drained every minute (`/internal/jobs/drain?kinds=message.push`), so the
 * time between the send and this run is the first grace period: a recipient who opens the thread in that time has already read it. Then, in
 * order, a push is dropped when:
 *
 *   1. the message was deleted, or the thread is blocked, or the recipient's account is no longer active (nobody to tell);
 *   2. the recipient has already read it (`last_read_message_id`);
 *   3. the recipient has the thread open on this replica (presence, `realtime/presence.ts`);
 *   4. a push for this thread went to this recipient in the last two minutes, or the thread is muted (`_message_push_claim`: an atomic
 *      row update, so two replicas or a retried job cannot both send).
 *
 * The messages dropped by (4) are not lost: they stay unread, and the digest cron emails them after 12 hours. The recipient's push switch
 * for the `messages` category (`profiles.notification_prefs`) is honoured by `sendExpoPush`. The in-app bell is NOT written: the inbox and its
 * unread badge are the in-app surface for chat.
 */

import { prisma } from '@Gezalink/database';
import { formatViewingWhen, PUSH_DEBOUNCE_SECONDS } from '@Gezalink/api/modules/engagement';
import { sendExpoPush } from '@Gezalink/api/push';

import { presence } from '../realtime/presence.ts';

export interface PushCandidate {
  conversation_id: string;
  listing_title: string;
  sender_name: string;
  kind: string;
  body: string | null;
  /** An `offer` card carries the step it records here (`event`, `amount`): S5.2; a `viewing` card its `event`, `note` and `starts_at`: S5.3. */
  system_vars?: Record<string, unknown> | null;
  deleted: boolean;
  conversation_status: string;
  recipient_active: boolean;
  recipient_locale: 'en' | 'am';
  already_read: boolean;
}

export interface MessagePushDeps {
  load(messageId: string, recipientId: string): Promise<PushCandidate | null>;
  isPresent(conversationId: string, profileId: string): boolean;
  /** `true` only for the first caller in the debounce window (and never for a muted thread). */
  claim(conversationId: string, recipientId: string, windowSeconds: number): Promise<boolean>;
  push(recipientId: string, message: { title: string; body: string; deepLink: string; conversationId: string }): Promise<void>;
}

export const defaultMessagePushDeps: MessagePushDeps = {
  async load(messageId, recipientId) {
    const rows = await prisma.$queryRaw<
      Array<Omit<PushCandidate, 'recipient_locale'> & { locale: string | null }>
    >`
      SELECT c.id AS conversation_id, l.title AS listing_title, coalesce(ag.business_name, sp.full_name, 'Gezalink') AS sender_name,
             m.kind::text AS kind, m.body, m.system_vars, m.deleted_at IS NOT NULL AS deleted, c.status::text AS conversation_status,
             (rp.status = 'active' AND rp.deleted_at IS NULL) AS recipient_active, rp.notification_prefs ->> 'locale' AS locale,
             coalesce(
               (SELECT rm.seq FROM public.messages rm WHERE rm.id = me.last_read_message_id) >= m.seq, false) AS already_read
        FROM public.messages m
        JOIN public.conversations c ON c.id = m.conversation_id
        JOIN public.listings l ON l.id = c.listing_id
        LEFT JOIN public.profiles sp ON sp.id = m.sender_id
        LEFT JOIN public.agency_profiles ag ON ag.profile_id = sp.id
        JOIN public.profiles rp ON rp.id = ${recipientId}::uuid
        JOIN public.conversation_participants me ON me.conversation_id = c.id AND me.profile_id = rp.id
       WHERE m.id = ${messageId}::uuid`;
    const r = rows[0];
    if (!r) return null;
    const { locale, ...rest } = r;
    return { ...rest, recipient_locale: locale === 'am' ? 'am' : 'en' };
  },
  isPresent: (conversationId, profileId) => presence.isPresent(conversationId, profileId),
  async claim(conversationId, recipientId, windowSeconds) {
    const rows = await prisma.$queryRaw<Array<{ ok: boolean }>>`
      SELECT public._message_push_claim(${conversationId}::uuid, ${recipientId}::uuid, make_interval(secs => ${windowSeconds})) AS ok`;
    return rows[0]?.ok === true;
  },
  async push(recipientId, m) {
    await sendExpoPush(
      [recipientId],
      { title: m.title, body: m.body, data: { deepLink: m.deepLink, template: 'message.new', entityId: m.conversationId } },
      { category: 'messages' },
    );
  },
};

const PREVIEW_CHARS = 120;

/** `12000` -> `12,000` (ETB, no decimals unless there are some). */
function formatBirr(amount: unknown): string | null {
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/**
 * The line of an offer card (S5.2): what happened, then the amount where there is one. Sentence case, no exclamation mark, no emoji
 * (spec §5). The Amharic lines are drafts for the native-speaker review sheet.
 */
export function offerPushBody(vars: Record<string, unknown> | null | undefined, locale: 'en' | 'am'): string {
  const event = typeof vars?.event === 'string' ? vars.event : 'submitted';
  const birr = formatBirr(vars?.amount);
  const en: Record<string, string> = {
    submitted: birr ? `New offer of ETB ${birr}` : 'New offer',
    countered: birr ? `Counter-offer of ETB ${birr}` : 'Counter-offer',
    accepted: birr ? `Offer of ETB ${birr} accepted` : 'Offer accepted',
    declined: 'Offer declined',
    withdrawn: 'Offer withdrawn',
    expired: 'Offer expired',
    rescinded: 'Accepted offer withdrawn',
  };
  const am: Record<string, string> = {
    submitted: birr ? `አዲስ ቅናሽ፦ ብር ${birr}` : 'አዲስ ቅናሽ',
    countered: birr ? `ተቃራኒ ቅናሽ፦ ብር ${birr}` : 'ተቃራኒ ቅናሽ',
    accepted: birr ? `ቅናሽ ተቀባይነት አግኝቷል፦ ብር ${birr}` : 'ቅናሽ ተቀባይነት አግኝቷል',
    declined: 'ቅናሹ ውድቅ ተደርጓል',
    withdrawn: 'ቅናሹ ተመልሷል',
    expired: 'የቅናሹ ጊዜ አልፏል',
    rescinded: 'ተቀባይነት ያገኘው ቅናሽ ተሰርዟል',
  };
  return (locale === 'am' ? am : en)[event] ?? (locale === 'am' ? am : en).submitted!;
}

/**
 * The line of a viewing card (S5.3): what happened, with the time where there is one (the confirmed start, or the first time proposed).
 * Sentence case, no exclamation mark, no emoji. The Amharic lines are drafts for the native-speaker review sheet.
 */
export function viewingPushBody(vars: Record<string, unknown> | null | undefined, locale: 'en' | 'am'): string {
  const event = typeof vars?.event === 'string' ? vars.event : 'requested';
  const startsAt = typeof vars?.starts_at === 'string' ? vars.starts_at : null;
  const when = startsAt ? formatViewingWhen(startsAt, locale) : '';
  const en: Record<string, string> = {
    requested: when ? `Viewing requested, from ${when}` : 'Viewing requested',
    rescheduled: when ? `New viewing times proposed, from ${when}` : 'New viewing times proposed',
    confirmed: when ? `Viewing confirmed for ${when}` : 'Viewing confirmed',
    declined: 'Viewing declined',
    cancelled: 'Viewing cancelled',
    completed: 'Viewing marked as completed',
    no_show: 'Viewing marked as a no-show',
    expired: 'Viewing request expired',
  };
  const am: Record<string, string> = {
    requested: when ? `የቀጠሮ ጥያቄ፣ ከ${when}` : 'የቀጠሮ ጥያቄ',
    rescheduled: when ? `አዲስ የቀጠሮ ሰዓቶች ቀርበዋል፣ ከ${when}` : 'አዲስ የቀጠሮ ሰዓቶች ቀርበዋል',
    confirmed: when ? `ቀጠሮ ተረጋግጧል፦ ${when}` : 'ቀጠሮ ተረጋግጧል',
    declined: 'ቀጠሮው ውድቅ ተደርጓል',
    cancelled: 'ቀጠሮው ተሰርዟል',
    completed: 'ቀጠሮው እንደተጠናቀቀ ተመዝግቧል',
    no_show: 'ጎብኚው እንዳልመጣ ተመዝግቧል',
    expired: 'የቀጠሮ ጥያቄው ጊዜ አልፏል',
  };
  return (locale === 'am' ? am : en)[event] ?? (locale === 'am' ? am : en).requested!;
}

/** The push text: the sender's name over a short preview, or "sent a photo". Sentence case, no emoji, no exclamation mark (spec §5). */
export function pushCopy(c: PushCandidate): { title: string; body: string } {
  if (c.kind === 'offer') return { title: `${c.sender_name} · ${c.listing_title}`, body: offerPushBody(c.system_vars, c.recipient_locale) };
  if (c.kind === 'viewing') return { title: `${c.sender_name} · ${c.listing_title}`, body: viewingPushBody(c.system_vars, c.recipient_locale) };
  const text = c.body?.replace(/\s+/g, ' ').trim() ?? '';
  const preview = text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS - 1).trimEnd()}…` : text;
  const photo = c.recipient_locale === 'am' ? 'ፎቶ ልከዋል' : 'Sent a photo';
  return { title: `${c.sender_name} · ${c.listing_title}`, body: c.kind === 'image' && !preview ? photo : preview || photo };
}

export type PushOutcome = 'sent' | 'gone' | 'read' | 'present' | 'debounced';

export async function pushForMessage(payload: Record<string, unknown>, deps: MessagePushDeps = defaultMessagePushDeps): Promise<PushOutcome> {
  const messageId = payload.message_id;
  const recipientId = payload.recipient_id;
  if (typeof messageId !== 'string' || typeof recipientId !== 'string') throw new Error('message.push: payload has no message_id / recipient_id');

  const c = await deps.load(messageId, recipientId);
  if (!c || c.deleted || c.conversation_status === 'blocked' || !c.recipient_active) return 'gone';
  if (c.already_read) return 'read';
  if (deps.isPresent(c.conversation_id, recipientId)) return 'present';
  if (!(await deps.claim(c.conversation_id, recipientId, PUSH_DEBOUNCE_SECONDS))) return 'debounced';

  const copy = pushCopy(c);
  await deps.push(recipientId, { ...copy, deepLink: `/inbox/${c.conversation_id}`, conversationId: c.conversation_id });
  return 'sent';
}

export async function messagePushJob(payload: Record<string, unknown>): Promise<void> {
  await pushForMessage(payload);
}
