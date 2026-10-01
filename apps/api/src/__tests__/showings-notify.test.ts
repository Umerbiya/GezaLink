/**
 * `POST /v1/showings/:id/notify-started` — Phase 6, `phase-6-findings.md` §3.
 *
 * The REST replacement for `supabase/functions/notify-showing-started`, a sixth
 * Edge Function the migration plan's §9 disposition table omits. No mobile
 * client calls this route yet (`partner-app` still invokes the Supabase Edge
 * Function directly) — Phase 8 swaps that transport. What matters today is that
 * the route exists, requires a session, and rejects the wrong HTTP method —
 * the same shape `route-surface.test.ts` asserts for the Phase 4 media routes.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;

beforeAll(async () => {
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  const { build } = await import('../server.ts');
  app = build();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

const SHOWING_ID = '00000000-0000-0000-0000-000000000001';

describe('route surface / showings notify-started', () => {
  it('401s with no session', async () => {
    const res = await app.inject({ method: 'POST', url: `/v1/showings/${SHOWING_ID}/notify-started` });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthenticated');
  });

  it('the route exists — GET is a 404, not the POST handler', async () => {
    const res = await app.inject({ method: 'GET', url: `/v1/showings/${SHOWING_ID}/notify-started` });
    expect(res.statusCode).toBe(404);
  });
});
