/**
 * The error contract — migration plan §3.4 and §3.7:
 *
 * > **Write a contract test that asserts every key in `partner-app`'s `MESSAGES`
 * > map is still producible by the API.** Without it, a silently renamed code
 * > turns a helpful message into a raw string in production.
 *
 * This does that, and then three things the plan does not ask for but that the
 * criterion is worthless without:
 *
 *  1. **It reads the maps from the apps' source**, not from a copy. A copied list
 *     is a list that stops matching the app the first time someone edits the app.
 *     `marketplace-app` has five more maps than the plan mentions, and they were
 *     found by reading rather than by being told.
 *  2. **It checks the codes the database actually raises**, in both directions.
 *     "Producible by the API" only means something if the code exists in a
 *     `RAISE EXCEPTION` somewhere in `functions.sql`.
 *  3. **It pins the three dead keys.** Three client keys are raised by no live
 *     function, so the plan's criterion is literally unsatisfiable for them. They
 *     are named and asserted-dead rather than quietly dropped from the count —
 *     see `../errors.ts` and `docs/api/phase-3-findings.md` §3.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  INTERNAL_ERROR,
  fromThrown,
  isRaiseCode,
  raiseError,
  statusForCode,
  toHttpError,
} from '../errors.ts';

const repoRoot = resolve(import.meta.dirname, '../../../..');

/**
 * Where each client keeps its code → copy map. Read from source so the test tracks
 * the apps rather than a snapshot of them.
 */
const CLIENT_MAPS = [
  ['partner-app/src/services/rpc.ts', 'MESSAGES'],
  // Phase 8 moved these three from `src/services/supabase/` to `src/services/api/`
  // (the transport swap off Supabase) — same const name, new home.
  ['marketplace-app/src/services/api/offers-repo.ts', 'ERROR_MESSAGES'],
  ['marketplace-app/src/services/api/owner-listings-repo.ts', 'ERROR_MESSAGES'],
  ['marketplace-app/src/services/api/boost-repo.ts', 'ERROR_MESSAGES'],
  ['marketplace-app/src/services/contact.ts', 'ERROR_MESSAGES'],
  ['marketplace-app/src/services/find-me.ts', 'ERROR_MESSAGES'],
] as const;

function clientErrorKeys(): Map<string, string[]> {
  const keys = new Map<string, string[]>();
  for (const [relPath, constName] of CLIENT_MAPS) {
    const source = readFileSync(join(repoRoot, relPath), 'utf8');
    const declaration = new RegExp(
      `const ${constName}: Record<string, string> = \\{([\\s\\S]*?)\\n\\};`,
    ).exec(source);
    if (!declaration) throw new Error(`could not find ${constName} in ${relPath}`);
    for (const m of declaration[1].matchAll(/^\s{2}([a-z][a-z0-9_]*):/gm)) {
      const existing = keys.get(m[1]) ?? [];
      existing.push(relPath);
      keys.set(m[1], existing);
    }
  }
  return keys;
}

/**
 * Migrations authored after the last extraction (`EXTRACTION.txt`): written and
 * reviewed, not yet applied to the live database. A code they raise is part of the
 * contract the apps ship against, so it counts. Once production is re-extracted
 * these fall out naturally (their timestamps predate the new extraction).
 */
function pendingMigrationSql(): string {
  const stamp = /extracted_at_utc\s*=\s*(\S+)/.exec(
    readFileSync(join(repoRoot, 'infra/postgres/extracted/EXTRACTION.txt'), 'utf8'),
  )?.[1];
  if (!stamp) throw new Error('EXTRACTION.txt has no extracted_at_utc');
  const cutoff = stamp.replace(/[^0-9]/g, '').slice(0, 14); // YYYYMMDDHHMMSS
  const dir = join(repoRoot, 'packages/database/prisma/migrations');
  return readdirSync(dir)
    .filter((name) => /^\d{14}_/.test(name) && name.slice(0, 14) > cutoff)
    .map((name) => readFileSync(join(dir, name, 'migration.sql'), 'utf8'))
    .join('\n');
}

/** Every bare `RAISE EXCEPTION '<code>'` in the live function bodies, plus pending migrations. */
function raisedCodes(): Set<string> {
  const sql =
    readFileSync(join(repoRoot, 'infra/postgres/extracted/functions.sql'), 'utf8') + '\n' + pendingMigrationSql();
  const codes = new Set<string>();
  for (const m of sql.matchAll(/raise\s+exception\s+'([^']+)'/gi)) {
    // Three triggers raise sentences rather than codes; those are not part of the
    // client contract and `isRaiseCode` deliberately suppresses them.
    if (isRaiseCode(m[1])) codes.add(m[1]);
  }
  return codes;
}

/**
 * Client keys no live function raises. They were not producible through PostgREST
 * either — dead copy for a code that never shipped or was renamed.
 *
 * Asserted as an exact list: if one of them starts being raised, or a *new* dead
 * key appears, this test says so instead of drifting.
 */
// `ambiguous_accepted_offers` joined the list when production was re-extracted after
// P5.1: its only raiser, `_resolve_lead_offer`, was dropped by 20261019130000.
const DEAD_CLIENT_KEYS = ['ambiguous_accepted_offers', 'blocked_by_admin', 'not_premium', 'slot_not_available'];

describe('error contract / every client key is producible', () => {
  const clientKeys = clientErrorKeys();
  const raised = raisedCodes();

  it('the clients between them map 75 codes', () => {
    // The plan says "~50" and names only partner-app. Pinned so the real number is
    // visible and a new map added to either app has to be wired in above.
    // 56 → 65 in Phase 4.1: marketplace-app gained copy for the workflow-rewrite codes a
    // customer-side call can now hit (offer_draft_not_found, listing_not_available,
    // customer_not_registered, not_a_customer, requirement_not_active,
    // requirement_not_found, customer_name_required, showing_not_cancellable,
    // sub_city_required). The "every key is producible" test below proves each is raised.
    // 65 → 73 in Phase 4.2: partner-app gained copy for the codes the executor, agreement and
    // offer-keyed deal calls now raise (not_executor, already_started, offer_not_accepted,
    // not_agreement_capturer, agreement_frozen_field, agreement_not_ready, deal_exists,
    // ambiguous_accepted_offers). `code_not_bound` is raised once the 3-arg photo overload is gone (Stage 5.3).
    // 73 → 75 in P1.3 (2026-10-19): partner-app gained copy for listing_not_closeable and
    // commission_split_invalid, raised by the single SQL deal close.
    // 75 → 76 in P2.2 (2026-10-20): partner-app gained copy for agreement_exists.
    // 76 → 78 in P3.1/P3.2 (2026-10-21): `deal_not_correctable` (partner-app) and
    // `listing_has_live_deal` (both apps), raised by the new deal-correction and withdrawal SQL.
    // 78 → 79 in P4.3 (2026-10-23): partner-app gained copy for `code_not_entered`.
    // 79 → 82 in P4.7: `dispute_exists`, `payout_on_hold`, `payout_not_disputable`.
    expect(clientKeys.size).toBe(82);
  });

  it('every client key that the database can raise round-trips verbatim', () => {
    const producible = [...clientKeys.keys()].filter((k) => raised.has(k));
    expect(producible.length).toBe(clientKeys.size - DEAD_CLIENT_KEYS.length);

    for (const code of producible) {
      // This is the whole contract: the code the database raised must come back out
      // of `toHttpError` untouched, in BOTH envelope fields — `error` for the plan's
      // shape, `message` because that is the field both apps index their map with.
      const { body } = toHttpError(code);
      expect(body.error, code).toBe(code);
      expect(body.message, code).toBe(code);
      expect(body.data).toBeNull();
    }
  });

  it('names exactly the keys no live function raises', () => {
    const dead = [...clientKeys.keys()].filter((k) => !raised.has(k)).sort();
    expect(dead).toEqual([...DEAD_CLIENT_KEYS].sort());
  });

  it('every code the database raises survives the mapping', () => {
    // The other direction: a code no client maps today still has to reach the
    // client verbatim, because that is what lets an app add copy for it later
    // without a server change.
    for (const code of raised) {
      const { body, status } = toHttpError(code);
      expect(body.error, code).toBe(code);
      expect(status, code).toBeGreaterThanOrEqual(400);
      expect(status, code).toBeLessThan(500);
    }
  });
});

describe('error contract / status mapping', () => {
  it('maps the four buckets a client or proxy behaves differently on', () => {
    expect(statusForCode('unauthenticated')).toBe(401);
    expect(statusForCode('not_authenticated')).toBe(401);
    expect(statusForCode('not_broker')).toBe(403);
    expect(statusForCode('forbidden')).toBe(403);
    expect(statusForCode('listing_not_found')).toBe(404);
    expect(statusForCode('offer_not_found')).toBe(404);
    expect(statusForCode('rate_limited')).toBe(429);
  });

  it('maps conflicts to 409 so a client does not retry them', () => {
    // Retrying any of these either double-books or double-spends.
    for (const code of ['slot_taken', 'offer_exists', 'code_already_consumed', 'boost_pending']) {
      expect(statusForCode(code), code).toBe(409);
    }
  });

  it('defaults to 422 for input problems', () => {
    for (const code of ['invalid_amount', 'offer_too_low', 'invalid_title', 'contact_required']) {
      expect(statusForCode(code), code).toBe(422);
    }
  });
});

describe('error contract / nothing but codes reaches a client', () => {
  it('suppresses prose exceptions from triggers', () => {
    // These three are real `RAISE EXCEPTION` texts in the live database. They are
    // messages, not codes: no client maps them, and they name columns.
    for (const prose of [
      'invoice_number is immutable',
      'closing_price is immutable once a deal is closed',
      'commission_rule_id is frozen once set',
    ]) {
      expect(isRaiseCode(prose)).toBe(false);
      expect(toHttpError(prose)).toEqual(INTERNAL_ERROR);
    }
  });

  it('suppresses a Postgres constraint violation', () => {
    // A check-constraint failure names the table, the constraint and often the
    // offending value. Forwarding it is how a schema leaks through an error.
    const violation =
      'new row for relation "offers" violates check constraint "offers_amount_positive"';
    expect(toHttpError(violation)).toEqual(INTERNAL_ERROR);
  });

  it('suppresses a connection failure', () => {
    expect(toHttpError('Can\'t reach database server at postgres:5432')).toEqual(INTERNAL_ERROR);
  });

  it('logs what it suppressed', () => {
    const logged: string[] = [];
    toHttpError('invoice_number is immutable', (m) => logged.push(m));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('invoice_number is immutable');
  });

  it('never forwards a thrown error to the client', () => {
    const logged: string[] = [];
    const mapped = fromThrown(new Error('ECONNREFUSED 10.0.0.5:6543'), (m) => logged.push(m));
    expect(mapped).toEqual(INTERNAL_ERROR);
    expect(logged[0]).toContain('ECONNREFUSED');
  });
});

describe('error contract / envelope shape', () => {
  it('4xx is { data: null, error: code, message: code }', () => {
    expect(raiseError('slot_taken')).toEqual({
      status: 409,
      body: { data: null, error: 'slot_taken', message: 'slot_taken' },
    });
  });

  it('rejects a code shaped like an injection attempt', () => {
    // `isRaiseCode` is also what stops a crafted exception message from being
    // echoed into a response.
    for (const hostile of [
      "'; drop table offers; --",
      'Slot_Taken',
      'slot taken',
      'x'.repeat(60),
      '',
    ]) {
      expect(isRaiseCode(hostile), hostile).toBe(false);
    }
  });
});
