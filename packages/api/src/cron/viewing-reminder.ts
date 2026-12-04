import { prisma } from '@Gezalink/database';

/** Everything the job touches, injectable so a test can run it inside a rolled-back transaction. */
export interface ViewingReminderDeps {
  db: Pick<typeof prisma, '$queryRaw'>;
}

const defaultDeps: ViewingReminderDeps = { db: prisma };

// ============================================================================
// VIEWING REMINDER CRON  (v2 S5.3, spec engagement §3; replaces the v1 reminder job, lock 2010)
// ============================================================================
//
// One statement the database does atomically: `_viewing_tick` (service role)
//
//   - expires a requested or rescheduled viewing whose every time has already started (nobody can confirm it any more), and a confirmed
//     viewing whose slot ended seven days ago with no outcome recorded; each posts its card into the thread;
//   - claims the T-24h reminder of a confirmed viewing that starts within 24 hours (and was confirmed more than 24 hours ahead), and the
//     T-1h reminder of one that starts within the hour, and queues a `notification.send` job for each of the two people;
//   - claims the outcome prompt of a confirmed viewing whose slot has ended, and queues one for the LISTER.
//
// Every claim is the write of the row it acts on (`reminded_24h_at`, `reminded_1h_at`, `outcome_prompted_at`), inside the transaction that
// queues the job, and rows another transaction holds are skipped: two overlapping runs, or a retried one, never send a reminder twice. The
// jobs are drained by `/internal/jobs/drain` (every minute), which renders each notice in the recipient's language and sends the push.
//
// The v1 job ran against the archived brokerage tables and was removed in S2.2; this one reads only `viewings`.
//
// Postgres lock id: 2023 (apps/api's CRON_JOBS registry; the v1 job's 2010 is retired and never reused)
// Schedule: every 5 minutes ("*/5 * * * *"): a reminder an hour ahead should not be later than the hour

export interface ViewingReminderResult {
  expired: number;
  reminded_24h: number;
  reminded_1h: number;
  outcome_prompts: number;
  timestamp: string;
}

export async function processViewingReminderCron(now: Date = new Date(), { db }: ViewingReminderDeps = defaultDeps): Promise<ViewingReminderResult> {
  const rows = await db.$queryRaw<Array<{ expired: number; reminded_24h: number; reminded_1h: number; outcome_prompts: number }>>`
    SELECT expired, reminded_24h, reminded_1h, outcome_prompts FROM public._viewing_tick()`;
  const r = rows[0];
  return {
    expired: Number(r?.expired ?? 0),
    reminded_24h: Number(r?.reminded_24h ?? 0),
    reminded_1h: Number(r?.reminded_1h ?? 0),
    outcome_prompts: Number(r?.outcome_prompts ?? 0),
    timestamp: now.toISOString(),
  };
}
