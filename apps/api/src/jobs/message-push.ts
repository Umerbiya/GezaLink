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
 * for the `messages`, `offers` or `viewings` category is honoured by `notifications.send` (S5.5: `_notification_allowed`), which also writes the
 * words in the recipient's language from the `message.new`, `offer.*` and `viewing.*` templates. The in-app bell is NOT written: the inbox and its
 * unread badge are the in-app surface for chat, so all of these keys are push-only.
 */

import { prisma } from '@Gezalink/database';
import { PUSH_DEBOUNCE_SECONDS } from '@Gezalink/api/modules/engagement';
import { isNotificationKey, type NotificationKey, type NotificationVars } from '@Gezalink/api/modules/notifications';
import { sendNotification } from '@Gezalink/api/notify-core';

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
  already_read: boolean;
}

export interface MessagePushDeps {
  load(messageId: string, recipientId: string): Promise<PushCandidate | null>;
  isPresent(conversationId: string, profileId: string): boolean;
  /** `true` only for the first caller in the debounce window (and never for a muted thread). */
  claim(conversationId: string, recipientId: string, windowSeconds: number): Promise<boolean>;
  /** Hands the notice to `notifications.send`; the key says which template, the entity is the thread. */
  push(recipientId: string, notice: PushNotice, dedupeKey?: string): Promise<void>;
}

export type PushNotice = { [K in NotificationKey]: { key: K; vars: NotificationVars<K>; conversationId: string } }[NotificationKey];

export const defaultMessagePushDeps: MessagePushDeps = {
  async load(messageId, recipientId) {
    const rows = await prisma.$queryRaw<
      PushCandidate[]
    >`
      SELECT c.id AS conversation_id, l.title AS listing_title, coalesce(ag.business_name, sp.full_name, 'Gezalink') AS sender_name,
             m.kind::text AS kind, m.body, m.system_vars, m.deleted_at IS NOT NULL AS deleted, c.status::text AS conversation_status,
             (rp.status = 'active' AND rp.deleted_at IS NULL) AS recipient_active,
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
    return rows[0] ?? null;
  },
  isPresent: (conversationId, profileId) => presence.isPresent(conversationId, profileId),
  async claim(conversationId, recipientId, windowSeconds) {
    const rows = await prisma.$queryRaw<Array<{ ok: boolean }>>`
      SELECT public._message_push_claim(${conversationId}::uuid, ${recipientId}::uuid, make_interval(secs => ${windowSeconds})) AS ok`;
    return rows[0]?.ok === true;
  },
  async push(recipientId, n, dedupeKey) {
    await sendNotification(n.key, recipientId, n.vars as never, { entityId: n.conversationId, dedupeKey });
  },
};

const PREVIEW_CHARS = 120;

/** The preview of a text message: whitespace collapsed, cut at 120 characters. An image with no caption has none (the template says "Sent a photo"). */
export function previewOf(body: string | null): string {
  const text = body?.replace(/\s+/g, ' ').trim() ?? '';
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS - 1).trimEnd()}…` : text;
}

/**
 * Which notice a message is: a chat message (`message.new`), or the card of an offer (`offer.<event>`) or of a viewing (`viewing.<event>`), whose
 * event the card carries in `system_vars`. A card whose event this build does not know is a plain `message.new` rather than a dropped push.
 */
export function pushNotice(c: PushCandidate): PushNotice {
  const common = { sender_name: c.sender_name, listing_title: c.listing_title };
  if (c.kind === 'offer' || c.kind === 'viewing') {
    const raw = typeof c.system_vars?.event === 'string' ? c.system_vars.event : c.kind === 'offer' ? 'submitted' : 'requested';
    const key = `${c.kind}.${raw}`;
    if (isNotificationKey(key)) {
      const amount = c.system_vars?.amount;
      const startsAt = c.system_vars?.starts_at;
      const vars = c.kind === 'offer'
        ? { ...common, amount: typeof amount === 'string' || typeof amount === 'number' ? amount : null }
        : { ...common, starts_at: typeof startsAt === 'string' ? startsAt : null };
      return { key, vars, conversationId: c.conversation_id } as PushNotice;
    }
  }
  const preview = previewOf(c.body);
  return { key: 'message.new', vars: { ...common, preview, photo: c.kind === 'image' }, conversationId: c.conversation_id };
}

export type PushOutcome = 'sent' | 'gone' | 'read' | 'present' | 'debounced';

export async function pushForMessage(
  payload: Record<string, unknown>,
  deps: MessagePushDeps = defaultMessagePushDeps,
  ctx?: { jobId: string },
): Promise<PushOutcome> {
  const messageId = payload.message_id;
  const recipientId = payload.recipient_id;
  if (typeof messageId !== 'string' || typeof recipientId !== 'string') throw new Error('message.push: payload has no message_id / recipient_id');

  const c = await deps.load(messageId, recipientId);
  if (!c || c.deleted || c.conversation_status === 'blocked' || !c.recipient_active) return 'gone';
  if (c.already_read) return 'read';
  if (deps.isPresent(c.conversation_id, recipientId)) return 'present';
  if (!(await deps.claim(c.conversation_id, recipientId, PUSH_DEBOUNCE_SECONDS))) return 'debounced';

  // The job's id is the idempotency key (as in `notification.send`): a job run again after its lease ran out (dec-8 M2), or retried after
  // the push went out, finds the log row and sends nothing. The debounce claim alone cannot say that once its window has passed.
  await deps.push(recipientId, pushNotice(c), ctx?.jobId ? `job:${ctx.jobId}` : undefined);
  return 'sent';
}

export async function messagePushJob(payload: Record<string, unknown>, ctx?: { jobId: string }): Promise<void> {
  await pushForMessage(payload, defaultMessagePushDeps, ctx);
}
