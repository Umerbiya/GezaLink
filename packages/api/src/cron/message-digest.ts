import { prisma } from '@Gezalink/database';

import { DIGEST_AFTER_HOURS } from '../modules/engagement/rules';
import type { SendOptions, SendResult } from '../modules/notifications/send';
import type { NotificationVars } from '../modules/notifications/templates';
import { sendNotification } from '../notify-core';
import { isDocsBucketConfigured, removeR2Objects } from '../storage/r2';

// ============================================================================
// MESSAGE DIGEST CRON  (v2 S5.1, spec engagement §1 and §5; decision Q8)
// ============================================================================
//
//   1. digest   A person with unread chat messages older than 12 hours gets ONE email listing the threads (`_digest_candidates`:
//               muted and blocked threads, deleted messages, system lines and what an earlier digest already counted are left out).
//               The email is the `message.digest` notice (S5.5): `notifications.send` asks the person's preference for messages by email,
//               writes it in their language and logs it. `digest_through_seq` then moves past what the email counted, so the next one carries
//               only newer messages. A person who switched messages email off gets nothing, and their threads are moved past too
//               (otherwise they would be read again every hour).
//   2. purge    The messages of an account deleted more than 90 days ago are removed (decision Q8): the images from the private bucket
//               first, the rows after, so a failed delete is retried and a missing bucket changes nothing.
//
// A failed send leaves its rows unmarked, so the next run tries again. Email is the only channel here: the push for a message is the
// `message.push` job.
//
// Postgres lock id: 2021 (apps/api's CRON_JOBS registry)
// Schedule: hourly, minute 17 ("17 * * * *")

type Candidate = {
  recipient_id: string;
  conversation_id: string;
  listing_title: string;
  counterpart_name: string;
  unread_count: number;
  newest_seq: bigint;
};

export interface MessageDigestDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
  /** `notifications.send` (bound to the real transports by default). */
  notify: (recipientId: string, vars: NotificationVars<'message.digest'>, opts: SendOptions) => Promise<SendResult>;
  docsConfigured: () => boolean;
  removeObjects: (keys: string[]) => Promise<void>;
}

const defaultDeps: MessageDigestDeps = {
  db: prisma,
  notify: (recipientId, vars, opts) => sendNotification('message.digest', recipientId, vars, opts),
  docsConfigured: isDocsBucketConfigured,
  removeObjects: (keys) => removeR2Objects(keys, 'docs'),
};

export interface MessageDigestResult {
  recipients: number;
  emailed: number;
  skippedByPreference: number;
  failed: number;
  purged: number;
  purgeSkipped: string | null;
  timestamp: string;
}

const PURGE_BATCH = 200;

export async function processMessageDigestCron(
  now: Date = new Date(),
  { db, notify, docsConfigured, removeObjects }: MessageDigestDeps = defaultDeps,
): Promise<MessageDigestResult> {
  const rows = await db.$queryRaw<Candidate[]>`
    SELECT recipient_id, conversation_id, listing_title, counterpart_name, unread_count, newest_seq
      FROM public._digest_candidates(make_interval(hours => ${DIGEST_AFTER_HOURS}), 500)`;

  const byRecipient = new Map<string, Candidate[]>();
  for (const r of rows) byRecipient.set(r.recipient_id, [...(byRecipient.get(r.recipient_id) ?? []), r]);

  const result: MessageDigestResult = {
    recipients: byRecipient.size,
    emailed: 0,
    skippedByPreference: 0,
    failed: 0,
    purged: 0,
    purgeSkipped: null,
    timestamp: now.toISOString(),
  };

  const markDone = async (threads: Candidate[]) => {
    const items = threads.map((t) => ({ conversation_id: t.conversation_id, profile_id: t.recipient_id, through_seq: Number(t.newest_seq) }));
    await db.$queryRaw`SELECT public._mark_digest_sent(${JSON.stringify(items)}::jsonb)`;
  };

  for (const threads of byRecipient.values()) {
    const first = threads[0]!;
    try {
      const out = await notify(
        first.recipient_id,
        {
          total: threads.reduce((n, t) => n + t.unread_count, 0),
          threads: threads.map((t) => ({ counterpart_name: t.counterpart_name, listing_title: t.listing_title, unread_count: t.unread_count })),
        },
        {
          // one thread opens that thread, several open the inbox (the entity is then empty)
          entityId: threads.length === 1 ? first.conversation_id : '',
          entityType: 'conversation',
          // a retry after `_mark_digest_sent` failed does not email the same digest twice
          dedupeKey: `digest:${first.recipient_id}:${threads.map((t) => `${t.conversation_id}-${t.newest_seq}`).join(',')}`,
        },
      );
      await markDone(threads);
      if (out.channels.email === 'sent' || out.channels.email === 'duplicate') result.emailed++;
      else result.skippedByPreference++;
    } catch (error) {
      console.error('[message-digest] send failed', first.recipient_id, error);
      result.failed++;
    }
  }

  // Retention (Q8): the messages of an account deleted 90+ days ago.
  if (!docsConfigured()) {
    result.purgeSkipped = 'private bucket not configured';
  } else {
    const due = await db.$queryRaw<Array<{ message_id: string; attachment_keys: string[] }>>`
      SELECT message_id, attachment_keys FROM public._messages_due_for_purge(interval '90 days', ${PURGE_BATCH})`;
    const keys = due.flatMap((d) => d.attachment_keys);
    if (due.length > 0) {
      try {
        if (keys.length > 0) await removeObjects(keys);
        const out = await db.$queryRaw<Array<{ n: number }>>`SELECT public._purge_messages(${due.map((d) => d.message_id)}::uuid[]) AS n`;
        result.purged = Number(out[0]?.n ?? 0);
      } catch (error) {
        console.error('[message-digest] purge failed, will retry', error);
        result.purgeSkipped = 'purge failed; retried next run';
      }
    }
  }
  return result;
}
