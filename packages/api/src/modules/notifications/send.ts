/**
 * `notifications.send(key, recipient, vars)` — the one way a notice leaves the platform (v2 S5.5, spec `engagement.md` §5).
 *
 * What it does, in order:
 *   1. **Validate** the variables against the key's zod schema (a caller that forgets the listing's title fails here, not as "Your listing  is live").
 *   2. **Find the person**: their language (`profiles.notification_prefs ->> 'locale'`, `en` when unset) and their email. A deleted account is nobody.
 *   3. **Ask their preferences**, per channel (`_notification_allowed`: `billing` and `security` are always on, marketing is off until chosen).
 *   4. **Render** each channel from the wording in `notification_templates` (an `in_app` row also serves `push`), or from the code default when the
 *      row is gone, in that person's language.
 *   5. **Deliver**: the bell row (`in_app_notifications`), the Expo push, the email. Each delivery has an audit row in `notification_logs`.
 *
 * **Idempotent per channel.** With a `dedupeKey` (a job's id, say), a channel that already went out is not sent again and one that failed is
 * retried on the same log row, so a job that is retried after a partial failure never doubles a bell row or an email. A channel that fails does
 * not stop the others; the failure is thrown at the end, so the drain retries and parks the job with the error.
 *
 * The module may not import the database client or the transports (a bare client is `service_role` and bypasses row security, and the
 * transports are Node-only), so both come in through `SendDeps`. `packages/api/src/notify-core.ts` binds the real ones.
 */

import {
  isNotificationChannelOf,
  type NotificationChannel,
  type NotificationLocale,
} from '@Gezalink/core-sdk/notifications';

import {
  ACCOUNT_DELETED_NOTIFICATION_KEYS,
  isNotificationLocale,
  notificationCategory,
  notificationChannels,
  renderTemplate,
  VIEWING_NOTIFICATION_KEYS,
  type NotificationKey,
  type NotificationVars,
} from './templates';

/** What `send` needs of a database handle: tagged raw SQL. A Prisma client or transaction satisfies it. */
export interface SendDb {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}

export interface PushMessage {
  title: string;
  body: string;
  data: Record<string, unknown>;
}

export interface SendDeps {
  db: SendDb;
  /** Best effort and never throws (`push.ts`). */
  push(profileIds: string[], message: PushMessage): Promise<void>;
  /** Throws on a provider failure. */
  email(message: { to: string; subject: string; text: string; body?: string; link?: string }): Promise<unknown>;
  /** The portal's origin, for the link in an email. */
  origin(): string;
}

export interface SendOptions {
  /** The row the notice is about (a listing, an order, a viewing, a conversation). Empty for a notice with none (a plan, a digest of several threads). */
  entityId?: string;
  /** `listing`, `order`, ... for the log; defaults to the key's first word. */
  entityType?: string;
  /** Send on these channels only (still limited to the key's own and to the person's choices). */
  channels?: readonly NotificationChannel[];
  /** Makes each channel idempotent: `<dedupeKey>:<channel>` is the log row's unique key. */
  dedupeKey?: string;
  /** Extra fields for the push's `data` and the bell row's payload. */
  data?: Record<string, unknown>;
  /**
   * `account.deleted` only (R3.1): the address and language the account had before it was scrubbed. The profile row no longer has either, and
   * a deleted account is otherwise nobody, so this is the one way a notice reaches a deleted profile.
   */
  farewell?: { email: string; locale: NotificationLocale };
}

export type ChannelOutcome = 'sent' | 'skipped_preference' | 'skipped_no_address' | 'duplicate' | 'failed';

export interface SendResult {
  key: NotificationKey;
  locale: NotificationLocale;
  /** One entry per channel the key goes out on (after `opts.channels`). Empty when the account is gone. */
  channels: Partial<Record<NotificationChannel, ChannelOutcome>>;
}

interface RecipientRow {
  id: string;
  email: string | null;
  locale: string | null;
  gone: boolean;
}

interface TemplateRow {
  channel: string;
  title: string;
  body: string;
}

/**
 * What the key's `entity_id` is, for the log and the bell row's payload. A boost is about its listing (the app reads `listing_id` from the
 * row); a viewing reminder is about the viewing, but a viewing, offer or message notice is about the conversation it is posted in.
 */
export function defaultEntityType(key: NotificationKey): string {
  if (key.startsWith('boost.')) return 'listing';
  if (key.startsWith('viewing.') && !VIEWING_NOTIFICATION_KEYS.includes(key as (typeof VIEWING_NOTIFICATION_KEYS)[number])) return 'conversation';
  if (key.startsWith('offer.') || key.startsWith('message.')) return 'conversation';
  return key.split('.')[0]!;
}

/** A phone-only account's placeholder address (`<phone>@phone.gezalink.invalid`) is not a mailbox. */
export const isDeliverableEmail = (email: string | null | undefined): email is string =>
  !!email && !email.endsWith('@phone.gezalink.invalid');

export async function send<K extends NotificationKey>(
  deps: SendDeps,
  key: K,
  recipientId: string,
  vars: NotificationVars<K>,
  opts: SendOptions = {},
): Promise<SendResult> {
  const { db } = deps;
  const entityId = opts.entityId ?? '';
  const entityType = opts.entityType ?? defaultEntityType(key);

  if (opts.farewell && !(ACCOUNT_DELETED_NOTIFICATION_KEYS as readonly string[]).includes(key)) {
    throw new Error(`notifications.send ${key}: a farewell address is only for account.deleted`);
  }
  const people = opts.farewell
    ? [{ id: recipientId, email: opts.farewell.email, locale: opts.farewell.locale, gone: false } satisfies RecipientRow]
    : await db.$queryRaw<RecipientRow[]>`
    SELECT p.id, p.email, p.notification_prefs ->> 'locale' AS locale, (p.deleted_at IS NOT NULL OR p.status::text = 'deleted') AS gone
      FROM public.profiles p WHERE p.id = ${recipientId}::uuid`;
  const person = people[0];
  const locale: NotificationLocale = isNotificationLocale(person?.locale) ? person.locale : 'en';
  const result: SendResult = { key, locale, channels: {} };
  if (!person || person.gone) return result;

  const category = notificationCategory(key);
  const wanted = notificationChannels(key).filter(
    (c) => isNotificationChannelOf(category, c) && (!opts.channels || opts.channels.includes(c)),
  );
  if (wanted.length === 0) return result;

  const allowedRows = await db.$queryRaw<Array<{ channel: string; allowed: boolean }>>`
    SELECT c AS channel, public._notification_allowed(${recipientId}::uuid, ${category}, c) AS allowed FROM unnest(${wanted as string[]}::text[]) AS c`;
  const allowed = new Set(allowedRows.filter((r) => r.allowed).map((r) => r.channel));

  const rows = await db.$queryRaw<TemplateRow[]>`
    SELECT channel, title, body FROM public.notification_templates
     WHERE key = ${key} AND locale = ${locale} AND channel = ANY (${['in_app', 'push', 'email']}::text[])`;
  const wording = (channel: NotificationChannel): { title: string; body: string } | null =>
    rows.find((r) => r.channel === channel) ?? (channel === 'push' ? (rows.find((r) => r.channel === 'in_app') ?? null) : null);

  const failures: string[] = [];
  for (const channel of wanted) {
    if (!allowed.has(channel)) {
      result.channels[channel] = 'skipped_preference';
      continue;
    }
    if (channel === 'email' && !isDeliverableEmail(person.email)) {
      result.channels[channel] = 'skipped_no_address';
      continue;
    }
    // Rendering is inside the loop: a bad row for one channel must not hide the other channels' notice.
    let note: ReturnType<typeof renderTemplate>;
    try {
      note = renderTemplate(key, locale, vars, entityId, wording(channel));
    } catch (error) {
      if (!wording(channel)) throw error; // the variables are wrong: nothing can be sent, and the caller must hear it
      // an edited row that cannot be filled: fall back to the code's own words rather than send nothing
      note = renderTemplate(key, locale, vars, entityId, null);
    }

    const log = await claimLog(db, {
      channel,
      recipient: channel === 'email' ? (person.email as string) : recipientId,
      key,
      entityType,
      entityId,
      dedupeKey: opts.dedupeKey ? `${opts.dedupeKey}:${channel}` : null,
      payload: { title: note.title, body: note.body, locale },
    });
    if (!log) {
      result.channels[channel] = 'duplicate';
      continue;
    }

    try {
      let providerId: string;
      if (channel === 'in_app') {
        await db.$queryRaw`
          INSERT INTO public.in_app_notifications (recipient_id, template_id, title, body, deep_link, payload)
          VALUES (${recipientId}::uuid, ${key}, ${note.title}, ${note.body}, ${note.deep_link},
                  ${JSON.stringify({ key, locale, entity_type: entityType, entity_id: entityId || null, ...(entityType === 'listing' && entityId ? { listing_id: entityId } : {}), ...(opts.data ?? {}) })}::jsonb)`;
        providerId = `IN-APP-${log.slice(0, 8)}`;
      } else if (channel === 'push') {
        await deps.push([recipientId], { title: note.title, body: note.body, data: { deepLink: note.deep_link, template: key, entityId: entityId || null, ...(opts.data ?? {}) } });
        providerId = `PUSH-${log.slice(0, 8)}`;
      } else {
        const link = `${deps.origin()}/${locale}${note.web_path}`;
        const sent = (await deps.email({ to: person.email as string, subject: note.title, text: `${note.body}\n\n${link}`, body: note.body, link })) as { messageId?: string } | undefined;
        providerId = sent?.messageId ?? `EMAIL-${log.slice(0, 8)}`;
      }
      await db.$queryRaw`
        UPDATE public.notification_logs SET status = 'sent', sent_at = now(), provider_message_id = ${providerId}, failure_reason = NULL
         WHERE id = ${log}::uuid`;
      result.channels[channel] = 'sent';
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await db.$queryRaw`
        UPDATE public.notification_logs SET status = 'failed', failed_at = now(), failure_reason = ${reason.slice(0, 500)}, retry_count = retry_count + 1
         WHERE id = ${log}::uuid`;
      result.channels[channel] = 'failed';
      failures.push(`${channel}: ${reason}`);
    }
  }

  if (failures.length > 0) throw new Error(`notifications.send ${key}: ${failures.join('; ')}`);
  return result;
}

/**
 * Open (or reopen) the audit row of one delivery. Returns its id, or `null` when this delivery already went out (so the caller skips it).
 * Without a dedupe key every call is a new row.
 */
async function claimLog(
  db: SendDb,
  p: { channel: NotificationChannel; recipient: string; key: string; entityType: string; entityId: string; dedupeKey: string | null; payload: Record<string, unknown> },
): Promise<string | null> {
  const entity = p.entityId || null;
  const inserted = await db.$queryRaw<Array<{ id: string }>>`
    INSERT INTO public.notification_logs (channel, status, recipient, template, payload, entity_type, entity_id, dedupe_key)
    VALUES (${p.channel}::"NotificationChannel", 'queued'::"NotificationStatus", ${p.recipient}, ${p.key}, ${JSON.stringify(p.payload)}::jsonb,
            ${p.entityType}, ${entity}::uuid, ${p.dedupeKey})
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id`;
  if (inserted[0]) return inserted[0].id;
  // the key exists: a delivery that went out is done, one that failed or never finished is tried again on its own row
  const existing = await db.$queryRaw<Array<{ id: string; status: string }>>`
    SELECT id, status::text AS status FROM public.notification_logs WHERE dedupe_key = ${p.dedupeKey}`;
  const row = existing[0];
  if (!row || row.status === 'sent' || row.status === 'delivered') return null;
  return row.id;
}
