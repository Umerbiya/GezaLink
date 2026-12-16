/**
 * dec-13 R5.3 finding F2: **function privileges on a database built the production way.**
 *
 * A database built by CI keeps every function's default `PUBLIC` execute, so a function the baseline revokes from `anon` and
 * `authenticated` by name is still callable by both through `PUBLIC`, and every test passes. Production has no `PUBLIC` execute on
 * the functions that came with the baseline (its `_cfg` ACL was `{gezalink_owner, service_role}`), so a call from a member's request
 * failed with 42501 there while CI stayed green: the posting-fee submit plan, the boost sheet, the VAT quote and `/v1/config`.
 *
 * The test removes `PUBLIC` execute from every function the baseline creates (inside the rolled-back transaction), which is the state
 * the member-side code must work in, and then:
 *   1. calls `_cfg` for every key it whitelists, as `authenticated` and as `anon`;
 *   2. pins which baseline functions `authenticated` may NOT execute. A new entry in that list is a decision somebody reads: either
 *      the function is internal (only another SECURITY DEFINER function or the service role calls it) and goes in the allow-list
 *      with the reason, or the member-side code calls it and needs a grant in a migration.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld } from './module-harness';

/** The functions the baseline creates, from its SQL. */
function baselineFunctions(): string[] {
  const sql = readFileSync(
    join(__dirname, '..', '..', '..', 'database', 'prisma', 'migrations', '00000000000000_baseline', 'migration.sql'),
    'utf8',
  );
  return [...new Set([...sql.matchAll(/^CREATE (?:OR REPLACE )?FUNCTION public\.([a-z_0-9]+)\(/gim)].map((m) => m[1]!))];
}

/**
 * Baseline functions `authenticated` cannot execute once `PUBLIC` is gone, and why that is right. Every one is reached only from a
 * SECURITY DEFINER function (which runs as its owner) or by the service role; none appears in a SECURITY INVOKER function, a policy,
 * a view or a column default (checked by query on 2026-12-16).
 */
const INTERNAL_ONLY = new Map<string, string>([
  ['_normalize_phone', 'called inside SECURITY DEFINER doors'],
  ['_profile_active', 'called inside SECURITY DEFINER doors'],
  ['_profile_verified_contacts', 'called inside SECURITY DEFINER doors'],
  ['_require_staff', 'the first line of the staff-only SECURITY DEFINER functions'],
  ['notify_saved_search_matches', 'the saved-search cron, service role'],
  ['_transition_listing', 'the service role door; members go through _move_listing'],
  ['_transition_listings', 'the service role door (the expiry cron)'],
  ['_transition_verification', 'the service role door'],
]);

describe('the baseline function list', () => {
  it('is read from the baseline (the check cannot pass vacuously)', () => {
    const fns = baselineFunctions();
    expect(fns.length).toBeGreaterThan(50);
    for (const f of ['_cfg', '_transition_listing', 'owner_create_listing']) expect(fns, f).toContain(f);
  });
});

describe.skipIf(!hasDatabase)('function privileges without PUBLIC (the production ACL)', () => {
  async function withoutPublic(w: Parameters<Parameters<typeof inWorld>[0]>[0]): Promise<void> {
    const names = baselineFunctions();
    await w.tx.$executeRawUnsafe(`
      DO $$
      DECLARE r record;
      BEGIN
        FOR r IN
          SELECT p.oid::regprocedure AS sig
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.proname = ANY (${sqlArray(names)})
        LOOP
          EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', r.sig);
        END LOOP;
      END $$`);
  }

  it('the revocation really removes PUBLIC execute (the emulation is not a no-op)', () =>
    inWorld(async (w) => {
      await withoutPublic(w);
      const r = await w.one<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = '_cfg'
           AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')`,
      );
      expect(r.n).toBe(0);
    }));

  for (const role of ['authenticated', 'anon'] as const) {
    it(`${role} can read every whitelisted setting through _cfg`, () =>
      inWorld(async (w) => {
        const src = await w.one<{ prosrc: string }>(`SELECT prosrc FROM pg_proc WHERE proname = '_cfg' AND pronamespace = 'public'::regnamespace`);
        const list = /IN \(([^)]*)\)/.exec(src.prosrc)?.[1] ?? '';
        const keys = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
        expect(keys.length).toBeGreaterThanOrEqual(11);
        await withoutPublic(w);
        await w.tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        for (const k of keys) {
          // a seeded row or the function's default: either way a number, never 42501
          const rows = await w.rows<{ v: string | null }>(`SELECT public._cfg('${k}')::text AS v`);
          expect(rows, k).toHaveLength(1);
        }
      }));
  }

  it('the baseline functions authenticated cannot execute are exactly the internal ones', () =>
    inWorld(async (w) => {
      await withoutPublic(w);
      const rows = await w.rows<{ proname: string }>(
        `SELECT DISTINCT p.proname
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.proname = ANY (${sqlArray(baselineFunctions())})
           AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
         ORDER BY 1`,
      );
      expect(rows.map((r) => r.proname)).toEqual([...INTERNAL_ONLY.keys()].sort());
    }));
});

/** A SQL text[] literal of identifier-safe names (they come from the baseline file, matched by `[a-z_0-9]+`). */
function sqlArray(names: string[]): string {
  if (names.some((n) => !/^[a-z_0-9]+$/.test(n))) throw new Error('unsafe function name');
  return `ARRAY[${names.map((n) => `'${n}'`).join(',')}]::text[]`;
}
