/**
 * Claim isolation — migration plan §3.2 and §3.7, and Appendix B's Phase 3 row:
 *
 * > **Concurrency test:** 200 parallel requests for 50 different users show zero
 * > `auth.uid()` cross-talk
 *
 * ---------------------------------------------------------------------------
 * What is actually being tested, and why it is the whole migration
 * ---------------------------------------------------------------------------
 * The `auth` shim rests on one mechanism: per-transaction GUCs. `withUser()` runs
 * `SET LOCAL ROLE` and `set_config('request.jwt.claims', …, true)` and trusts that
 * both are scoped to the transaction. If either leaked onto a pooled connection,
 * one user's request would run with another user's `auth.uid()` — and because 107
 * SECURITY DEFINER functions authorize internally from that value, the result is
 * not an error. It is user A reading and writing user B's data, silently.
 *
 * `SET` instead of `SET LOCAL` is a one-word edit that produces exactly that, and
 * nothing in a type system or a single-threaded test would notice. So this test
 * exists, and it runs the claims against a real pooled connection under real
 * concurrency.
 *
 * ---------------------------------------------------------------------------
 * Why it asserts on `auth.uid()` and not on data
 * ---------------------------------------------------------------------------
 * Deliberately no fixtures. Asking the database "who do you think I am" is a
 * direct measurement of the property; asking "which listings can I see" measures
 * it through a view, a policy and a data load, any of which can mask a failure —
 * and an empty result is what this failure mode *looks* like. `direct-reads.test.ts`
 * covers the data-scoping side with fixtures; this one covers the mechanism.
 *
 * Needs a database. Skips itself without `DATABASE_URL` rather than failing a
 * laptop that has not started the Phase 1 container;
 * `infra/scripts/verify-phase3.sh` runs it with one attached, so the skip cannot
 * hide a regression from the phase gate.
 */

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

describeDb('claim isolation (needs DATABASE_URL)', () => {
  it('200 parallel calls across 50 users see only their own auth.uid()', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    const users = Array.from({ length: 50 }, () => randomUUID());
    // 200 requests over 50 users = each user issues 4 concurrent requests, which is
    // the shape that matters: the same identity on several connections at once, and
    // different identities interleaved on the same pooled connection.
    const requests = Array.from({ length: 200 }, (_, i) => users[i % users.length]);

    const results = await Promise.all(
      requests.map(async (id) => {
        const rows = await withUser({ id }, (tx) =>
          tx.$queryRawUnsafe<Array<{ uid: string | null; who: string; claims: string | null }>>(
            `SELECT auth.uid()::text AS uid,
                    current_user::text AS who,
                    current_setting('request.jwt.claims', true) AS claims`,
          ),
        );
        return { expected: id, ...rows[0] };
      }),
    );

    expect(results).toHaveLength(200);

    const crossTalk = results.filter((r) => r.uid !== r.expected);
    expect(
      crossTalk.slice(0, 5),
      `${crossTalk.length} of 200 requests saw another user's auth.uid()`,
    ).toEqual([]);

    // The second half of phase-1-findings §1: the claims alone are not enough.
    // `gezalink_app` is NOINHERIT, so without the role switch `auth.uid()` is
    // correct and `current_user` cannot read the table — a correct uid and zero
    // rows, which is the failure this whole phase is built around.
    for (const row of results) {
      expect(row.who).toBe('authenticated');
      expect(JSON.parse(row.claims!)).toMatchObject({ sub: row.expected, role: 'authenticated' });
    }
  });

  it('a guest gets anon and a NULL auth.uid(), never a fabricated one', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    const rows = await withUser(null, (tx) =>
      tx.$queryRawUnsafe<Array<{ uid: string | null; who: string; claims: string | null }>>(
        `SELECT auth.uid()::text AS uid, current_user::text AS who,
                current_setting('request.jwt.claims', true) AS claims`,
      ),
    );

    // Several functions treat a non-null auth.uid() as proof of a session, so a
    // synthesised guest uuid would be an authentication bypass.
    expect(rows[0].uid).toBeNull();
    expect(rows[0].who).toBe('anon');
    expect(JSON.parse(rows[0].claims!)).toEqual({ role: 'anon' });
  });

  it('interleaved guest and authenticated calls do not contaminate each other', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');
    const id = randomUUID();

    const read = (identity: { id: string } | null) =>
      withUser(identity, (tx) =>
        tx.$queryRawUnsafe<Array<{ uid: string | null; who: string }>>(
          `SELECT auth.uid()::text AS uid, current_user::text AS who`,
        ),
      ).then((rows) => rows[0]);

    // Alternating on purpose: `anon` and `authenticated` are different database
    // roles, so a leaked `SET ROLE` shows up here as a guest running as
    // `authenticated` — privilege escalation, not just a wrong id.
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, i) => read(i % 2 === 0 ? { id } : null)),
    );

    results.forEach((row, i) => {
      if (i % 2 === 0) {
        expect(row.uid).toBe(id);
        expect(row.who).toBe('authenticated');
      } else {
        expect(row.uid).toBeNull();
        expect(row.who).toBe('anon');
      }
    });
  });

  it('leaves no role or claim behind on the connection', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');
    const { prisma } = await import('@Gezalink/database');

    await withUser({ id: randomUUID() }, (tx) =>
      tx.$queryRawUnsafe(`SELECT auth.uid()`),
    );

    // Outside any `withUser` transaction the connection must be back to its baseline
    // role with no claims. This is the direct assertion that `SET LOCAL` is doing its
    // job: with a plain `SET`, the next statement on this pooled connection would
    // still be `authenticated` carrying the previous user's `sub` — which is how a
    // connection pool becomes a cross-tenant leak.
    //
    // The baseline is `service_role`, not `gezalink_app`, and that is deliberate:
    // `gezalink_app` is NOINHERIT with zero direct grants, so the pool sets
    // `options: -c role=service_role` at connection startup (see
    // packages/database/src/client.ts). What matters here is that it is NOT
    // `authenticated` and carries no claims.
    const rows = await prisma.$queryRawUnsafe<Array<{ who: string; claims: string | null }>>(
      `SELECT current_user::text AS who, current_setting('request.jwt.claims', true) AS claims`,
    );
    expect(rows[0].who).not.toBe('authenticated');
    expect(rows[0].who).not.toBe('anon');
    expect(rows[0].who).toBe(process.env.DATABASE_SESSION_ROLE ?? 'service_role');
    expect(rows[0].claims ?? '').toBe('');
  });
});
