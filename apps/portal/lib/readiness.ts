/**
 * Readiness for the portal (`GET /api/ready`, R4.3, AUD-034). The same contract as `apps/api`'s `GET /ready`
 * (`apps/api/src/readiness.ts`; the two are kept separate because the apps share no server code): Postgres `SELECT 1` and Redis
 * `PING`, 2 s each, 503 when either fails. `/api/health` stays the cheap liveness check.
 *
 * Docker only reports `unhealthy` on a failed healthcheck and `restart: unless-stopped` does not act on it, so a database blip
 * is visible without a restart storm. The body names each check `ok`, `fail` or `skipped` (Redis with no `REDIS_URL`, which
 * production refuses to boot without); the reason goes to the log, and only when readiness changes, never per probe.
 */

export const READINESS_TIMEOUT_MS = 2_000;

export type CheckStatus = 'ok' | 'fail' | 'skipped';

export type Probes = {
  database: () => Promise<void>;
  redis: () => Promise<void | 'skipped'>;
};

export type ReadinessReport = {
  ready: boolean;
  checks: { database: CheckStatus; redis: CheckStatus };
  /** For the transition log only; never in the response. */
  errors: { database?: string; redis?: string };
};

async function run(probe: () => Promise<void | 'skipped'>, timeoutMs: number): Promise<{ status: CheckStatus; error?: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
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

type Logger = { warn: (message: string, detail: object) => void; info: (message: string, detail: object) => void };

/** Logs when readiness changes (first failure, recovery) and stays silent while it does not. */
export function createTransitionLogger(log: Logger): (report: ReadinessReport) => void {
  let last: boolean | null = null;
  return (report) => {
    if (report.ready !== last) {
      if (!report.ready) log.warn('[ready] readiness lost', { checks: report.checks, errors: report.errors });
      else if (last === false) log.info('[ready] readiness recovered', { checks: report.checks });
      last = report.ready;
    }
  };
}

/** The route handler's whole body, with the probes and the logger injected so a test needs neither a database nor Redis. */
export function createReadyHandler(probes: Probes, log: Logger, timeoutMs: number = READINESS_TIMEOUT_MS) {
  const note = createTransitionLogger(log);
  return async function ready(): Promise<Response> {
    const report = await checkReadiness(probes, timeoutMs);
    note(report);
    return Response.json(
      { ready: report.ready, checks: report.checks },
      { status: report.ready ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
    );
  };
}
