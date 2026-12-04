import { prisma } from '@Gezalink/database';

import { portalOrigin, sendEmail, type EmailMessage } from '../email';
import { DIGEST_AFTER_HOURS } from '../modules/engagement/rules';
import { isDocsBucketConfigured, removeR2Objects } from '../storage/r2';

// ============================================================================
// MESSAGE DIGEST CRON  (v2 S5.1, spec engagement §1 and §5; decision Q8)
// ============================================================================
//
//   1. digest   A person with unread chat messages older than 12 hours gets ONE email listing the threads (`_digest_candidates`:
//               muted and blocked threads, deleted messages, system lines and what an earlier digest already counted are left out).
//               `digest_through_seq` then moves past what the email counted, so the next one carries only newer messages. A person who
//               switched the `messages` category off in `profiles.notification_prefs` gets nothing, and their threads are moved past too
//               (otherwise they would be read again every hour). S5.5's preference center adds the per-channel matrix on top.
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
  email: string;
  locale: string | null;
  prefs: Record<string, unknown> | null;
  conversation_id: string;
  listing_title: string;
  counterpart_name: string;
  unread_count: number;
  newest_seq: bigint;
};

export interface MessageDigestDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
  send: (msg: EmailMessage) => Promise<unknown>;
  origin: () => string;
  docsConfigured: () => boolean;
  removeObjects: (keys: string[]) => Promise<void>;
}

const defaultDeps: MessageDigestDeps = {
  db: prisma,
  send: sendEmail,
  origin: portalOrigin,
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

/** One line per thread. Sentence case, no exclamation mark, no emoji; names the listing and the person (spec §5). */
function line(locale: 'en' | 'am', c: Candidate): string {
  if (locale === 'am') return `${c.counterpart_name} ስለ ${c.listing_title}: ${c.unread_count} ያልተነበበ መልእክት`;
  return `${c.counterpart_name} about ${c.listing_title}: ${c.unread_count} unread ${c.unread_count === 1 ? 'message' : 'messages'}`;
}

export function composeDigest(locale: 'en' | 'am', threads: Candidate[], origin: string): { subject: string; text: string } {
  const total = threads.reduce((n, t) => n + t.unread_count, 0);
  const link = threads.length === 1 ? `${origin}/${locale}/inbox/${threads[0]!.conversation_id}` : `${origin}/${locale}/inbox`;
  if (locale === 'am') {
    return {
      subject: `${total} ያልተነበቡ መልእክቶች በGezalink ላይ ይጠብቁዎታል`,
      text: [`ያልተነበቡ መልእክቶች አልዎት:`, ...threads.map((t) => `- ${line('am', t)}`), '', `መልእክቶቹን ለማንበብ ይክፈቱ: ${link}`].join('\n'),
    };
  }
  return {
    subject: `You have ${total} unread ${total === 1 ? 'message' : 'messages'} on Gezalink`,
    text: [`These conversations are waiting for your reply:`, ...threads.map((t) => `- ${line('en', t)}`), '', `Read and reply: ${link}`].join('\n'),
  };
}

export async function processMessageDigestCron(
  now: Date = new Date(),
  { db, send, origin, docsConfigured, removeObjects }: MessageDigestDeps = defaultDeps,
): Promise<MessageDigestResult> {
  const rows = await db.$queryRaw<Candidate[]>`
    SELECT recipient_id, email, locale, prefs, conversation_id, listing_title, counterpart_name, unread_count, newest_seq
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
    if (first.prefs?.messages === false) {
      await markDone(threads);
      result.skippedByPreference++;
      continue;
    }
    const locale = first.locale === 'am' ? 'am' : 'en';
    try {
      const mail = composeDigest(locale, threads, origin());
      await send({ to: first.email, subject: mail.subject, text: mail.text });
      await markDone(threads);
      result.emailed++;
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
