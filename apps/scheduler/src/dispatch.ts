import type { Env } from './env.ts';
import type { ScheduleTarget } from './schedule.ts';

export type DispatchResult = {
  target: ScheduleTarget;
  ok: boolean;
  status: number | null;
  body: unknown;
  error: string | null;
};

/**
 * POSTs one target to `apps/api`'s `/internal/*` surface.
 *
 * No retry: a job that fails now runs again at its next tick, and the two
 * jobs that shared the old `contact-attempt-expiry`/`mirror-to-r2` lock collision
 * (docs/api/phase-3-findings.md §4) or a `429 already_running` are not
 * errors — they are the advisory lock in `apps/api` doing its job. Overlap
 * protection lives there, not here (see `docs/api/phase-9-findings.md` §2 for
 * why a second, Redis-backed lock in this process would be redundant).
 */
export async function dispatch(env: Env, target: ScheduleTarget): Promise<DispatchResult> {
  const url = `${env.apiBaseUrl}/internal${target.path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.requestTimeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'x-cron-secret': env.cronSecret,
        'content-type': 'application/json',
      },
      body: '{}',
      signal: controller.signal,
    });

    const body = await response.json().catch(() => null);
    return { target, ok: response.ok, status: response.status, body, error: null };
  } catch (error) {
    return {
      target,
      ok: false,
      status: null,
      body: null,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timeout);
  }
}
