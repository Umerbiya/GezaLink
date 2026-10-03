/**
 * `/internal/*` — the scheduler's surface. Migration plan §3.5:
 *
 *     /internal/cron/*       scheduler only, x-cron-secret
 *     /internal/jobs/drain   job_outbox drain
 *
 * ---------------------------------------------------------------------------
 * What Phase 3 owed here, and what Phase 9 added
 * ---------------------------------------------------------------------------
 * `apps/scheduler` (Phase 9) is the caller and retires `pg_cron`. Phase 3 built
 * the surface ahead of it, because the plan puts `/internal/*` in §3.5 and
 * because the portal's thirteen `/api/cron/*` route handlers are Next-bound:
 * they import `NextRequest`/`NextResponse`, and a Node scheduler cannot invoke
 * them once the portal stops being the thing with a public URL.
 *
 * The cron *logic* is not duplicated. Each route calls the same
 * `@Gezalink/api/cron/*` function the portal route calls, so there is one
 * implementation of every job and Phase 9 was a change of caller, not of
 * behaviour. The portal routes stay until Phase 7 removes the portal's own
 * `/api/cron/*` handlers.
 *
 * ---------------------------------------------------------------------------
 * Two things carried over deliberately from the portal routes
 * ---------------------------------------------------------------------------
 * - **The advisory lock.** Every portal cron route takes a distinct
 *   `pg_try_advisory_lock(<id>)` and returns 429 if it cannot. That is what makes
 *   a double-fire safe, and Appendix B's Phase 9 test is literally "idempotent on
 *   double-fire". The ids are copied from the portal routes so the two callers
 *   contend on the *same* lock — otherwise running both during the transition
 *   would let a job run twice concurrently, which is exactly what the lock exists
 *   to prevent.
 * - **`x-cron-secret`, compared in constant time.** `isAuthorizedCron` in the
 *   portal accepts the header or `Authorization: Bearer`. Both are accepted here.
 *
 * And one thing corrected: with `CRON_SECRET` unset these routes refuse
 * *everything* rather than allowing everything. An unauthenticated endpoint that
 * can expire offers and move money through payouts is not an acceptable
 * dev convenience.
 */

import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@Gezalink/database';

import { INTERNAL_ERROR } from '../../errors.ts';

/**
 * Job name → { advisory lock id, the `@Gezalink/api/cron/*` entry point }.
 *
 * Lock ids are transcribed from the portal's `api/cron/<job>/route.ts` handlers.
 * They
 * must stay identical: two different ids for the same job means the lock stops
 * being a lock while both callers exist.
 *
 * The runner is imported lazily, per request. Eagerly importing thirteen cron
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
type CronJob = { lockId: number; load: () => Promise<() => Promise<unknown>> };

const CRON_JOBS: Record<string, CronJob> = {
  'listing-lifecycle': {
    lockId: 2001,
    load: async () => (await import('@Gezalink/api/cron/listing-lifecycle')).processListingLifecycleCron,
  },
  'boost-expiry': {
    lockId: 2002,
    load: async () => (await import('@Gezalink/api/cron/boost-expiry')).processBoostExpiryCron,
  },
  'lease-renewal': {
    lockId: 2003,
    load: async () => (await import('@Gezalink/api/cron/lease-renewal')).processLeaseRenewalCron,
  },
  'fomo-closeout': {
    lockId: 2004,
    load: async () => (await import('@Gezalink/api/cron/fomo-closeout')).processFomoCloseoutCron,
  },
  // 2005 was `sla-breach`, deleted in Phase 2.9 (the intake SLA is derived at read
  // time, so nothing writes a breach flag). The id is retired, not reused: the
  // portal's legacy route and any in-flight scheduler build still know it.
  'notify-saved-searches': {
    lockId: 2006,
    load: async () => (await import('@Gezalink/api/cron/notify-saved-searches')).processSavedSearchesCron,
  },
  /**
   * 2007, not the portal's 2009 — see COLLIDING_LOCK_IDS below.
   */
  'mirror-to-r2': {
    lockId: 2007,
    load: async () => (await import('@Gezalink/api/cron/mirror-to-r2')).runMirrorToR2Cron,
  },
  'media-reconcile': {
    lockId: 2008,
    load: async () => (await import('@Gezalink/api/cron/media-reconcile')).runMediaReconcileCron,
  },
  // Renamed from `contact-attempt-expiry` in Phase 2.9; lock 2009 kept.
  'inquiry-expiry': {
    lockId: 2009,
    load: async () => (await import('@Gezalink/api/cron/inquiry-expiry')).runInquiryExpiryCron,
  },
  'showing-reminder': {
    lockId: 2010,
    load: async () => (await import('@Gezalink/api/cron/showing-reminder')).runShowingReminderCron,
  },
  /**
   * Lock registry — ids in use: 1001 notifications; 2001-2004 listing-lifecycle,
   * boost-expiry, lease-renewal, fomo-closeout; 2006 notify-saved-searches; 2007
   * mirror-to-r2; 2008 media-reconcile; 2009 inquiry-expiry; 2010 showing-reminder;
   * 2011 offer-expiry; 2012 reserve-expiry; 2013 requirement-expiry (Phase 2.9).
   * Retired, do not reuse: 2005 (sla-breach). Next free: 2014.
   */
  'requirement-expiry': {
    lockId: 2013,
    load: async () => (await import('@Gezalink/api/cron/requirement-expiry')).runRequirementExpiryCron,
  },
  'offer-expiry': {
    lockId: 2011,
    load: async () => (await import('@Gezalink/api/cron/offer-expiry')).runOfferSlaCron,
  },
  'reserve-expiry': {
    lockId: 2012,
    load: async () => (await import('@Gezalink/api/cron/reserve-expiry')).runReserveExpiryCron,
  },
  /**
   * `notifications` — the notification-retry pass, portal lock 1001 — was
   * deliberately absent through Phase 3 because `processNotificationRetries()`
   * lived in `packages/api/src/notifications.ts`, which carries `'use server'`
   * and a top-level `import { revalidatePath } from 'next/cache'`: unimportable
   * from a plain Node process, the exact constraint phase-2-findings §3.1 hit
   * with `sendSms`. Phase 9 does the same extraction `sms.ts` did: the retry
   * worker plus the Telegram/WhatsApp senders now live in
   * `packages/api/src/cron/notification-retry.ts`, with no `'use server'` and
   * no `next/*` import, and `notifications.ts` imports them back so there is
   * one copy of each. `docs/api/phase-3-findings.md` §5 records the original
   * constraint.
   */
  notifications: {
    lockId: 1001,
    load: async () => (await import('@Gezalink/api/cron/notification-retry')).processNotificationRetries,
  },
};

/**
 * The portal gives `contact-attempt-expiry` and `mirror-to-r2` **the same
 * advisory lock id, 2009** — and `apps/portal/cron-entry.ts` dispatches both on
 * the same five-minute trigger (`*\/5 * * * *`), concurrently, through one
 * `Promise.all`.
 *
 * So on every five-minute tick they contend: one takes the lock, the other gets
 * `pg_try_advisory_lock` = false, returns 429 and **does not run at all**. Which
 * one loses is a race. Both have been firing at roughly half their intended rate
 * since the ids were assigned, with no error anywhere — the 429 is the documented
 * "already running" response.
 *
 * This is a live bug in the portal, not something Phase 3 introduces; it is
 * recorded here because this table is where the ids are collected and the
 * collision becomes visible. `mirror-to-r2` takes the unused 2007 here, and the
 * portal route is corrected to match so the two callers contend on the same lock
 * per job — which is the property that makes running both during the Phase 7/9
 * transition safe. See `docs/api/phase-3-findings.md` §4.
 */
export const COLLIDING_LOCK_IDS = { portal: 2009, jobs: ['inquiry-expiry', 'mirror-to-r2'] } as const;

export const CRON_JOB_NAMES = Object.keys(CRON_JOBS);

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
     * timeout is generous because some jobs (`media-reconcile`,
     * `mirror-to-r2`) walk R2 listings and can run well past Prisma's 5s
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
    return prisma.$transaction(
      async (tx) => {
        const [{ locked }] = await tx.$queryRaw<[{ locked: boolean }]>`
          SELECT pg_try_advisory_lock(${spec.lockId}) as locked
        `;
        if (!locked) {
          // Same 429 the portal routes return. A double-fire is not an error, it is
          // the scheduler being careful; the caller should not retry.
          return reply.code(429).send({ data: null, error: 'already_running', message: 'already_running' });
        }

        try {
          const run = await spec.load();
          const result = await run();
          return reply.send({ data: { job, ...(result as object) }, error: null });
        } catch (error) {
          req.log.error({ err: error, job }, 'cron job failed');
          return reply.code(INTERNAL_ERROR.status).send(INTERNAL_ERROR.body);
        } finally {
          await tx.$executeRaw`SELECT pg_advisory_unlock(${spec.lockId})`;
        }
      },
      { maxWait: 10_000, timeout: 300_000 },
    );
  });

  /**
   * Drain `public.job_outbox` — the durable queue Phase 1 created as the `pg_net`
   * replacement (plan §1.4).
   *
   * Phase 3 provides the endpoint and the claim/complete protocol; the *handlers*
   * for each `kind` arrive with the phases that produce them (Phase 6's
   * `search_index`, the media pipeline's `watermark` if it is ever revived). An
   * unknown kind is therefore left **unclaimed and counted**, never marked done —
   * discarding work because this build does not recognise it yet would defeat the
   * point of making the queue durable.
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

    try {
      const claimed = await prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRawUnsafe<Array<{ id: bigint; kind: string }>>(
          `SELECT id, kind FROM public.job_outbox
             WHERE done_at IS NULL AND claimed_at IS NULL
             ORDER BY created_at
             LIMIT $1
             FOR UPDATE SKIP LOCKED`,
          limit,
        );
        if (rows.length === 0) return [];
        await tx.$executeRawUnsafe(
          `UPDATE public.job_outbox
              SET claimed_at = now(), attempts = attempts + 1
            WHERE id = ANY($1::bigint[])`,
          rows.map((r) => r.id),
        );
        return rows;
      });

      // No handler registry yet — release the claim so the next drain (or the
      // phase that adds the handler) picks the work up again.
      if (claimed.length > 0) {
        await prisma.$executeRawUnsafe(
          `UPDATE public.job_outbox
              SET claimed_at = NULL,
                  last_error = 'no handler registered for this kind in Phase 3'
            WHERE id = ANY($1::bigint[])`,
          claimed.map((r) => r.id),
        );
      }

      const byKind: Record<string, number> = {};
      for (const row of claimed) byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;

      return reply.send({
        data: { claimed: claimed.length, handled: 0, deferred: claimed.length, byKind },
        error: null,
      });
    } catch (error) {
      req.log.error({ err: error }, 'job_outbox drain failed');
      return reply.code(INTERNAL_ERROR.status).send(INTERNAL_ERROR.body);
    }
  });
}
