/**
 * `/internal/*` — the scheduler's surface:
 *
 *     /internal/cron/*       scheduler only, x-cron-secret
 *     /internal/jobs/drain   job_outbox drain
 *
 * `apps/scheduler` is the caller. This is the **only** cron dispatcher (the
 * portal has no cron routes); every job's logic lives once, in
 * `@Gezalink/api/cron/*`.
 *
 * Two rules a change here must not break:
 * - **The advisory lock.** Every job takes a distinct
 *   `pg_try_advisory_xact_lock(<id>)` and returns 429 if it cannot. That is what
 *   makes a double-fire safe. Keep the ids distinct per job (registry below).
 * - **`x-cron-secret`, compared in constant time.** The header or
 *   `Authorization: Bearer` is accepted. With `CRON_SECRET` unset these routes
 *   refuse *everything* rather than allowing everything: an unauthenticated
 *   endpoint that can expire offers and subscriptions is not an acceptable dev
 *   convenience.
 */

import { drain, type DrainStore } from '../../jobs/drain.ts';
import { isDeferredKind, JOB_HANDLERS, OUTBOX_LEASE_MINUTES } from '../../jobs/handlers.ts';
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@Gezalink/database';

import { INTERNAL_ERROR } from '../../errors.ts';
import { CRON_RUNS_KEEP_DAYS, cronErrorText, evaluateCronHealth, type CronRunOutcome, type CronRunRow, type HeldLock, type ParkedKindRow } from '../../cron-health.ts';

/**
 * Job name → { advisory lock id, the `@Gezalink/api/cron/*` entry point }.
 *
 * Lock ids must stay distinct per job and stable across deploys: an in-flight
 * run during a rolling restart holds the old id.
 *
 * The runner is imported lazily, per request. Eagerly importing seven cron
 * modules — each of which pulls in notifications, media, storage and Prisma —
 * would add seconds to boot and load code that a request-serving process may
 * never execute.
 *
 * Every module reachable from here carries `import 'server-only'` somewhere
 * in its tree — a Next-bundler convention, meaningless under plain Node. This
 * process must be started with `tsx --conditions=react-server` (see
 * `package.json`'s `dev`/`start` scripts) or every one of these imports
 * throws and every job here 500s — which is exactly what happened,
 * silently, until `docs/api/phase-9-findings.md` §0.1 caught it with a real
 * request instead of the auth-only assertions `route-surface.test.ts` had.
 */
type CronJob = {
  lockId: number;
  /**
   * S7.2: the longest wait between two successful runs before GET /internal/cron/health calls the job `stale`. About two of its
   * schedule's intervals (apps/scheduler/src/schedule.ts) plus slack: 20 for every five minutes, 45 for every fifteen, 130 for
   * hourly, and 1500 (25 hours: one missed day) for daily. `schedule.test.ts` holds each to at least min(2 intervals, interval + 1 h).
   */
  maxGapMinutes: number;
  /**
   * R4.2: how long the route lets this job's transaction live (Prisma's `$transaction` `timeout`). Explicit per job, so a slow job is a
   * decision written down here and not a default nobody looked at.
   *
   * **A job's own work budget must be smaller.** The job's lock is transaction-scoped (see the handler below), so it ends with this transaction. A job that
   * does its work through the global `prisma` client (nearly all of them: they do not use the route's `tx`) is not stopped when the transaction
   * times out: the lock is released and `cron_runs` records `failed`, while the job keeps running unlocked, and a second trigger could overlap it
   * (dec-13 AUD-013). So a job that can run long takes a budget (`notify-saved-searches`: `SAVED_SEARCH_BUDGET_MS`, 4 minutes), stops starting
   * work past it and reports `budget_exhausted`; `cron-timeouts.test.ts` holds each such budget under its `timeoutMs`.
   */
  timeoutMs: number;
  load: () => Promise<() => Promise<unknown>>;
};

/** The transaction timeout every job had before R4.2 made it explicit. */
const DEFAULT_TIMEOUT_MS = 300_000;

const CRON_JOBS: Record<string, CronJob> = {
  'listing-lifecycle': {
    lockId: 2001,
    maxGapMinutes: 1500,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/listing-lifecycle')).processListingLifecycleCron,
  },
  // 2005 was `sla-breach`, deleted in Phase 2.9 (the intake SLA is derived at read
  // time, so nothing writes a breach flag). The id is retired, not reused: the
  // portal's legacy route and any in-flight scheduler build still know it.
  'notify-saved-searches': {
    lockId: 2006,
    maxGapMinutes: 130,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/notify-saved-searches')).processSavedSearchesCron,
  },
  // 2007 was `mirror-to-r2` (Supabase → R2 catch-up sweep), deleted in Phase 12.
  // The id is retired, not reused.
  'media-reconcile': {
    lockId: 2008,
    maxGapMinutes: 1500,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/media-reconcile')).runMediaReconcileCron,
  },
  // v2 S3.4: the daily badge cache ("responds quickly"; trust badges are derived on read) and the document end dates.
  'badge-refresh': {
    lockId: 2015,
    maxGapMinutes: 1500,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/badge-refresh')).processBadgeRefreshCron,
  },
  'verification-expiry': {
    lockId: 2016,
    maxGapMinutes: 1500,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/verification-expiry')).processVerificationExpiryCron,
  },
  // v2 S4.2: the order payment window (72h default) and the manual-bank receipt flow's expiry side.
  'order-expiry': {
    lockId: 2017,
    maxGapMinutes: 130,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/order-expiry')).processOrderExpiryCron,
  },
  // v2 S4.5: the returning boost-expiry job: ends and starts boosts, warns before one ends, and (folded in from S4.3's
  // entitlement-expiry) expires unspent stock. Its own lock id: 2002 is the retired v1 job and is never reused.
  'boost-expiry': {
    lockId: 2019,
    maxGapMinutes: 20,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/boost-expiry')).processBoostExpiryCron,
  },
  // v2 S4.6: periods that ended (past due, cancelled), grace that ran out (lapsed, overflow listings paused), downgrades, the
  // month's boost credits, and the T-7 / T-1 renewal orders and reminders.
  'subscription-cycle': {
    lockId: 2020,
    maxGapMinutes: 130,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/subscription-cycle')).processSubscriptionCycleCron,
  },
  // v2 S5.1: the email digest of chat messages unread for 12 hours, and the 90-day purge of a deleted account's messages (decision Q8).
  'message-digest': {
    lockId: 2021,
    maxGapMinutes: 130,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/message-digest')).processMessageDigestCron,
  },
  // v2 S5.2: open offers whose other side did not move in `offer_response_hours` (72 by default) expire, and the thread says so. The v1 job of the
  // same name (2011) is retired; this one has its own lock id.
  'offer-expiry': {
    lockId: 2022,
    maxGapMinutes: 45,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/offer-expiry')).processOfferExpiryCron,
  },
  // v2 S5.3: the viewings' clock. Expires requests that can no longer be confirmed, sends the T-24h and T-1h reminders to both people and
  // asks the lister to record the outcome. It replaces the retired v1 reminder job (2010); this one has its own lock id.
  'viewing-reminder': {
    lockId: 2023,
    maxGapMinutes: 20,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/viewing-reminder')).processViewingReminderCron,
  },
  // v2 S5.4: folds the last days of the append-only `listing_events` into `listing_daily_stats` (the lister analytics) and keeps the month
  // partitions of the event log ahead of the clock.
  'stats-rollup': {
    lockId: 2024,
    maxGapMinutes: 130,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/stats-rollup')).processStatsRollupCron,
  },
  /**
   * Lock registry — ids in use: 1001 notifications; 2001 listing-lifecycle;
   * 2006 notify-saved-searches; 2008 media-reconcile; 2015 badge-refresh; 2016 verification-expiry;
   * 2017 order-expiry; 2019 boost-expiry; 2020 subscription-cycle; 2021 message-digest; 2022 offer-expiry; 2023 viewing-reminder; 2024 stats-rollup.
   * Retired, do not reuse: 2002 (the v1 boost-expiry), 2018 (entitlement-expiry, folded into boost-expiry in S4.5), 2003 (lease-renewal),
   * 2004 (fomo-closeout), 2005 (sla-breach), 2007 (mirror-to-r2),
   * 2009 (inquiry-expiry), 2010 (showing-reminder), 2011 (offer-expiry),
   * 2012 (reserve-expiry), 2013 (requirement-expiry), 2014 (advisor-backfill).
   * 2002, 2010 and 2011 were removed in v2 S2.2: they ran only against tables
   * that moved to archive_v1 (boost-expiry returned in S4.5 under 2019, offer-expiry in
   * S5.2 under 2022, showing-reminder as viewing-reminder in S5.3 under 2023). Next free: 2025.
   */
  /**
   * `notifications` — the notification-retry pass, lock 1001. Its logic is in
   * `packages/api/src/cron/notification-retry.ts`, which has no `'use server'`
   * and no `next/*` import so a plain Node process can load it;
   * `notifications.ts` imports it back, so there is one copy.
   */
  notifications: {
    lockId: 1001,
    maxGapMinutes: 45,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    load: async () => (await import('@Gezalink/api/cron/notification-retry')).processNotificationRetries,
  },
};

/** The Postgres side of the drain. `job_outbox` is service_role-only, so this is plain Prisma. */
const prismaDrainStore: DrainStore = {
  async claim(limit, kinds, leaseMinutes = OUTBOX_LEASE_MINUTES) {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe<Array<{ id: bigint; kind: string; payload: Record<string, unknown>; attempts: number }>>(
        `SELECT id, kind, payload, attempts FROM public.job_outbox
           WHERE done_at IS NULL AND deferred_at IS NULL
             AND (claimed_at IS NULL OR claimed_at < now() - make_interval(mins => $3::integer))
             AND ($2::text[] IS NULL OR kind = ANY($2::text[]))
           ORDER BY created_at
           LIMIT $1
           FOR UPDATE SKIP LOCKED`,
        limit,
        kinds ?? null,
        leaseMinutes,
      );
      if (rows.length === 0) return [];
      await tx.$executeRawUnsafe(
        `UPDATE public.job_outbox SET claimed_at = now(), attempts = attempts + 1 WHERE id = ANY($1::bigint[])`,
        rows.map((r) => r.id),
      );
      return rows.map((r) => ({ ...r, attempts: r.attempts + 1 }));
    });
  },
  async markDone(id) {
    await prisma.$executeRawUnsafe(`UPDATE public.job_outbox SET done_at = now(), last_error = NULL WHERE id = $1`, id);
  },
  async markDeferred(id, reason) {
    await prisma.$executeRawUnsafe(
      `UPDATE public.job_outbox SET deferred_at = now(), claimed_at = NULL, last_error = $2 WHERE id = $1`,
      id,
      reason,
    );
  },
  async release(id, error) {
    await prisma.$executeRawUnsafe(`UPDATE public.job_outbox SET claimed_at = NULL, last_error = $2 WHERE id = $1`, id, error);
  },
};

export const CRON_JOB_NAMES = Object.keys(CRON_JOBS);

/** Each job's transaction timeout (R4.2), for `cron-timeouts.test.ts`. */
export const CRON_JOB_TIMEOUTS_MS: Readonly<Record<string, number>> = Object.fromEntries(Object.entries(CRON_JOBS).map(([job, spec]) => [job, spec.timeoutMs]));

/**
 * One `cron_runs` row per call (S7.2), written after the run and outside its transaction, so a job that threw (and rolled back) still
 * leaves its row. A failure to write it is logged and never fails the call: the run itself already happened.
 */
async function recordCronRun(req: FastifyRequest, job: string, startedAt: Date, outcome: CronRunOutcome, error: unknown = null): Promise<void> {
  try {
    await prisma.$executeRaw`
      INSERT INTO public.cron_runs (job, started_at, finished_at, outcome, error)
      VALUES (${job}, ${startedAt}, now(), ${outcome}, ${error === null ? null : cronErrorText(error)})`;
  } catch (err) {
    req.log.warn({ err, job }, 'cron run not recorded');
  }
}

/**
 * Constant-time secret comparison.
 *
 * `a === b` on a secret leaks its length and, in principle, its prefix through
 * timing. The length check first is unavoidable (and not secret-dependent in any
 * useful way, since the length of `CRON_SECRET` is a deployment detail), but the
 * bytes themselves are compared without an early exit.
 */
function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isAuthorizedCron(req: FastifyRequest): boolean {
  const expected = process.env.CRON_SECRET;
  // Fail closed: no configured secret means no caller can be authorized. The
  // portal's equivalent allowed everything in that case.
  if (!expected) return false;

  const header = req.headers['x-cron-secret'];
  const headerValue = Array.isArray(header) ? header[0] : header;
  if (typeof headerValue === 'string' && secretMatches(headerValue, expected)) return true;

  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
    return secretMatches(authorization.slice('Bearer '.length), expected);
  }
  return false;
}

const UNAUTHORIZED = { data: null, error: 'unauthorized', message: 'unauthorized' };

export async function registerInternalRoutes(app: FastifyInstance): Promise<void> {
  /**
   * `POST`, not `GET`.
   *
   * The portal's routes are `GET` because Cloudflare's `scheduled` handler
   * synthesises a `Request` with no method control. A Node scheduler has no such
   * constraint, and these are not reads: they expire offers, move listings
   * between states and create payout rows. A `GET` that mutates is one prefetch
   * or one crawler away from firing a job.
   */
  app.post('/cron/:job', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isAuthorizedCron(req)) return reply.code(401).send(UNAUTHORIZED);

    const { job } = req.params as { job: string };
    const spec = CRON_JOBS[job];
    if (!spec) {
      return reply.code(404).send({ data: null, error: 'not_found', message: 'not_found' });
    }

    /**
     * (History: until S7.2 the lock was `pg_try_advisory_lock`/`pg_advisory_unlock`;
     * it is now transaction-scoped, see below. The reasoning about pinning one
     * connection still applies to the transaction that holds it.)
     *
     * `pg_try_advisory_lock`/`pg_advisory_unlock` are session-scoped: the lock
     * belongs to whichever physical backend connection ran the `SELECT`, and
     * only that same connection's `pg_advisory_unlock` releases it. The lock
     * and unlock used to be two independent top-level `prisma.$queryRaw`/
     * `$executeRaw` calls — each one an independent checkout from the shared
     * pool — with nothing pinning either of them, or the job body in between,
     * to the same connection. That leaves a theoretical window: if the lock
     * query's connection were returned to the pool before the job finishes, a
     * second caller could be handed that same connection for its own lock
     * attempt, which re-acquires a lock its own session already holds
     * (Postgres advisory locks are re-entrant per session) and reports
     * success. `$transaction` pins one connection for the lock, the job
     * body's call, and the unlock, closing that window outright rather than
     * relying on the pool happening not to reuse the connection mid-job. The
     * timeout is generous because some jobs (`media-reconcile`)
     * walk R2 listings and can run well past Prisma's 5s
     * interactive-transaction default.
     *
     * (Investigated as part of Phase 9 after an early version of a
     * double-fire test looked like it had caught this in the wild — it
     * hadn't: `pg_backend_pid()` logging showed the two calls never actually
     * overlapped at the database, so that test was rewritten to hold the
     * lock deterministically instead of racing for it. See
     * `docs/api/phase-9-findings.md` §0.2 for the full story and why this
     * hardening is worth keeping regardless.)
     */
    const startedAt = new Date();
    let outcome: CronRunOutcome = 'ok';
    let failure: unknown = null;
    const response = await prisma.$transaction(
      async (tx) => {
        // Transaction-scoped (S7.2): the lock ends with this transaction whatever happens to it. The session lock it replaced was
        // released by a `pg_advisory_unlock` in `finally`, inside this same transaction; a job that outlived the timeout below left
        // that unlock to run in a dead transaction, and the lock stayed on the pooled connection, so the job answered 429 for good.
        const [{ locked }] = await tx.$queryRaw<[{ locked: boolean }]>`
          SELECT pg_try_advisory_xact_lock(${spec.lockId}) as locked
        `;
        if (!locked) {
          // Same 429 the portal routes return. A double-fire is not an error, it is
          // the scheduler being careful; the caller should not retry.
          outcome = 'skipped';
          return { status: 429, body: { data: null, error: 'already_running', message: 'already_running' } };
        }

        try {
          const run = await spec.load();
          const result = await run();
          // R4.2: what the job reports (the saved-search alerts: scanned, due, alerted, budget_exhausted) is in the response the scheduler
          // logs and in the server log here. `cron_runs` has no result column; a budget stop is `ok`, not `failed`.
          req.log.info({ job, result }, 'cron job finished');
          return { status: 200, body: { data: { job, ...(result as object) }, error: null } };
        } catch (error) {
          req.log.error({ err: error, job }, 'cron job failed');
          outcome = 'failed';
          failure = error;
          return { status: INTERNAL_ERROR.status, body: INTERNAL_ERROR.body };
        }
      },
      { maxWait: 10_000, timeout: spec.timeoutMs },
    ).catch((error: unknown) => {
      // The transaction itself failed (no connection in `maxWait`, or the job outlived `timeout`).
      req.log.error({ err: error, job }, 'cron job failed');
      outcome = 'failed';
      failure = error;
      return { status: INTERNAL_ERROR.status, body: INTERNAL_ERROR.body };
    });
    await recordCronRun(req, job, startedAt, outcome, failure);
    return reply.code(response.status).send(response.body);
  });

  /**
   * Cron health (S7.2), for the scheduler's alerts: per job `ok`, `stale`, `failing` or `stuck` (rules in `../../cron-health.ts`), and
   * the outbox's oldest waiting row. Always 200 when it could be computed; `healthy` is the verdict. Cron-secret only. It also prunes
   * `cron_runs` past CRON_RUNS_KEEP_DAYS.
   */
  app.get('/cron/health', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isAuthorizedCron(req)) return reply.code(401).send(UNAUTHORIZED);
    try {
      await prisma.$executeRaw`DELETE FROM public.cron_runs WHERE started_at < now() - make_interval(days => ${CRON_RUNS_KEEP_DAYS}::integer)`;
      // The last 20 runs of each job are enough for every rule; the last success is read on its own, however old.
      const runs = await prisma.$queryRaw<CronRunRow[]>`
        SELECT job, started_at, outcome, error FROM (
          SELECT r.*, row_number() OVER (PARTITION BY r.job ORDER BY r.started_at DESC) AS n FROM public.cron_runs r) x
         WHERE n <= 20
        UNION
        SELECT DISTINCT ON (job) job, started_at, outcome, error FROM public.cron_runs WHERE outcome = 'ok' ORDER BY job, started_at DESC`;
      const [{ since }] = await prisma.$queryRaw<[{ since: Date | null }]>`SELECT min(started_at) AS since FROM public.cron_runs`;
      const locks = await prisma.$queryRaw<HeldLock[]>`
        SELECT l.objid::integer AS lock_id, coalesce(a.xact_start, a.backend_start) AS held_since
          FROM pg_locks l LEFT JOIN pg_stat_activity a ON a.pid = l.pid
         WHERE l.locktype = 'advisory' AND l.granted AND l.classid = 0 AND l.objsubid = 1
           AND l.objid = ANY(${Object.values(CRON_JOBS).map((j) => j.lockId)}::integer[])`;
      const [{ oldest }] = await prisma.$queryRaw<[{ oldest: Date | null }]>`
        SELECT min(created_at) AS oldest FROM public.job_outbox WHERE done_at IS NULL AND deferred_at IS NULL`;
      // Claims past their lease: the next drain takes them again, so one that is still here a whole lease later means no drain ran.
      const [stale] = await prisma.$queryRaw<[{ stale: number; oldest_claimed: Date | null }]>`
        SELECT count(*)::int AS stale, min(claimed_at) AS oldest_claimed FROM public.job_outbox
         WHERE done_at IS NULL AND deferred_at IS NULL AND claimed_at < now() - make_interval(mins => ${OUTBOX_LEASE_MINUTES}::integer)`;
      // Parked jobs (dec-13 R4.1): rows the drain gave up on. The evaluator leaves out the kinds kept parked on purpose.
      const parked = await prisma.$queryRaw<ParkedKindRow[]>`
        SELECT kind, count(*)::int AS count, min(deferred_at) AS oldest FROM public.job_outbox
         WHERE deferred_at IS NOT NULL AND done_at IS NULL GROUP BY kind`;
      const report = evaluateCronHealth({
        jobs: Object.entries(CRON_JOBS).map(([job, spec]) => ({ job, lockId: spec.lockId, maxGapMinutes: spec.maxGapMinutes })),
        runs,
        locks,
        logSince: since,
        oldestPendingOutbox: oldest,
        staleClaims: { count: stale.stale, oldestClaimedAt: stale.oldest_claimed, leaseMinutes: OUTBOX_LEASE_MINUTES },
        parked,
        isKeptParked: isDeferredKind,
        hasHandler: (kind) => Object.hasOwn(JOB_HANDLERS, kind),
        now: new Date(),
      });
      return reply.send({ data: report, error: null });
    } catch (error) {
      req.log.error({ err: error }, 'cron health failed');
      return reply.code(INTERNAL_ERROR.status).send(INTERNAL_ERROR.body);
    }
  });

  /**
   * Drain `public.job_outbox` — the durable queue Phase 1 created as the `pg_net`
   * replacement (plan §1.4).
   *
   * The claim/handle/complete protocol is `../../jobs/drain.ts`; the kind -> handler
   * registry is `../../jobs/handlers.ts` (P3.6). An unknown kind is never marked done
   * (discarding work this build does not recognise would defeat the point of a durable
   * queue): `erpnext.*` is parked with `deferred_at` for replay, anything else is
   * released unclaimed and counted.
   *
   * `FOR UPDATE SKIP LOCKED` is what makes two schedulers safe.
   *
   * `job_outbox` is `service_role`-only (RLS on, no policy, no grant to
   * anon/authenticated), so this deliberately does **not** use `withUser` — that
   * would switch to `authenticated` and see nothing. It uses the plain Prisma
   * connection, which starts its session as `service_role` (see the startup-role
   * note in `packages/database/src/client.ts`). Before that role was set this route
   * returned 500 on every call with `42501 permission denied for table job_outbox`,
   * which is how the whole NOINHERIT consequence was found — findings §2.
   */
  app.post('/jobs/drain', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isAuthorizedCron(req)) return reply.code(401).send(UNAUTHORIZED);

    const body = (req.body ?? {}) as { limit?: number };
    const limit = Math.min(Math.max(Number(body.limit ?? 50), 1), 500);
    // `?kinds=message.push` drains only those kinds (S5.1: chat pushes run every minute, the rest every five).
    const rawKinds = (req.query as { kinds?: unknown } | undefined)?.kinds;
    const kinds = typeof rawKinds === 'string' && rawKinds ? rawKinds.split(',').map((k) => k.trim()).filter(Boolean) : undefined;

    try {
      const result = await drain(prismaDrainStore, JOB_HANDLERS, limit, kinds);
      return reply.send({ data: result, error: null });
    } catch (error) {
      req.log.error({ err: error }, 'job_outbox drain failed');
      return reply.code(INTERNAL_ERROR.status).send(INTERNAL_ERROR.body);
    }
  });

  /**
   * Monitoring view of the outbox: per kind, how many rows are pending, in flight, done,
   * deferred (kept for replay), failing (released with an error) and `stale_claims` (in flight past the lease, so the next drain takes
   * them again; a drain that died mid-batch leaves these). Cron-secret only.
   */
  app.get('/jobs/stats', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isAuthorizedCron(req)) return reply.code(401).send(UNAUTHORIZED);
    try {
      const rows = await prisma.$queryRawUnsafe<
        Array<{ kind: string; pending: number; in_flight: number; stale_claims: number; done: number; deferred: number; failing: number; oldest_pending: Date | null }>
      >(
        `SELECT kind,
                count(*) FILTER (WHERE done_at IS NULL AND deferred_at IS NULL AND claimed_at IS NULL)::int AS pending,
                count(*) FILTER (WHERE done_at IS NULL AND deferred_at IS NULL AND claimed_at IS NOT NULL)::int AS in_flight,
                count(*) FILTER (WHERE done_at IS NULL AND deferred_at IS NULL AND claimed_at < now() - make_interval(mins => $1::integer))::int AS stale_claims,
                count(*) FILTER (WHERE done_at IS NOT NULL)::int AS done,
                count(*) FILTER (WHERE deferred_at IS NOT NULL AND done_at IS NULL)::int AS deferred,
                count(*) FILTER (WHERE done_at IS NULL AND deferred_at IS NULL AND last_error IS NOT NULL)::int AS failing,
                min(created_at) FILTER (WHERE done_at IS NULL AND deferred_at IS NULL) AS oldest_pending
           FROM public.job_outbox GROUP BY kind ORDER BY kind`,
        OUTBOX_LEASE_MINUTES,
      );
      return reply.send({ data: { kinds: rows }, error: null });
    } catch (error) {
      req.log.error({ err: error }, 'job_outbox stats failed');
      return reply.code(INTERNAL_ERROR.status).send(INTERNAL_ERROR.body);
    }
  });
}
