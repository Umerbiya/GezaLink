/**
 * Cron health (v2 S7.2): is every scheduled job still running, and running well?
 *
 * `POST /internal/cron/:job` writes one `cron_runs` row per call (`ok`, `failed`, `skipped` when its advisory lock was held), and
 * `GET /internal/cron/health` reads them back through `evaluateCronHealth`. The scheduler polls that route and alerts (see
 * `apps/scheduler/src/alerts.ts`); nothing here sends anything.
 *
 * A job is unhealthy when it is:
 *   - `stale`: no successful run within its `maxGapMinutes` (about two schedule intervals plus slack), counted from the later of its
 *     last success and the moment the log began, so a fresh deploy does not alert before a daily job has had its first chance;
 *   - `failing`: its latest run that was not skipped threw;
 *   - `stuck`: its advisory lock has been held longer than STUCK_LOCK_MINUTES, or its last STUCK_SKIP_STREAK runs were all skipped (the
 *     lock is held and nothing finishes).
 * The outbox is checked the same way: work that waited longer than OUTBOX_MAX_WAIT_MINUTES means the drain is not keeping up. A claim is a
 * lease (dec-8 M2): one older than the lease is taken again by the next drain, so a claim still standing a whole lease after it expired
 * (older than twice the lease) means no drain has run since, and the outbox is unhealthy.
 *
 * Parked jobs (dec-13 R4.1, AUD-012): a row the drain gave up on (`deferred_at`) used to be invisible. The report counts them
 * (`outbox.deferred`: how many, the oldest, per kind) and is unhealthy when a kind that HAS a handler has any, since that job was lost
 * after its retries and an Admin must replay or discard it (`/admin/system/jobs`). A kind the drain keeps parked on purpose
 * (`isDeferredKind`, `erpnext.*`) is neither counted nor a problem. This is separate from the backlog verdict (`outbox.healthy`).
 */

export const STUCK_LOCK_MINUTES = 15;
export const STUCK_SKIP_STREAK = 3;
export const OUTBOX_MAX_WAIT_MINUTES = 30;
/** How long `cron_runs` keeps a row. The health read prunes older ones. */
export const CRON_RUNS_KEEP_DAYS = 30;

export type CronRunOutcome = 'ok' | 'failed' | 'skipped';
export type CronRunRow = { job: string; started_at: Date; outcome: CronRunOutcome; error: string | null };
/** `held_since` is NULL when Postgres hides the holder's session from the caller (pg_stat_activity shows other roles' rows with empty columns). */
export type HeldLock = { lock_id: number; held_since: Date | null };

export type JobStatus = 'ok' | 'stale' | 'failing' | 'stuck';
export type JobHealth = {
  job: string;
  status: JobStatus;
  last_ok_at: string | null;
  last_run_at: string | null;
  last_error: string | null;
  /** Failed runs in a row, newest first, skipped runs not counted either way. */
  consecutive_failures: number;
  /** Skipped runs in a row, newest first. */
  consecutive_skips: number;
  lock_held_minutes: number | null;
  max_gap_minutes: number;
};

export type CronHealthReport = {
  healthy: boolean;
  checked_at: string;
  /** When `cron_runs` has its first row (in the window read); `null` when it has none yet. */
  log_since: string | null;
  jobs: JobHealth[];
  outbox: {
    oldest_pending_at: string | null;
    waiting_minutes: number | null;
    /** Rows claimed longer ago than the lease and not finished: the next drain takes them again. */
    stale_claims: number;
    /** The oldest of those claims. */
    oldest_stale_claim_at: string | null;
    healthy: boolean;
    /** Parked jobs of the kinds that are not kept parked on purpose. `healthy` is false while a kind with a handler has any. */
    deferred: { count: number; oldest_at: string | null; by_kind: Record<string, number>; healthy: boolean };
  };
};

/** One kind's parked rows, as the route reads them: how many, and since when the oldest has been parked. */
export type ParkedKindRow = { kind: string; count: number; oldest: Date };

export type CronHealthInput = {
  jobs: ReadonlyArray<{ job: string; lockId: number; maxGapMinutes: number }>;
  /** The recent runs of every job, any order. */
  runs: readonly CronRunRow[];
  locks: readonly HeldLock[];
  logSince: Date | null;
  oldestPendingOutbox: Date | null;
  /** Unfinished rows whose claim is past `leaseMinutes`: how many, and the oldest claim. */
  staleClaims: { count: number; oldestClaimedAt: Date | null; leaseMinutes: number };
  /** Parked rows (`deferred_at` set, never finished) per kind, every kind. */
  parked: readonly ParkedKindRow[];
  /** Kinds the drain parks on purpose (`isDeferredKind`): left out of the count. */
  isKeptParked: (kind: string) => boolean;
  /** Kinds with a registered handler (`JOB_HANDLERS`). */
  hasHandler: (kind: string) => boolean;
  now: Date;
};

const minutesBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;

export function evaluateCronHealth(input: CronHealthInput): CronHealthReport {
  const { now } = input;
  const byJob = new Map<string, CronRunRow[]>();
  for (const run of input.runs) {
    const list = byJob.get(run.job) ?? [];
    list.push(run);
    byJob.set(run.job, list);
  }

  const jobs = input.jobs.map(({ job, lockId, maxGapMinutes }): JobHealth => {
    const runs = (byJob.get(job) ?? []).slice().sort((a, b) => b.started_at.getTime() - a.started_at.getTime());
    const lastOk = runs.find((r) => r.outcome === 'ok') ?? null;
    const lastRun = runs[0] ?? null;

    let consecutiveSkips = 0;
    while (consecutiveSkips < runs.length && runs[consecutiveSkips].outcome === 'skipped') consecutiveSkips++;
    const attempted = runs.filter((r) => r.outcome !== 'skipped');
    let consecutiveFailures = 0;
    while (consecutiveFailures < attempted.length && attempted[consecutiveFailures].outcome === 'failed') consecutiveFailures++;
    const lastError = attempted[0]?.outcome === 'failed' ? attempted[0].error : null;

    const lock = input.locks.find((l) => l.lock_id === lockId) ?? null;
    // A lock whose holder cannot be seen counts as just taken: it is held, but nothing says for how long.
    const lockHeldMinutes = lock ? (lock.held_since ? Math.floor(minutesBetween(lock.held_since, now)) : 0) : null;

    // The clock for "stale" starts at the last success, or at the start of the log if the job has none in it yet.
    const clockFrom = lastOk?.started_at ?? input.logSince;
    const stale = clockFrom !== null && minutesBetween(clockFrom, now) > maxGapMinutes;

    let status: JobStatus = 'ok';
    if ((lockHeldMinutes !== null && lockHeldMinutes > STUCK_LOCK_MINUTES) || consecutiveSkips >= STUCK_SKIP_STREAK) status = 'stuck';
    else if (consecutiveFailures > 0) status = 'failing';
    else if (stale) status = 'stale';

    return {
      job,
      status,
      last_ok_at: lastOk?.started_at.toISOString() ?? null,
      last_run_at: lastRun?.started_at.toISOString() ?? null,
      last_error: lastError,
      consecutive_failures: consecutiveFailures,
      consecutive_skips: consecutiveSkips,
      lock_held_minutes: lockHeldMinutes,
      max_gap_minutes: maxGapMinutes,
    };
  });

  const waiting = input.oldestPendingOutbox ? Math.floor(minutesBetween(input.oldestPendingOutbox, now)) : null;
  const { staleClaims } = input;
  // Expired at claim + lease; a whole lease after that and it is still there, so nothing has reclaimed it.
  const claimOverdue = staleClaims.oldestClaimedAt !== null && minutesBetween(staleClaims.oldestClaimedAt, now) > 2 * staleClaims.leaseMinutes;
  const outboxHealthy = (waiting === null || waiting <= OUTBOX_MAX_WAIT_MINUTES) && !claimOverdue;

  const parked = input.parked.filter((p) => p.count > 0 && !input.isKeptParked(p.kind));
  const oldestParked = parked.reduce<Date | null>((min, p) => (min === null || p.oldest < min ? p.oldest : min), null);
  const deferred = {
    count: parked.reduce((n, p) => n + p.count, 0),
    oldest_at: oldestParked?.toISOString() ?? null,
    by_kind: Object.fromEntries(parked.slice().sort((a, b) => a.kind.localeCompare(b.kind)).map((p) => [p.kind, p.count])),
    healthy: !parked.some((p) => input.hasHandler(p.kind)),
  };

  return {
    healthy: outboxHealthy && deferred.healthy && jobs.every((j) => j.status === 'ok'),
    checked_at: now.toISOString(),
    log_since: input.logSince?.toISOString() ?? null,
    jobs,
    outbox: {
      oldest_pending_at: input.oldestPendingOutbox?.toISOString() ?? null,
      waiting_minutes: waiting,
      stale_claims: staleClaims.count,
      oldest_stale_claim_at: staleClaims.oldestClaimedAt?.toISOString() ?? null,
      healthy: outboxHealthy,
      deferred,
    },
  };
}

/** A run's error as stored: the message only, one line, at most 500 characters (the column's CHECK). */
export function cronErrorText(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.replace(/\s+/g, ' ').trim().slice(0, 500);
}
