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
 * Where the client keeps its code → copy map. Read from source so the test tracks
 * the apps rather than a snapshot of them.
 */
const CLIENT_MAPS = [
  // Phase 8 moved the maps from `src/services/supabase/` to `src/services/api/`. The v1 `offers-repo.ts` map went in S5.2, when the
  // v1 offers screens were replaced by the v2 ones (the offer contracts have their own map, below).
  // S3.6: the lister screens' map (listing doors, media, verification) moved out of `owner-listings-repo`, which was deleted with the
  // owner screens; the boost map went with `boost-repo` (boosts return in Stage 4 on the v2 module).
  ['marketplace-app/src/lib/listing-errors.ts', 'ERROR_MESSAGES'],
  // S5.1: the chat screens' map (the codes of the `engagement.*` contracts).
  ['marketplace-app/src/lib/chat-errors.ts', 'ERROR_MESSAGES'],
  // S5.2: the offer screens' map (the codes of the offer contracts).
  ['marketplace-app/src/lib/offer-errors.ts', 'ERROR_MESSAGES'],
  // S5.3: the viewing screens' map (the codes of the viewing contracts).
  ['marketplace-app/src/lib/viewing-errors.ts', 'ERROR_MESSAGES'],
  // S5.5: the preference centre's map (the codes of the `notifications.*` contracts).
  ['marketplace-app/src/lib/notification-errors.ts', 'ERROR_MESSAGES'],
  // S6.4: Plan & billing, Invoices and the agency page (the codes of the plan, invoice and agency contracts).
  ['marketplace-app/src/lib/plan-errors.ts', 'ERROR_MESSAGES'],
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

/**
 * Every `new DomainError('<code>')` in the v2 module services (`packages/api/src/modules/**`, S3.1): contract-first endpoints
 * raise their refusals from TypeScript, and `errorFor` passes the code through bare, exactly as it does a `RAISE EXCEPTION`.
 */
function tsRaisedCodes(): Set<string> {
  const root = join(repoRoot, 'packages/api/src/modules');
  const codes = new Set<string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(path);
      } else if (entry.name.endsWith('.ts')) {
        for (const m of readFileSync(path, 'utf8').matchAll(/new DomainError\('([a-z][a-z0-9_]*)'/g)) codes.add(m[1]);
      }
    }
  };
  walk(root);
  return codes;
}

/** Every bare `RAISE EXCEPTION '<code>'` in the live function bodies, plus pending migrations, plus the codes the module services raise. */
function raisedCodes(): Set<string> {
  const sql =
    readFileSync(join(repoRoot, 'infra/postgres/extracted/functions.sql'), 'utf8') + '\n' + pendingMigrationSql();
  const codes = new Set<string>();
  for (const m of sql.matchAll(/raise\s+exception\s+'([^']+)'/gi)) {
    // Three triggers raise sentences rather than codes; those are not part of the
    // client contract and `isRaiseCode` deliberately suppresses them.
    if (isRaiseCode(m[1])) codes.add(m[1]);
  }
  for (const code of tsRaisedCodes()) codes.add(code);
  // `assertCan` refuses a suspended user with this wire code (`PermissionDeniedError.reason`).
  codes.add('account_suspended');
  return codes;
}

/**
 * Client keys no live function raises. They were not producible through PostgREST
 * either — dead copy for a code that never shipped or was renamed.
 *
 * Asserted as an exact list: if one of them starts being raised, or a *new* dead
 * key appears, this test says so instead of drifting.
 */
// The four keys that used to be here (`ambiguous_accepted_offers`, `blocked_by_admin`, `not_premium`,
// `slot_not_available`) were all partner-app copy, which went with partner-app (S1.2).
//
// S2.5 re-extracted the catalog after the v2 migrations, and 33 more keys went dead: they are the copy for the
// offer, deal-price, boost and contact-attempt RPCs that S2.2 archived and replaced with `gone_upgrade_required`
// stubs. The three client maps that hold them (`offers-repo`, `boost-repo`, the deal fields of `owner-listings-repo`,
// and two keys of `contact.ts`) belong to screens v2 retires: the offers and boost flows are rebuilt on the v2 modules
// in Stages 4 and 5, which delete these keys. Until then they are pinned here, named, rather than dropped from the
// contract: an installed build still shows this copy.
// S4.1: `invalid_amount` left this list. The billing service raises it (`new DomainError('invalid_amount')`) for a price or a quote amount that is not
// money, so it is producible again (the v1 offer RPC that used to raise it is archived; the copy in `offers-repo` was always for that).
// S3.4: `profile_not_found` left this list. The verification service raises it (`new DomainError('profile_not_found')`) when the
// caller's account facts cannot be read, so it is producible again.
// S5.2: the v1 offers screens and their map are gone, and with them nineteen of these keys; `offer_not_found` is raised again by the offer doors.
// dec-8 M7: `services/contact.ts` was deleted (no importer), and with it the last dead key, `not_high_value`. The list is empty.
const DEAD_CLIENT_KEYS: string[] = [];

describe('error contract / every client key is producible', () => {
  const clientKeys = clientErrorKeys();
  const raised = raisedCodes();

  it('the client maps between them hold 130 codes', () => {
    // Pinned so a new map, or a new key in one, has to be wired in above on purpose.
    // 82 → 45 in S1.2: partner-app's `MESSAGES` map left with partner-app. Only marketplace-app's
    // five maps remain. 45 → 44 at the Stage 1 gate: `services/find-me.ts` was deleted with the find-me screens.
    // 44 → 53 in S3.1: the nine codes the listing lifecycle service raises (account_suspended, phone_not_verified,
    // incomplete_listing, invalid_outcome, revision_not_found, revision_not_pending, media_not_found, invalid_media_key,
    // too_many_photos), added to `owner-listings-repo`. 53 → 68 in S3.4: the fifteen codes the verification service raises for a
    // lister (verification_pending, already_verified, wrong_account_type, invalid_document_type, invalid_document_no, invalid_name,
    // invalid_tin, invalid_expiry, expiry_required, invalid_evidence_count, invalid_evidence_key, evidence_not_uploaded,
    // verification_not_found, unsupported_format, file_too_large), added to `owner-listings-repo`. 68 → 54 in S3.6: `owner-listings-repo` and
    // `boost-repo` were deleted with the owner screens (the deal, boost and v1 owner codes went with them, ten of them dead keys
    // pinned below); the lister screens' codes now live in `src/lib/listing-errors.ts` and gained `invalid_date`, `video_already_exists`.
    // 54 → 68 in S4.4: the fourteen codes of the posting fee (duration_required, invalid_duration, posting_fee_unavailable,
    // payment_under_review, product_not_found, product_not_available, price_not_set, reference_exhausted, order_not_found,
    // receipt_key_mismatch, invalid_sha256, invalid_payer_name, invalid_paid_at, receipt_not_uploaded), added to `listing-errors.ts`.
    // 68 → 72 in S4.5: the four codes of the Boost sheet (listing_not_boostable, boost_already_applied, refresh_too_soon, boost_unavailable).
    // 72 → 90 in S5.1: `src/lib/chat-errors.ts`, the eighteen codes of the `engagement.*` contracts that no other map already named (a code two maps share
    // counts once). `rate_limited` is raised by the message limiter now (`new DomainError('rate_limited')`), so it leaves the dead keys below.
    // 90 → 79 in S5.2: the v1 offers map (`offers-repo.ts`) went with the v1 offers screens, taking eighteen keys no other map names (nineteen
    // dead ones, `offer_not_found` among them, which the offers doors raise again), and the new `src/lib/offer-errors.ts` added the nine
    // codes of the offer contracts that no other map names.
    // 79 → 92 in S5.3: `src/lib/viewing-errors.ts`, the thirteen codes of the viewing contracts that no other map names (viewing_not_found,
    // viewing_not_open, viewing_not_your_turn, viewing_already_open, viewing_slots_invalid, viewing_slot_too_soon, viewing_slot_too_far,
    // viewing_slot_not_offered, viewing_slot_passed, viewing_not_over, viewing_not_confirmed, invalid_viewing, cannot_view_own_listing).
    // 92 → 97 in S5.4: `src/lib/chat-errors.ts`, the five codes of the contact and analytics contracts that no other map names
    // (cannot_reveal_own_listing, lister_phone_unavailable, reveal_limit_reached, analytics_not_in_plan, too_many_events).
    // 97 → 100 in S5.5: `src/lib/notification-errors.ts`, the three new codes of the preference centre (notification_locked,
    // invalid_notification_preference, invalid_notification_locale); the other three it names were already in another map.
    // 100 → 123 in S6.4: `src/lib/plan-errors.ts`, the codes of the plan, invoice and agency contracts no other map names (the pin was
    // only moved in S7.1). S7.1 adds `rate_limited` to the offer and viewing maps, a code the chat map already names: no change.
    // 123 → 124 in dec-8 M6: `feature_disabled` in `listing-errors.ts`, the refusal of any paid action while its release flag is off.
    // 124 → 123 in dec-8 M7: `services/contact.ts` was deleted, taking `not_high_value`, the one key no other map names.
    // 123 → 127 with the contact preferences: `src/lib/chat-errors.ts` names contact_channel_disabled, invalid_contact_channel,
    // telegram_username_required and telegram_username_invalid, which no other map does.
    // 127 → 128 in dec-13 R3.4: `text_policy_violation` in `listing-errors.ts`, the refusal of a live edit whose wording breaks the text policy.
    // 128 → 130 in dec-23 5.3: invalid_billing_name and invalid_address, the refusals of the "billed to" form in `plan-errors.ts`.
    expect(clientKeys.size).toBe(130);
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
