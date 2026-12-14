/**
 * `GET /ready` — readiness, as opposed to `/health` (R4.3, AUD-034).
 *
 * `/health` stays a cheap liveness check: it answers `{ ok: true }` from the process alone, touches nothing and never fails
 * because a dependency is slow. `/ready` asks the two things a request needs: Postgres (`SELECT 1` through the pool) and Redis
 * (`PING`), each with a short timeout, and answers 503 when either fails. The compose healthcheck points here, so a container
 * whose database is unreachable stops reporting healthy.
 *
 * Docker only REPORTS `unhealthy`; `restart: unless-stopped` does not restart on it. That is wanted: a database blip must not
 * become a restart storm, and the container serves again by itself when the dependency returns (the next probe passes).
 *
 * Redis with no `REDIS_URL` is `skipped`, not failed (dev runs without a container); production refuses to boot without it
 * (`env.ts`), so a skipped check cannot happen there.
 *
 * The body names each check `ok`, `fail` or `skipped` and nothing else: the reason (a host, a port) goes to the log, because
 * this route can be reached from outside. The log is written on transitions only (the first failure and the recovery), never
 * per probe: a healthcheck runs every 15 seconds.
 */

import type { FastifyInstance } from 'fastify';

/** The longest either dependency may take before the check counts as failed. */
export const READINESS_TIMEOUT_MS = 2_000;

export type CheckStatus = 'ok' | 'fail' | 'skipped';

export type Probes = {
  /** Resolves when the database answered; rejects (or never settles) when it did not. */
  database: () => Promise<void>;
  /** As `database`; resolves immediately with `'skipped'` when no Redis is configured. */
  redis: () => Promise<void | 'skipped'>;
};

export type ReadinessReport = {
  ready: boolean;
  checks: { database: CheckStatus; redis: CheckStatus };
  /** Never sent to the client: for the transition log. */
  errors: { database?: string; redis?: string };
};

async function run(probe: () => Promise<void | 'skipped'>, timeoutMs: number): Promise<{ status: CheckStatus; error?: string }> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    const outcome = await Promise.race([probe(), timeout]);
    return { status: outcome === 'skipped' ? 'skipped' : 'ok' };
  } catch (error) {
    return { status: 'fail', error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function checkReadiness(probes: Probes, timeoutMs: number = READINESS_TIMEOUT_MS): Promise<ReadinessReport> {
  const [database, redis] = await Promise.all([run(probes.database, timeoutMs), run(probes.redis, timeoutMs)]);
  const errors: ReadinessReport['errors'] = {};
  if (database.error) errors.database = database.error;
  if (redis.error) errors.redis = redis.error;
  return {
    ready: database.status !== 'fail' && redis.status !== 'fail',
    checks: { database: database.status, redis: redis.status },
    errors,
  };
}

type Logger = { warn: (obj: object, msg: string) => void; info: (obj: object, msg: string) => void };

/** Logs when readiness changes (first failure, recovery) and says nothing while it stays the same. */
export function createTransitionLogger(log: Logger): (report: ReadinessReport) => void {
  let last: boolean | null = null;
  return (report) => {
    if (report.ready !== last) {
      if (!report.ready) log.warn({ checks: report.checks, errors: report.errors }, 'readiness lost');
      else if (last === false) log.info({ checks: report.checks }, 'readiness recovered');
      last = report.ready;
    }
  };
}

export function registerReadyRoute(app: FastifyInstance, probes: Probes, timeoutMs: number = READINESS_TIMEOUT_MS): void {
  const note = createTransitionLogger(app.log);
  app.get('/ready', async (_req, reply) => {
    const report = await checkReadiness(probes, timeoutMs);
    note(report);
    return reply.code(report.ready ? 200 : 503).header('Cache-Control', 'no-store').send({ ready: report.ready, checks: report.checks });
  });
}
