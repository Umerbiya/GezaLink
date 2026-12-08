/**
 * The route surface, asserted through the real server — migration plan §3.5.
 *
 * `build()` and `app.inject()` rather than a running process: injection goes
 * through every hook, the router, the body parser and the serializer, so it tests
 * the *composition* (is the identity hook actually installed? does `/v1` prefix
 * apply? is `/internal` really behind the secret?) rather than a handler in
 * isolation. It needs no port and no fetch.
 *
 * Boots without a database for the routing assertions. The handful that reach
 * Postgres are marked and skip without `DATABASE_URL`.
 */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { RPCS, RPC_NAMES } from '../rpc/registry.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);

let app: FastifyInstance;

beforeAll(async () => {
  // A secret is required for the /internal assertions to be meaningful: with
  // CRON_SECRET unset those routes refuse everything, which would make an
  // "unauthorized" assertion pass for the wrong reason.
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  const { build } = await import('../server.ts');
  app = build();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

describe('route surface / registration', () => {
  it('registers every RPC route under /v1', () => {
    const table = app.printRoutes({ commonPrefix: false });
    for (const name of RPC_NAMES) {
      const spec = RPCS[name];
      // printRoutes renders parameters as `:param`, so the registry path appears
      // verbatim minus the prefix.
      const segment = spec.path.split('/').filter(Boolean)[0];
      expect(table, `${name} (${spec.method} /v1${spec.path})`).toContain(segment);
    }
  });

  it('exposes /health without auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it('mounts Better Auth under /v1/auth', async () => {
    // Not a 404 from *our* router is the assertion — Better Auth owns whatever it
    // answers. A 404 here would mean the wildcard never matched, which is how the
    // entire auth surface silently disappears.
    const res = await app.inject({ method: 'GET', url: '/v1/auth/ok' });
    expect(res.statusCode).not.toBe(404);
  });

  it('does not resolve identity on the auth routes', async () => {
    // `getSession()` on a sign-in request is a wasted database round trip on the
    // hottest unauthenticated path. Asserted by the route answering at all with no
    // DATABASE_URL configured in the no-db run.
    const res = await app.inject({ method: 'GET', url: '/v1/auth/ok' });
    expect(res.statusCode).toBeLessThan(500);
  });
});

describe('route surface / auth gating', () => {
  it('401s every auth-required route with no session', async () => {
    // The important one: every auth-required route (45 of 48 today) must refuse an anonymous caller *before*
    // touching the database. Run over all of them, because a single route missing
    // its check is exactly the defect a spot-check would not find.
    const required = RPC_NAMES.filter((n) => RPCS[n].auth === 'required');
    expect(required.length).toBe(45);

    const failures: string[] = [];
    for (const name of required) {
      const spec = RPCS[name];
      const url =
        '/v1' +
        spec.path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '00000000-0000-0000-0000-000000000001');
      const res = await app.inject({
        method: spec.method,
        url,
        ...(spec.inputSource === 'body' ? { payload: {} } : {}),
      });
      if (res.statusCode !== 401) failures.push(`${name}: ${spec.method} ${url} → ${res.statusCode}`);
    }
    expect(failures).toEqual([]);
  });

  it('the five public routes do not 401', async () => {
    const results: Record<string, number> = {};
    for (const name of RPC_NAMES.filter((n) => RPCS[n].auth === 'public')) {
      const spec = RPCS[name];
      const url =
        '/v1' +
        spec.path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '00000000-0000-0000-0000-000000000001');
      const res = await app.inject({
        method: spec.method,
        url,
        ...(spec.inputSource === 'body' ? { payload: {} } : {}),
      });
      results[name] = res.statusCode;
    }
    for (const [name, status] of Object.entries(results)) {
      expect(status, `${name} returned ${status}`).not.toBe(401);
    }
  });

  it('the favorites and saved-searches routes require auth', async () => {
    for (const [method, url] of [
      ['GET', '/v1/favorites'],
      ['PUT', '/v1/favorites/00000000-0000-0000-0000-000000000001'],
      ['DELETE', '/v1/favorites/00000000-0000-0000-0000-000000000001'],
      ['GET', '/v1/saved-searches'],
      ['POST', '/v1/saved-searches'],
      ['PATCH', '/v1/saved-searches/00000000-0000-0000-0000-000000000001'],
      ['DELETE', '/v1/saved-searches/00000000-0000-0000-0000-000000000001'],
    ] as const) {
      const res = await app.inject({ method, url, payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(res.json().error).toBe('unauthenticated');
    }
  });
});

describe('route surface / internal routes', () => {
  it('refuses a cron call with no secret', async () => {
    const res = await app.inject({ method: 'POST', url: '/internal/cron/listing-lifecycle' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthorized');
  });

  it('refuses a wrong secret', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/cron/listing-lifecycle',
      headers: { 'x-cron-secret': 'wrong' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects GET on a cron route', async () => {
    // These mutate — they expire listings and write to the database. The portal's routes
    // are GET only because Cloudflare's scheduled handler cannot set a method; a
    // Node scheduler can, and a mutating GET is one prefetch away from firing.
    const res = await app.inject({
      method: 'GET',
      url: '/internal/cron/listing-lifecycle',
      headers: { 'x-cron-secret': process.env.CRON_SECRET! },
    });
    expect(res.statusCode).toBe(404);
  });

  it('404s an unknown job even with a valid secret', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/cron/not-a-job',
      headers: { 'x-cron-secret': process.env.CRON_SECRET! },
    });
    expect(res.statusCode).toBe(404);
  });

  it('registers all thirteen cron jobs, including notifications (Phase 9; six removed in v2 S1.4, three more in S2.2; badge-refresh and verification-expiry added in S3.4; order-expiry added in S4.2; entitlement-expiry added in S4.3 and folded into boost-expiry in S4.5; subscription-cycle added in S4.6; message-digest added in S5.1; offer-expiry added in S5.2; viewing-reminder added in S5.3; stats-rollup added in S5.4)', async () => {
    const { CRON_JOB_NAMES } = await import('../routes/internal/index.ts');
    expect(CRON_JOB_NAMES).toHaveLength(13);
    expect([...CRON_JOB_NAMES].sort()).toEqual(['badge-refresh', 'boost-expiry', 'listing-lifecycle', 'media-reconcile', 'message-digest', 'notifications', 'notify-saved-searches', 'offer-expiry', 'order-expiry', 'stats-rollup', 'subscription-cycle', 'verification-expiry', 'viewing-reminder']);
    // `processNotificationRetries` was extracted into
    // `packages/api/src/cron/notification-retry.ts` (no `'use server'`, no
    // `next/*` import) so it can run here and from `apps/scheduler`. See that
    // file's header and findings §5.
    expect(CRON_JOB_NAMES).toContain('notifications');
  });

  it('assigns a distinct advisory lock id to every job', async () => {
    // The portal gave two jobs the same id (2009) and fired both on one trigger, so
    // one silently skipped every run. This is the assertion that would have caught
    // it. See findings §4.
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('../routes/internal/index.ts', import.meta.url), 'utf8'),
    );
    const ids = [...source.matchAll(/lockId: (\d+)/g)].map((m) => m[1]);
    expect(ids).toHaveLength(13);
    expect(new Set(ids).size, `duplicate lock ids: ${ids.join(', ')}`).toBe(13);
    // S3.4: the two new ids are the next two free ones; S4.2 adds the next one after that; none of the retired ones is reused
    expect(ids).toEqual(expect.arrayContaining(['2015', '2016', '2017', '2019', '2020', '2021', '2022', '2023', '2024']));
    for (const retired of ['2002', '2018', '2003', '2004', '2005', '2007', '2009', '2010', '2011', '2012', '2013', '2014']) expect(ids).not.toContain(retired);
  });

  it('refuses a job_outbox drain with no secret', async () => {
    const res = await app.inject({ method: 'POST', url: '/internal/jobs/drain', payload: {} });
    expect(res.statusCode).toBe(401);
  });
});

describe.skipIf(!hasDatabase)('route surface / against a database', () => {
  it('serves the marketplace feed to a guest', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/listings?limit=1' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().data)).toBe(true);
    expect(res.json().error).toBeNull();
  });

  it('serves reference data to a guest', async () => {
    for (const url of ['/v1/geography/cities', '/v1/geography/sub-cities', '/v1/geography/sub-cities/active']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(200);
      expect(res.json().error, url).toBeNull();
    }
  });

  it('passes a RAISE code through verbatim with a mapped status', async () => {
    // The end-to-end error contract: a database function raises a bare code, the client
    // indexes its message map with that exact string, and the status is mapped. `create_inquiry`
    // is a v2 S2.2 compatibility stub that raises `gone_upgrade_required`, which maps to 410.
    const res = await app.inject({
      method: 'POST',
      url: '/v1/listings/00000000-0000-0000-0000-0000000000ff/inquiries',
      payload: { p_device_id: 'route-surface-test' },
    });
    expect(res.statusCode).toBe(410);
    expect(res.json()).toEqual({
      data: null,
      error: 'gone_upgrade_required',
      message: 'gone_upgrade_required',
    });
  });

  it('calls the one set-returning function with the right shape', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/listings/offer-counts?p_listing_ids=00000000-0000-0000-0000-000000000001',
    });
    expect(res.statusCode).toBe(200);
    // `SELECT * FROM fn(...)` yields row objects. `SELECT fn(...)` would yield a
    // column of composites — a different shape from what PostgREST returned.
    expect(Array.isArray(res.json().data)).toBe(true);
  });

  it('422s an unknown argument rather than ignoring it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/find-me',
      payload: { p_contact: '+251911000000', p_typo: 1 },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe('invalid_input');
  });

  it('422s a malformed uuid in the path on a public route', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/listings/not-a-uuid/inquiries',
      payload: {},
    });
    expect(res.statusCode).toBe(422);
  });

  // `listing-lifecycle` is a cheap job (a few UPDATEs on listings) — picked here because these two
  // tests actually run the job's real import chain, not just the auth/routing
  // shape around it. Before docs/api/phase-9-findings.md §0.1, this 500'd for
  // every job registered in CRON_JOBS: `import 'server-only'` cannot resolve
  // outside Next's bundler, and nothing before that finding had ever driven a
  // real request past the auth check to notice.
  it('actually runs a cron job end to end, not just past the auth check', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/cron/listing-lifecycle',
      headers: { 'x-cron-secret': process.env.CRON_SECRET! },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.error).toBeNull();
    expect(body.data.job).toBe('listing-lifecycle');
    expect(typeof body.data.expired).toBe('number');
  });

  it('is locked out while another session holds the job\'s advisory lock', async () => {
    // Appendix B's Phase 9 row: "All routes fire; idempotent on double-fire."
    //
    // Firing two `app.inject()` calls through `Promise.all` and asserting one
    // comes back 429 was tried first and dropped: `pg_try_advisory_lock` and
    // `pg_advisory_unlock` are near-instant on an empty dev database, so the
    // two calls routinely never actually overlap inside Postgres — one
    // finishes (lock, run, unlock, commit) before the other's lock query is
    // even issued, and *both* legitimately return 200. That was confirmed
    // with `pg_backend_pid()` logging (docs/api/phase-9-findings.md §0.2),
    // not assumed — a flaky assertion on non-deterministic timing is worse
    // than no assertion, so this holds the lock directly instead of racing
    // for it.
    //
    // 2001 is `listing-lifecycle`'s advisory lock id — transcribed from the portal
    // route and asserted distinct-and-stable by the test above; not
    // re-derived here to keep this test's setup to one raw query.
    //
    // Held via `$transaction`, not a bare `$queryRaw` — the first version of
    // this test used a bare query, which returns its connection to the pool
    // the instant that one statement finishes even though the lock is still
    // held at the Postgres session level. The route's own `$transaction`
    // could then be handed that exact idle connection and re-acquire a lock
    // its own session already held (advisory locks are re-entrant per
    // session), so the "held" lock never actually blocked it — the test
    // failed, but not because the fix was wrong; because the test's own
    // setup didn't hold the lock the way it looked like it did. Pinning the
    // connection for the whole assertion, the way the route itself now does,
    // is what makes this deterministic rather than an artifact of which
    // connection the pool happens to hand out next.
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      const [{ locked: heldByTest }] = await tx.$queryRaw<[{ locked: boolean }]>`
        SELECT pg_try_advisory_lock(2001) as locked
      `;
      expect(heldByTest).toBe(true);

      try {
        const res = await app.inject({
          method: 'POST',
          url: '/internal/cron/listing-lifecycle',
          headers: { 'x-cron-secret': process.env.CRON_SECRET! },
        });
        expect(res.statusCode).toBe(429);
        expect(res.json().error).toBe('already_running');
      } finally {
        await tx.$executeRaw`SELECT pg_advisory_unlock(2001)`;
      }
    });

    // Lock released — the same call now succeeds.
    const res2 = await app.inject({
      method: 'POST',
      url: '/internal/cron/listing-lifecycle',
      headers: { 'x-cron-secret': process.env.CRON_SECRET! },
    });
    expect(res2.statusCode).toBe(200);
  });

  // S7.2: every call leaves a cron_runs row (ok, failed, or skipped when the lock was held), and GET /internal/cron/health reads them.
  it('records each run in cron_runs, the skipped one included', async () => {
    const { prisma } = await import('@Gezalink/database');
    const since = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_try_advisory_lock(2001)`;
      try {
        const skipped = await app.inject({ method: 'POST', url: '/internal/cron/listing-lifecycle', headers: { 'x-cron-secret': process.env.CRON_SECRET! } });
        expect(skipped.statusCode).toBe(429);
      } finally {
        await tx.$executeRaw`SELECT pg_advisory_unlock(2001)`;
      }
    });
    const ran = await app.inject({ method: 'POST', url: '/internal/cron/listing-lifecycle', headers: { 'x-cron-secret': process.env.CRON_SECRET! } });
    expect(ran.statusCode).toBe(200);

    const rows = await prisma.$queryRaw<Array<{ outcome: string }>>`
      SELECT outcome FROM public.cron_runs WHERE job = 'listing-lifecycle' AND started_at >= ${since} ORDER BY started_at`;
    expect(rows.map((r) => r.outcome)).toEqual(['skipped', 'ok']);
  });

  it('reports cron health with the cron secret only', async () => {
    expect((await app.inject({ method: 'GET', url: '/internal/cron/health' })).statusCode).toBe(401);
    const res = await app.inject({ method: 'GET', url: '/internal/cron/health', headers: { 'x-cron-secret': process.env.CRON_SECRET! } });
    expect(res.statusCode).toBe(200);
    const report = res.json().data;
    expect(typeof report.healthy).toBe('boolean');
    const { CRON_JOB_NAMES } = await import('../routes/internal/index.ts');
    expect(report.jobs.map((j: { job: string }) => j.job).sort()).toEqual([...CRON_JOB_NAMES].sort());
    const lifecycle = report.jobs.find((j: { job: string }) => j.job === 'listing-lifecycle');
    expect(lifecycle.status).toBe('ok');
    expect(lifecycle.last_ok_at).not.toBeNull();
  });

  // dec-8 M2: a claim is a lease. `listing_media.analyze` for a photo that does not exist is a real handler with no side effect (the
  // photo is gone, so the job is finished), which makes it the safe job to run through the real drain.
  describe('outbox lease', () => {
    const headers = () => ({ 'x-cron-secret': process.env.CRON_SECRET! });
    const made: bigint[] = [];

    async function insertClaimed(minutesAgo: number, attempts: number): Promise<bigint> {
      const { prisma } = await import('@Gezalink/database');
      const [row] = await prisma.$queryRaw<[{ id: bigint }]>`
        INSERT INTO public.job_outbox (kind, payload, claimed_at, attempts)
        VALUES ('listing_media.analyze', ${JSON.stringify({ media_id: crypto.randomUUID() })}::jsonb,
                now() - make_interval(mins => ${minutesAgo}::integer), ${attempts}::integer)
        RETURNING id`;
      made.push(row.id);
      return row.id;
    }
    const readRow = async (id: bigint) => {
      const { prisma } = await import('@Gezalink/database');
      const [row] = await prisma.$queryRaw<Array<{ done_at: Date | null; deferred_at: Date | null; claimed_at: Date | null; attempts: number; last_error: string | null }>>`
        SELECT done_at, deferred_at, claimed_at, attempts, last_error FROM public.job_outbox WHERE id = ${id}`;
      return row;
    };

    afterAll(async () => {
      if (!made.length) return;
      const { prisma } = await import('@Gezalink/database');
      await prisma.$executeRaw`DELETE FROM public.job_outbox WHERE id = ANY(${made}::bigint[])`;
    });

    it('takes a row claimed 11 minutes ago again, counts it as an attempt and finishes it, and leaves a claim 2 minutes old alone', async () => {
      const stale = await insertClaimed(11, 1);
      const fresh = await insertClaimed(2, 1);
      const res = await app.inject({ method: 'POST', url: '/internal/jobs/drain?kinds=listing_media.analyze', headers: headers(), payload: { limit: 500 } });
      expect(res.statusCode).toBe(200);
      expect(await readRow(stale)).toMatchObject({ attempts: 2, last_error: null });
      expect((await readRow(stale)).done_at).not.toBeNull();
      expect(await readRow(fresh)).toMatchObject({ done_at: null, attempts: 1 });
      expect((await readRow(fresh)).claimed_at).not.toBeNull();
    });

    it('parks a row on its sixth claim without running the handler', async () => {
      const id = await insertClaimed(30, 5);
      const res = await app.inject({ method: 'POST', url: '/internal/jobs/drain?kinds=listing_media.analyze', headers: headers(), payload: { limit: 500 } });
      expect(res.statusCode).toBe(200);
      expect(await readRow(id)).toMatchObject({ done_at: null, claimed_at: null, attempts: 6, last_error: 'lease expired 5 times' });
      expect((await readRow(id)).deferred_at).not.toBeNull();
    });

    it('reports the claims past their lease in /jobs/stats and /cron/health', async () => {
      const id = await insertClaimed(45, 1);
      const stats = await app.inject({ method: 'GET', url: '/internal/jobs/stats', headers: headers() });
      expect(stats.statusCode).toBe(200);
      const kind = stats.json().data.kinds.find((k: { kind: string }) => k.kind === 'listing_media.analyze');
      expect(kind.stale_claims).toBeGreaterThanOrEqual(1);

      const health = await app.inject({ method: 'GET', url: '/internal/cron/health', headers: headers() });
      const outbox = health.json().data.outbox;
      expect(outbox.stale_claims).toBeGreaterThanOrEqual(1);
      expect(outbox.oldest_stale_claim_at).not.toBeNull();
      // 45 minutes is past two leases: nothing has taken it back
      expect(outbox.healthy).toBe(false);

      // the next drain takes it back and the report clears
      await app.inject({ method: 'POST', url: '/internal/jobs/drain?kinds=listing_media.analyze', headers: headers(), payload: { limit: 500 } });
      expect((await readRow(id)).done_at).not.toBeNull();
    });
  });
});

/**
 * The media presign routes — Phase 4 §4.3.
 *
 * These are the replacement for `supabase/functions/presign-video-upload`, and the
 * only routes in this service that deliberately do **not** go through `withUser`
 * (see `routes/v1/media.ts` on why: `listing_media` has RLS on with no policy, so
 * `authenticated` reads nothing). That makes their explicit ownership checks the
 * entire authorization boundary — so the thing worth asserting hardest is that an
 * unauthenticated caller gets nowhere near them.
 */
describe('route surface / media presign', () => {
  const MEDIA_ROUTES = [
    '/v1/media/photo/presign',
    '/v1/media/avatar/presign',
    '/v1/media/video/presign',
    '/v1/media/video/poster/presign',
    '/v1/media/video/confirm',
  ] as const;

  it('401s every media route with no session', async () => {
    for (const url of MEDIA_ROUTES) {
      const res = await app.inject({ method: 'POST', url, payload: {} });
      expect(res.statusCode, url).toBe(401);
      expect(res.json().error, url).toBe('unauthenticated');
    }
  });

  it('rejects GET on every media route', async () => {
    // They mint upload credentials and mutate rows. A presign reachable by GET is
    // one link-preview crawler away from being fetched.
    for (const url of MEDIA_ROUTES) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
    }
  });

  it('registers all five actions the Edge Function grew', async () => {
    // The plan's §4.3 names one endpoint ("POST /v1/media/video/presign") and six
    // call sites. The Edge Function actually has five actions across eleven call
    // sites; shipping only the video presign would have left photo and avatar
    // uploads with no REST equivalent. See phase-4-findings §2.
    const table = app.printRoutes({ commonPrefix: false });
    expect(table).toContain('media');
    for (const url of MEDIA_ROUTES) {
      const res = await app.inject({ method: 'POST', url, payload: {} });
      // 401, not 404 — the route exists and the identity gate is what refused.
      expect(res.statusCode, url).not.toBe(404);
    }
  });
});
