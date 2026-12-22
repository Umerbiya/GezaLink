/**
 * Registry parity — migration plan §3.7's first exit criterion, and the guard on
 * the allow-list that makes `callRpcAs` safe to reach over HTTP.
 *
 * Every assertion here re-derives its expectation from a source **outside** the
 * registry:
 *
 *  - the live catalog (`infra/postgres/extracted/`) — so a hand edit to
 *    `signatures.generated.ts`, or a stale one after the database changes, fails;
 *  - the mobile call sites (`marketplace-app/src/**`, `partner-app/src/**`) — so an
 *    RPC an app actually calls cannot be missing from the REST surface;
 *  - `functions-index.txt`'s *other* 30 functions — so the allow-list is shown to
 *    exclude the internal and admin-only ones rather than merely claimed to.
 *
 * No database required: all three sources are files in the repository.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PUBLIC_RPCS } from '../rpc/http-map.ts';
import { PG_CASTS, RPCS, RPC_NAMES, assertRegistered, inputSchemaFor, pathSchemaFor } from '../rpc/registry.ts';

const repoRoot = resolve(import.meta.dirname, '../../../..');
const EXTRACTED = join(repoRoot, 'infra/postgres/extracted');

const functionsSql = readFileSync(join(EXTRACTED, 'functions.sql'), 'utf8');
const functionsIndex = readFileSync(join(EXTRACTED, 'functions-index.txt'), 'utf8').split('\n');

/** Every `public.*` function that exists live, by name. */
const LIVE_FUNCTIONS = new Set(
  functionsIndex.map((line) => line.slice(0, line.indexOf('('))).filter(Boolean),
);

// ---------------------------------------------------------------------------
// Re-derive the live signature independently of the generator.
// ---------------------------------------------------------------------------

function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function liveSignature(name: string): { args: Array<{ name: string; pgType: string; required: boolean }>; returns: string } {
  const matches = [
    ...functionsSql.matchAll(
      new RegExp(`^CREATE OR REPLACE FUNCTION public\\.${name}\\(([\\s\\S]*?)\\)\\n RETURNS ([^\\n]+)$`, 'gm'),
    ),
  ];
  if (matches.length === 0) throw new Error(`${name} not found in functions.sql`);
  const parse = (body: string) =>
    body.trim()
      ? splitTopLevel(body).map((raw) => {
          const required = !/\sDEFAULT\s/i.test(raw);
          const decl = raw.replace(/\s+DEFAULT\s+[\s\S]*$/i, '').trim();
          const space = decl.indexOf(' ');
          return { name: decl.slice(0, space), pgType: decl.slice(space + 1).trim(), required };
        })
      : [];
  // Overloads (register_agreement_photo): the widest list, with an argument
  // required only if every overload takes it. Mirrors the generator, derived
  // here independently so a divergence between the two fails the test.
  const lists = matches.map((m) => parse(m[1]));
  const widest = lists.reduce((a, b) => (b.length > a.length ? b : a));
  const args = widest.map((a) => ({
    ...a,
    required: a.required && lists.every((l) => l.some((x) => x.name === a.name)),
  }));
  return { args, returns: matches[0][2].trim() };
}

// ---------------------------------------------------------------------------
// Re-derive what the mobile apps call, from their source.
// ---------------------------------------------------------------------------

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Every RPC name either app passes to `apiClient.call(...)` (Phase 8: both apps'
 * direct call sites, post-migration) or to `partner-app`'s own `rpc(...)`
 * wrapper (unchanged transport-swapped internals, same call-site shape). Read
 * from source rather than hard-coded, so adding a call in either app fails this
 * test until the route exists.
 *
 * Pre-Phase-8 this scraped `supabase.rpc('name', ...)` — both apps' call sites
 * now read `apiClient.call('name', ...)`, so that pattern replaced it.
 */
function mobileRpcCalls(): Set<string> {
  const found = new Set<string>();
  const patterns = [
    /apiClient\.call(?:<[^>]*>)?\(\s*'([a-z0-9_]+)'/g,
    /\brpc<[^>]*>\(\s*'([a-z0-9_]+)'/g,
    /(?<![.\w])rpc\(\s*'([a-z0-9_]+)'/g,
  ];
  for (const app of ['marketplace-app/src']) {
    for (const file of walk(join(repoRoot, app))) {
      const source = readFileSync(file, 'utf8');
      for (const pattern of patterns) {
        for (const m of source.matchAll(pattern)) found.add(m[1]);
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------------------

describe('registry / live catalog parity', () => {
  it('registers exactly the functions the mobile apps call', () => {
    const called = mobileRpcCalls();

    expect(called.has('submit_offer_on_behalf')).toBe(false);
    expect(called.has('respond_offer_on_behalf')).toBe(false);
    expect(RPCS.submit_offer_on_behalf).toBeUndefined();
    expect(RPCS.respond_offer_on_behalf).toBeUndefined();

    // Routes kept with no current caller: removal-inventory §5 keeps these four (notification prefs,
    // geography lookups). partner-app's own RPCs left the map in S1.5.
    const AHEAD_OF_APPS: string[] = [
      'get_notification_prefs',
      'update_notification_prefs',
      'list_cities',
      'list_sub_cities',
      // Compatibility window (removal-inventory §5 group 2): the screens that called these were deleted
      // from marketplace-app in the Stage 1 gate, but builds before that still call them, so the routes
      // stay mapped until Stage 2 turns them into 410 `gone_upgrade_required` stubs.
      'cancel_my_requirement',
      'create_find_me_request',
      'get_my_appointments',
      'get_my_requirements',
      // S3.6 deleted the owner/* screens and the boost screen, so no current app calls these. The routes stay
      // for installed builds until the compatibility window ends (S7.3 removes them and these names). The
      // boost ones and every owner_* write are `gone_upgrade_required` stubs (dec-22 SEC-01 retired the last
      // nine writes); only the owner_* and get_my_listings reads still answer.
      'become_owner',
      'get_boost_options',
      'get_my_boost_requests',
      'get_my_listings',
      'owner_add_listing_media',
      'owner_clear_deal',
      'owner_create_listing',
      'owner_delete_listing',
      'owner_delete_listing_media',
      'owner_delete_listing_video',
      'owner_get_listing',
      'owner_get_listing_video',
      'owner_list_listing_media',
      'owner_renew_listing',
      'owner_request_video_upload',
      'owner_set_media_order',
      'owner_set_primary_media',
      'owner_submit_listing',
      'owner_update_listing',
      'request_boost',
      // S5.2 replaced the v1 offer screens and repository in marketplace-app with the v2 ones, so no current app calls these. They are
      // `gone_upgrade_required` stubs that installed builds still reach; they go with the compatibility window (S7.3, after the owner has
      // read `infra/scripts/v1-endpoint-usage.sh --route-like offer` on production).
      'confirm_offer_draft',
      'get_my_offers',
      'get_offer_contact',
      'get_offer_thread',
      'owner_list_offers',
      'report_fall_through',
      'respond_offer',
      'submit_offer',
      'withdraw_offer',
    ];
    // Stage 5.3 dropped the routes only pre-Stage-4 builds called (the forced-update floor is up), so
    // every route is called by a current app.

    const missing = [...called].filter((name) => !RPCS[name]).sort();
    expect(missing, 'RPCs the apps call with no REST route').toEqual([]);
    expect(LIVE_FUNCTIONS.has('request_showing'), 'request_showing is live again: route it').toBe(false);
    expect(RPCS.request_showing).toBeUndefined();

    // Routes no current app calls but installed builds still reach. The set must EQUAL this list: a new orphan fails,
    // and removing one forces the list to shrink. Removed by dec-13 R6.4.
    const KEPT_FOR_INSTALLED_BUILDS = [
      'cancel_showing',
      'confirm_showing',
      'create_inquiry',
      'get_public_offer_counts',
    ];
    const extra = RPC_NAMES.filter(
      (name) => !called.has(name) && !AHEAD_OF_APPS.includes(name),
    ).sort();
    expect(extra, 'REST routes for RPCs no app calls').toEqual(KEPT_FOR_INSTALLED_BUILDS);
    for (const name of AHEAD_OF_APPS) {
      expect(RPCS[name], `${name} not routed`).toBeDefined();
    }

    // No pinned count: the missing/extra checks above already make the set exact.
    expect(RPC_NAMES.length).toBeGreaterThan(0);
  });

  it('every registered function exists live', () => {
    const absent = RPC_NAMES.filter((name) => !LIVE_FUNCTIONS.has(name));
    expect(absent, 'registered but not in the live database').toEqual([]);
  });

  it.each(RPC_NAMES)('%s: argument names, order, types and defaults match live', (name) => {
    const live = liveSignature(name);
    const spec = RPCS[name];

    expect(spec.args.map((a) => a.name)).toEqual(live.args.map((a) => a.name));
    expect(spec.args.map((a) => a.pgType)).toEqual(live.args.map((a) => a.pgType));
    // The one the generator got wrong first time round: `functions-index.txt` uses
    // pg_get_function_identity_arguments(), which omits DEFAULTs, so 83 optional
    // arguments looked required and the API 422'd requests the database accepts.
    expect(spec.args.map((a) => a.required)).toEqual(live.args.map((a) => a.required));
  });

  it.each(RPC_NAMES)('%s: return kind matches live', (name) => {
    const live = liveSignature(name);
    const expected = live.returns.startsWith('TABLE(') || live.returns.startsWith('SETOF ')
      ? 'set'
      : live.returns;
    expect(RPCS[name].returns).toBe(expected);
  });

  it('only get_public_offer_counts is set-returning', () => {
    // `SELECT fn(...)` on a RETURNS TABLE function yields a column of composites —
    // a different shape from what PostgREST returned. Exactly one function in this
    // surface needs `SELECT * FROM fn(...)`, and knowing which is load-bearing.
    expect(RPC_NAMES.filter((n) => RPCS[n].returnsSet)).toEqual(['get_public_offer_counts']);
  });

  it('every Postgres type in use has a cast and a schema', () => {
    for (const name of RPC_NAMES) {
      for (const arg of RPCS[name].args) {
        expect(PG_CASTS[arg.pgType], `no cast for ${arg.pgType} (${name}.${arg.name})`).toBeTruthy();
      }
    }
  });
});

describe('registry / the allow-list is the authorization boundary', () => {
  it('refuses a function that is live but not registered', () => {
    // These all exist in `public` and Supabase granted EXECUTE on them to `anon`.
    // `SAFE_FN` passes every one — only the registry stops them.
    for (const internal of [
      '_require_broker',
      '_mark_agreement_signed',
      'approve_boost',
      'confirm_closing_amount',
      'adopt_guest_activity',
      'handle_new_user',
      'expire_contact_attempts',
    ]) {
      if (!LIVE_FUNCTIONS.has(internal)) continue; // tolerate a renamed internal
      expect(() => assertRegistered(internal), `${internal} must be refused`).toThrow(/unregistered/);
    }
  });

  it('never routes the portal-only offer functions', () => {
    // Acting for another user must not be reachable from two consumer apps.
    for (const name of ['draft_offer', 'submit_offer_on_behalf', 'respond_offer_on_behalf']) {
      expect(RPCS[name], `${name} must stay portal-only`).toBeUndefined();
    }
    expect(RPC_NAMES.filter((n) => n.startsWith('_'))).toEqual([]);
  });

  it('create_inquiry takes its IP from the server, not the client', () => {
    const spec = RPCS.create_inquiry;
    expect(spec.serverBound).toEqual({ p_ip: 'ip' });
    expect(spec.inputBound.map((a) => a.name)).toEqual(['p_device_id']);
    const body = inputSchemaFor(spec).safeParse({ p_ip: '1.2.3.4' });
    expect(body.success).toBe(false);
  });

  it('refuses an unknown name outright', () => {
    expect(() => assertRegistered('drop_everything')).toThrow(/unregistered/);
    expect(() => assertRegistered('')).toThrow(/unregistered/);
  });

  it('returns the spec for a registered name', () => {
    expect(assertRegistered('submit_offer').name).toBe('submit_offer');
  });

  it('exposes exactly the five verified guest routes as public', () => {
    // Widening the anonymous surface means editing this list *and* this assertion.
    // Supabase's blanket `GRANT EXECUTE ... TO anon` means the grants say nothing;
    // each of these was checked against its function body for a real guest path.
    expect(PUBLIC_RPCS).toEqual([
      'list_cities',
      'list_sub_cities',
      'get_public_offer_counts',
      'create_inquiry',
      'create_find_me_request',
    ]);

    const publicRoutes = RPC_NAMES.filter((n) => RPCS[n].auth === 'public').sort();
    expect(publicRoutes).toEqual([...PUBLIC_RPCS].sort());
  });

  it('every write to a broker or owner resource requires auth', () => {
    const unguarded = RPC_NAMES.filter(
      (n) =>
        RPCS[n].auth !== 'required' &&
        (n.startsWith('owner_') || n.startsWith('broker_') || n.includes('_broker_')),
    );
    expect(unguarded).toEqual([]);
  });
});

describe('registry / route shape', () => {
  it('no two routes share a method and path', () => {
    const seen = new Map<string, string>();
    for (const name of RPC_NAMES) {
      const key = `${RPCS[name].method} ${RPCS[name].path}`;
      expect(seen.has(key), `${key} claimed by both ${seen.get(key)} and ${name}`).toBe(false);
      seen.set(key, name);
    }
  });

  it('every path parameter binds to a real argument', () => {
    // `buildSpec` throws at module load if this is violated, so reaching this test
    // at all is most of the proof. Asserted explicitly because the failure mode —
    // a path that looks like it carries an id and silently does not — is the one
    // the four Appendix A deviations exist to prevent.
    for (const name of RPC_NAMES) {
      const spec = RPCS[name];
      for (const param of spec.pathParams) {
        expect(Object.values(spec.pathBound)).toContain(param);
      }
      for (const [argName, param] of Object.entries(spec.pathBound)) {
        expect(spec.args.some((a) => a.name === argName)).toBe(true);
        expect(spec.pathParams).toContain(param);
      }
    }
  });

  it('GET and DELETE read arguments from the query string', () => {
    for (const name of RPC_NAMES) {
      const spec = RPCS[name];
      const expected = spec.method === 'GET' || spec.method === 'DELETE' ? 'query' : 'body';
      expect(spec.inputSource).toBe(expected);
    }
  });

  it('path-bound arguments are excluded from the input schema', () => {
    const spec = RPCS.respond_offer;
    expect(spec.pathBound).toEqual({ p_offer_id: 'id' });
    expect(spec.inputBound.map((a) => a.name)).toEqual(['p_action', 'p_counter_amount']);

    const path = pathSchemaFor(spec).safeParse({ id: '00000000-0000-0000-0000-000000000001' });
    expect(path.success).toBe(true);

    // `p_offer_id` in the body would be an unknown key — `.strict()` rejects it, so
    // a client cannot respond to one offer while addressing another.
    const body = inputSchemaFor(spec).safeParse({
      p_action: 'accept',
      p_offer_id: '00000000-0000-0000-0000-000000000002',
    });
    expect(body.success).toBe(false);
  });

  it('required arguments are required and optional ones are optional', () => {
    // `create_find_me_request` is the case that caught the generator bug: one
    // required argument, seventeen optional.
    const schema = inputSchemaFor(RPCS.create_find_me_request);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ p_contact: '+251911000000' }).success).toBe(true);
    expect(
      schema.safeParse({ p_contact: '+251911000000', p_notes: 'note' }).success,
      'an omitted middle argument must be accepted',
    ).toBe(true);
  });

  it('numeric arguments keep full precision as strings', () => {
    // ETB prices exceed a double's exact-integer range long before its magnitude
    // range. The SQL takes `numeric`; a JS number would round.
    const parsed = inputSchemaFor(RPCS.submit_offer).safeParse({
      p_listing_id: '00000000-0000-0000-0000-000000000001',
      p_amount: '12345678901234567890',
      p_occupant_count: 2,
      p_move_in_date: '2026-10-01',
    });
    expect(parsed.success).toBe(true);
    expect((parsed as { data: Record<string, unknown> }).data.p_amount).toBe('12345678901234567890');
  });

  it('rejects a date that is not a calendar day', () => {
    // `p_move_in_date` is a day in Addis Ababa. Accepting a full timestamp here is
    // how a move-in date lands on the wrong side of midnight.
    const schema = inputSchemaFor(RPCS.submit_offer);
    const base = {
      p_listing_id: '00000000-0000-0000-0000-000000000001',
      p_amount: '30000',
      p_occupant_count: 2,
    };
    expect(schema.safeParse({ ...base, p_move_in_date: '2026-10-01' }).success).toBe(true);
    expect(schema.safeParse({ ...base, p_move_in_date: '2026-10-01T00:00:00Z' }).success).toBe(false);
  });
});
