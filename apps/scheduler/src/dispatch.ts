import type { Env } from './env.ts';
import type { HealthReport } from './alerts.ts';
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
 * No retry: a job that fails now runs again at its next tick, and a
 * `429 already_running` is not an error — it is the advisory lock in `apps/api` doing its job. Overlap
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

/** S7.2: reads `GET /internal/cron/health`. Never throws: an unreadable report is `{ report: null, error }`, which is itself an alert. */
export async function fetchHealth(env: Env): Promise<{ report: HealthReport | null; error: string | null }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.requestTimeoutMs);
  try {
    const response = await fetch(`${env.apiBaseUrl}/internal/cron/health`, {
      headers: { 'x-cron-secret': env.cronSecret },
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => null)) as { data?: HealthReport } | null;
    if (!response.ok || !body?.data) return { report: null, error: `HTTP ${response.status}` };
    return { report: body.data, error: null };
  } catch (error) {
    return { report: null, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timeout);
  }
}

/** S7.2: POSTs one alert to `ALERT_WEBHOOK_URL` as `{ text }`. Returns whether it was delivered; never throws. */
export async function postAlert(env: Env, text: string): Promise<boolean> {
  if (!env.alertWebhookUrl) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.requestTimeoutMs);
  try {
    const response = await fetch(env.alertWebhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
