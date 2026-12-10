/**
 * The five direct table/view reads, and the property that makes them safe —
 * migration plan §3.7:
 *
 * > The 5 direct table/view reads have REST equivalents, still RLS-scoped
 * > `anon` paths work unauthenticated and see only what RLS allows
 *
 * ---------------------------------------------------------------------------
 * Why this test needs fixtures when `claim-isolation.test.ts` does not
 * ---------------------------------------------------------------------------
 * `claim-isolation` asks the database "who do you think I am" — a direct
 * measurement of the GUC mechanism. That is necessary and not sufficient: the
 * claims can be perfect while the *policy* is missing, the grant is wrong, or the
 * route forgot to wrap its query in `withUser`. Each of those returns **zero rows
 * and HTTP 200**.
 *
 * So this one writes two users' rows and asserts each sees exactly their own. It is
 * the only test in the suite that can distinguish "correctly scoped" from
 * "accidentally empty", which is the distinction Phase 0 §5 named as this
 * migration's characteristic failure.
 *
 * ---------------------------------------------------------------------------
 * Fixtures are created as `service_role` and removed in a `finally`
 * ---------------------------------------------------------------------------
 * `service_role` is `BYPASSRLS`, which is exactly why it must not be what the
 * routes run as — and exactly what is needed to *set up* rows on both sides of a
 * policy. `gezalink_app` is `NOINHERIT` with no privileges of its own, so seeding
 * goes through an explicit `SET LOCAL ROLE service_role`.
 *
 * Cleanup is unconditional. phase-2-findings §5b records what leftover fixture rows
 * did to the Phase 1 gate: section F skipped on a planner *estimate* that fixture
 * churn left non-zero, so the gate ran against an empty database and reported forty
 * false failures. Test rows in a shared replica are not free.
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

/**
 * Run a query with the RLS-bypassing seed role.
 *
 * Not a convenience: `gezalink_app` is `NOINHERIT` and holds **no** privileges of
 * its own, so a bare `prisma.$queryRaw` fails with `42501 permission denied for
 * schema public` — measured, when the first draft of this file tried it. That is
 * phase-1-findings §1's property working as designed, and it means every statement
 * in this repository reaches the database under some explicit role: `authenticated`
 * or `anon` via `withUser`, or `service_role` here.
 */
async function asServiceRole<T>(
  fn: (tx: { $queryRawUnsafe: (sql: string, ...args: unknown[]) => Promise<unknown>; $executeRawUnsafe: (sql: string, ...args: unknown[]) => Promise<number> }) => Promise<T>,
): Promise<T> {
  const { prisma } = await import('@Gezalink/database');
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
    return fn(tx as never);
  });
}

describeDb('direct reads / RLS scoping (needs DATABASE_URL)', () => {
  const alice = randomUUID();
  const bob = randomUUID();
  const ids = [alice, bob];

  beforeAll(async () => {
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      for (const [i, id] of ids.entries()) {
        await tx.$executeRawUnsafe(
          `INSERT INTO public.profiles (id, full_name) VALUES ($1, $2)
             ON CONFLICT (id) DO NOTHING`,
          id,
          `phase3-fixture-${i}`,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO public.saved_searches (profile_id, name, filters)
             VALUES ($1, $2, $3::jsonb)`,
          id,
          `phase3-${i}`,
          JSON.stringify({ owner: i, notify: true }),
        );
      }
    });
  });

  afterAll(async () => {
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      await tx.$executeRawUnsafe(
        `DELETE FROM public.saved_searches WHERE profile_id = ANY($1::uuid[])`,
        ids,
      );
      await tx.$executeRawUnsafe(`DELETE FROM public.profiles WHERE id = ANY($1::uuid[])`, ids);
    });
  });

  it('each user reads only their own saved searches', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    const read = (id: string) =>
      withUser({ id }, (tx) =>
        tx.$queryRawUnsafe<Array<{ profile_id: string; name: string }>>(
          // Exactly the query the route runs: no `WHERE profile_id = …` clause.
          // Adding one would hide a broken policy behind an application filter,
          // which is the thing this test exists to rule out.
          `SELECT profile_id, name FROM public.saved_searches ORDER BY created_at DESC`,
        ),
      );

    const [forAlice, forBob] = await Promise.all([read(alice), read(bob)]);

    expect(forAlice.map((r) => r.profile_id)).toEqual([alice]);
    expect(forBob.map((r) => r.profile_id)).toEqual([bob]);
    expect(forAlice[0].name).toBe('phase3-0');
    expect(forBob[0].name).toBe('phase3-1');
  });

  it('a guest reads none of them — and is refused, not merely empty', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    // `saved_searches` grants SELECT to `authenticated` only, so `anon` is refused
    // outright. Asserting the *throw* matters: this is the one place where the
    // database fails loudly instead of returning nothing, and it is why the route
    // requires auth rather than relying on an empty array to mean "signed out".
    await expect(
      withUser(null, (tx) => tx.$queryRawUnsafe(`SELECT 1 FROM public.saved_searches`)),
    ).rejects.toThrow();
  });

  it('a write cannot be attributed to another user', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    // The routes never take `profile_id` from the request — they insert
    // `auth.uid()`. This asserts the second line of defence: even given a forged
    // id, the policy's WITH CHECK refuses it.
    await expect(
      withUser({ id: alice }, (tx) =>
        tx.$executeRawUnsafe(
          `INSERT INTO public.saved_searches (profile_id, name, filters)
             VALUES ($1, 'forged', '{}'::jsonb)`,
          bob,
        ),
      ),
    ).rejects.toThrow();
  });

  it('a delete cannot reach another user\'s row', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    // Alice deletes by id with no owner clause — exactly what the route does. The
    // policy's USING clause is what makes this affect zero rows rather than Bob's.
    const bobRow = await withUser({ id: bob }, (tx) =>
      tx.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM public.saved_searches`),
    );
    expect(bobRow).toHaveLength(1);

    const deleted = await withUser({ id: alice }, (tx) =>
      tx.$executeRawUnsafe(`DELETE FROM public.saved_searches WHERE id = $1`, bobRow[0].id),
    );
    expect(deleted).toBe(0);

    const stillThere = await withUser({ id: bob }, (tx) =>
      tx.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM public.saved_searches`),
    );
    expect(stillThere).toHaveLength(1);
  });

  it('user_favorites is scoped the same way and readable by nobody else', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    // No listing fixture, so this asserts the scoping shape rather than row
    // contents: a user with no favorites reads an empty set *without error* (the
    // grant and the policy are both present), and a guest is refused outright.
    const mine = await withUser({ id: alice }, (tx) =>
      tx.$queryRawUnsafe<Array<{ listing_id: string }>>(
        `SELECT listing_id FROM public.user_favorites`,
      ),
    );
    expect(mine).toEqual([]);

    await expect(
      withUser(null, (tx) => tx.$queryRawUnsafe(`SELECT 1 FROM public.user_favorites`)),
    ).rejects.toThrow();
  });
});

describeDb('direct reads / the public views (needs DATABASE_URL)', () => {
  it('a guest can read all three mobile views', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    // These carry `GRANT SELECT ... TO anon` and filter to published rows in their
    // own WHERE clause — that is the whole authorization story for the marketplace
    // feed. A guest must be able to read them, or the feed is empty for every
    // signed-out visitor.
    for (const view of ['mobile_listings', 'mobile_listing_media', 'mobile_sub_cities']) {
      await expect(
        withUser(null, (tx) => tx.$queryRawUnsafe(`SELECT * FROM public.${view} LIMIT 1`)),
        view,
      ).resolves.toBeDefined();
    }
  });

  it('mobile_listings only exposes a discoverable listing', async () => {
    // The view's WHERE clause is the privacy boundary. Asserted against the view
    // definition itself so a future `CREATE OR REPLACE VIEW` that drops a predicate
    // fails here rather than in production.
    const rows = (await asServiceRole((tx) =>
      tx.$queryRawUnsafe(
        `SELECT pg_get_viewdef('public.mobile_listings'::regclass, true) AS definition`,
      ),
    )) as Array<{ definition: string }>;
    // Since P5.6 the predicates live in one SQL function, `listing_is_discoverable`, and the view calls it
    // (without `is_public` since S2.3: visibility is the status). Both halves are pinned: the view must still call it with the
    // listing's own columns, and the function must still carry every predicate.
    expect(rows[0].definition).toContain('listing_is_discoverable(l.status, l.deleted_at)');
    const fn = (await asServiceRole((tx) =>
      tx.$queryRawUnsafe(
        `SELECT pg_get_functiondef('public.listing_is_discoverable(public."ListingStatus", timestamptz)'::regprocedure) AS definition`,
      ),
    )) as Array<{ definition: string }>;
    expect(fn[0].definition).not.toContain('is_public');
    expect(fn[0].definition).toContain("p_status IN ('active', 'under_offer')");
    expect(fn[0].definition).toContain('p_deleted_at IS NULL');
  });

  it('mobile_listings jitters coordinates when show_map is false', async () => {
    // This is why the route reads the view instead of a Prisma query against
    // `listings`: the CASE below is what stops an exact address leaking through the
    // map for an owner who opted out. A Prisma model read would return the true
    // lat/lng.
    const rows = (await asServiceRole((tx) =>
      tx.$queryRawUnsafe(
        `SELECT pg_get_viewdef('public.mobile_listings'::regclass, true) AS definition`,
      ),
    )) as Array<{ definition: string }>;
    expect(rows[0].definition).toContain('show_map');
    expect(rows[0].definition).toMatch(/111320/);
  });

  it('discoverable listings are the only ones a guest can count', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    const [viaView] = await withUser(null, (tx) =>
      tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM public.mobile_listings`),
    );
    const viaTable = (await asServiceRole((tx) =>
      tx.$queryRawUnsafe(
        `SELECT count(*) AS n FROM public.listings
           WHERE status IN ('active', 'under_offer') AND deleted_at IS NULL`,
      ),
    )) as Array<{ n: bigint }>;
    expect(Number(viaView.n)).toBe(Number(viaTable[0].n));
  });
});

describeDb('GET /v1/listings, the feed (S2.4, needs DATABASE_URL)', () => {
  const owner = randomUUID();
  const city = randomUUID();
  const sub = randomUUID();
  const older = randomUUID();
  const newer = randomUUID();
  const underOffer = randomUUID();
  const paused = randomUUID();
  const fixtureIds = [older, newer, underOffer, paused];
  let app: import('fastify').FastifyInstance;

  beforeAll(async () => {
    process.env.CRON_SECRET ??= 'test-cron-secret';
    process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
    const { build } = await import('../server.ts');
    app = build();
    await app.ready();
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      await tx.$executeRawUnsafe(`INSERT INTO public.profiles (id, full_name) VALUES ($1::uuid, 's24-fixture')`, owner);
      await tx.$executeRawUnsafe(`INSERT INTO public.cities (id, name) VALUES ($1::uuid, 's24-city-' || $1)`, city);
      await tx.$executeRawUnsafe(`INSERT INTO public.sub_cities (id, city_id, name) VALUES ($1::uuid, $2::uuid, 's24-sub')`, sub, city);
      // [id, status, ranked_at, created_at]. `older` was created first but refreshed last, so ranking it first
      // (older, underOffer, newer) is not the created_at order (newer, underOffer, older).
      const rows: Array<[string, string, string, string]> = [
        [older, 'active', '2026-03-01T00:00:00Z', '2026-01-01T00:00:00Z'],
        [newer, 'active', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'],
        [underOffer, 'under_offer', '2026-01-02T00:00:00Z', '2026-01-15T00:00:00Z'],
        [paused, 'paused', '2026-03-02T00:00:00Z', '2026-03-01T00:00:00Z'],
      ];
      for (const [id, status, ranked, created] of rows) {
        await tx.$executeRawUnsafe(
          `INSERT INTO public.listings (id, title, price, property_type, purpose, sub_city_id, owner_id, status, ranked_at, created_at, updated_at)
             VALUES ($1::uuid, 's24 ' || $2, 1000, 'apartment', 'rent', $3::uuid, $4::uuid, $2::"ListingStatus", $5::timestamptz, $6::timestamptz, now())`,
          id, status, sub, owner, ranked, created,
        );
      }
    });
  });

  afterAll(async () => {
    await app?.close();
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      await tx.$executeRawUnsafe(`DELETE FROM public.listings WHERE id = ANY($1::uuid[])`, fixtureIds);
      await tx.$executeRawUnsafe(`DELETE FROM public.sub_cities WHERE id = $1::uuid`, sub);
      await tx.$executeRawUnsafe(`DELETE FROM public.cities WHERE id = $1::uuid`, city);
      await tx.$executeRawUnsafe(`DELETE FROM public.profiles WHERE id = $1::uuid`, owner);
    });
  });

  it('a guest sees active and under_offer listings, ranked by ranked_at, and not a paused one', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/listings' });
    expect(res.statusCode).toBe(200);
    const data = (res.json() as { data: Array<{ id: string; listing_badges: string[] }> }).data;
    const mine = data.filter((r) => (fixtureIds as string[]).includes(r.id));
    // ranked_at DESC: older (March), underOffer (Jan 2), newer (Jan 1); paused is not discoverable.
    expect(mine.map((r) => r.id)).toEqual([older, underOffer, newer]);
    expect(mine.find((r) => r.id === underOffer)?.listing_badges).toEqual(['under_offer']);
  });

  it('a marked request filters on the server: text, type, purpose and price (the app pages, so it cannot filter locally)', async () => {
    const ids = async (qs: string) => {
      const res = await app.inject({ method: 'GET', url: `/v1/listings?v=2&limit=100&${qs}` });
      expect(res.statusCode).toBe(200);
      return (res.json() as { data: Array<{ id: string }> }).data.map((r) => r.id).filter((id) => (fixtureIds as string[]).includes(id));
    };
    expect(await ids('q=s24&type=apartment&purpose=rent&price_max=1000')).toEqual([older, underOffer, newer]);
    expect(await ids('q=s24&price_max=999')).toEqual([]);
    expect(await ids('q=s24&type=house')).toEqual([]);
    expect(await ids('q=s24%20under_offer')).toEqual([underOffer]);
  });

  it('the feed no longer carries the v1 tier and boost columns, and keeps the deal columns for installed builds', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/listings?limit=1' });
    const [row] = (res.json() as { data: Array<Record<string, unknown>> }).data;
    for (const gone of ['is_boosted', 'is_demoted', 'listing_tier']) expect(row, gone).not.toHaveProperty(gone);
    for (const kept of ['deal_price', 'deal_expires_at', 'ownership_verification_status', 'ranked_at', 'trust_badges', 'listing_badges', 'agency_slug', 'agency_name']) {
      expect(row, kept).toHaveProperty(kept);
    }
  });
});

