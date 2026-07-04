import type { NextRequest } from 'next/server';

/**
 * Authorizes a cron route invocation. Accepts either:
 *  - `x-cron-secret: <CRON_SECRET>`         — external schedulers / manual triggers, or
 *  - `Authorization: Bearer <CRON_SECRET>`  — Vercel Cron sets this automatically when
 *    `CRON_SECRET` is present in the project's environment variables.
 *
 * If `CRON_SECRET` is unset (local dev), authorization is skipped so jobs can be run by hand.
 */
export function isAuthorizedCron(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true; // dev convenience — no secret configured
  if (request.headers.get('x-cron-secret') === secret) return true;
  if (request.headers.get('authorization') === `Bearer ${secret}`) return true;
  return false;
}
