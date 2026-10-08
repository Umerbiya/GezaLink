/**
 * Phase 6.4 — end-to-end scenarios A–H (stage-6.md, target §31).
 *
 *   npx tsx --conditions=react-server scripts/audit/e2e-scenarios.ts \
 *     [--report-out=<file.md>] [--only=A,F1] [--keep]
 *
 * Runs against a THROWAWAY CLONE of the post-Stage-5 replica (CREATE DATABASE … TEMPLATE),
 * COMMITTING as it goes, because the consumer RPCs run on their own connection
 * (`callRpcAs`) and cannot see an uncommitted fixture. The clone is dropped at the end
 * (`--keep` leaves it for inspection). Nothing touches the template.
 *
 * What is real here: the domain layer (`packages/api/src/domain/*`) with the global Prisma
 * client, and every consumer / partner RPC through `callRpcAs` (`SET LOCAL ROLE` +
 * `request.jwt.claims`) — the same two paths the portal and `apps/api` use. What is NOT
 * exercised (no browser, no device): the screens, the Next.js session/re-auth wrappers
 * (`closeListingDeal`, `verifyDeal` are `'use server'` + `getMyProfile()`), SMS delivery.
 * Those two Server Actions' DB effects are reproduced step-for-step, and labelled
 * `(emulates …)` in the report; the report's "Limits" section says the same.
 *
 * Every step records actor, entry point, expectation, what was observed, and the DB row(s)
 * that prove it (one query per step). Exit status is non-zero if any step fails.
 */

import { writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Client as PgClient } from 'pg';

const { Client } = createRequire(new URL('../../packages/api/package.json', import.meta.url))('pg') as typeof import('pg');
type Client = PgClient;
// Loaded lazily: rpc-error imports @Gezalink/database, whose Prisma client reads DATABASE_URL at import time.
let extractPgMessage: (e: unknown) => string = (e) => String((e as Error)?.message ?? e);

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const REPORT_OUT = arg('report-out');
const ONLY = arg('only')?.split(',').map((s) => s.trim().toUpperCase());
const KEEP = process.argv.includes('--keep');

const TEMPLATE = process.env.E2E_TEMPLATE_DB ?? 'gezalink_post5g_t';
const SUPER = process.env.SELFHOST_SUPERUSER_URL ?? 'postgres://postgres:devpassword@localhost:55433/postgres';
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
const SCRATCH = `e2e_${Date.now().toString(36)}`;

// ===========================================================================
// Recorder
// ===========================================================================

type Row = {
  scn: string; n: number; actor: string; via: string; expect: string; got: string; state: string; pass: boolean;
};
const rows: Row[] = [];
const counters = new Map<string, number>();

let pg!: Client; // superuser, scratch DB: fixtures + the one-query-per-step state probes

const short = (v: unknown): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 400 ? `${s.slice(0, 397)}…` : s;
};

/** One step. `fn` returns what it observed; throwing fails the step (unless `expectError`). */
async function step(
  scn: string,
  actor: string,
  via: string,
  expectText: string,
  fn: () => Promise<{ ok: boolean; got: unknown } | void>,
  state?: () => { sql: string; params?: unknown[] },
): Promise<void> {
  const n = (counters.get(scn) ?? 0) + 1;
  counters.set(scn, n);
  let pass = false;
  let got = '';
  try {
    const r = await fn();
    if (r) {
      pass = r.ok;
      got = short(r.got);
    } else {
      pass = true;
      got = 'ok';
    }
  } catch (e) {
    got = `THREW ${short(errCode(e))}`;
  }
  let st = '';
  if (state) {
    try {
      const sq = state();
      const { rows: r } = await pg.query(sq.sql, sq.params ?? []);
      st = short(r.length === 1 ? r[0] : r);
    } catch (e) {
      st = `(state query failed: ${(e as Error).message})`;
    }
  }
  rows.push({ scn, n, actor, via, expect: expectText, got, state: st, pass });
  if (!pass) console.error(`  FAIL ${scn}.${n} ${actor} ${via}: expected ${expectText}; got ${got}`);
}

/** What the action layer would report: PermissionDenied/DomainError codes, else the bare RAISE text (`toAppError`). */
function errCode(e: unknown): string {
  const x = e as { code?: string; appError?: { code?: string }; message?: string };
  if (x.appError?.code) return x.appError.code;
  if (x.code && !/^P\d{4}$/.test(x.code)) return x.code;
  return extractPgMessage(e) || x.message || String(e);
}

/** Runs `fn`; the step passes only if it refuses with `code` (a bare RAISE text or DomainError code). */
async function refuses(fn: () => Promise<unknown>, code: string | RegExp): Promise<{ ok: boolean; got: string }> {
  try {
    await fn();
    return { ok: false, got: 'no error' };
  } catch (e) {
    const got = String(errCode(e));
    const msg = String((e as Error).message ?? '');
    const ok = typeof code === 'string' ? got === code || msg.includes(code) : code.test(got) || code.test(msg);
    return { ok, got };
  }
}

const eq = (got: unknown, want: unknown) => ({ ok: JSON.stringify(got) === JSON.stringify(want), got });

const q1 = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> => {
  const { rows: r } = await pg.query(sql, params);
  if (r.length !== 1) throw new Error(`expected one row, got ${r.length}: ${sql}`);
  return r[0] as T;
};
const qid = async (sql: string, params: unknown[] = []) => (await q1<{ id: string }>(sql, params)).id;

// ===========================================================================
// Main
// ===========================================================================

async function main() {
  const admin = new Client({ connectionString: SUPER });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${SCRATCH} TEMPLATE "${TEMPLATE}"`);
  await admin.end();

  pg = new Client({ connectionString: withDb(SUPER, SCRATCH) });
  await pg.connect();

  // The Prisma client reads these at import time.
  process.env.DATABASE_URL = withDb(SUPER, SCRATCH);
  process.env.DIRECT_URL = process.env.DATABASE_URL;
  delete process.env.DATABASE_SESSION_ROLE;
  extractPgMessage = (await import('../../packages/api/src/rpc-error')).extractPgMessage;

  let failed = 0;
  try {
    const scenarios = await import('./e2e-scenarios-impl');
    await scenarios.runAll({ pg, step, refuses, eq, q1, qid, codeOf: errCode, only: ONLY });
  } catch (e) {
    console.error('scenario run aborted:', e);
    rows.push({ scn: 'harness', n: 1, actor: '-', via: 'runAll', expect: 'runs to completion', got: `THREW ${short(errCode(e))}`, state: '', pass: false });
  }
  failed = rows.filter((r) => !r.pass).length;
  report(failed);

  // The Prisma pool may still hold idle connections; DROP ... WITH (FORCE) under it would
  // surface as an unhandled pool 'error'. Drop from a detached process once this one is gone.
  await pg.end().catch(() => undefined);
  if (KEEP) console.log(`kept scratch database ${SCRATCH}`);
  else {
    const pgPath = createRequire(new URL('../../packages/api/package.json', import.meta.url)).resolve('pg');
    const code = `const {Client}=require(${JSON.stringify(pgPath)});` +
      `setTimeout(async()=>{const c=new Client({connectionString:${JSON.stringify(SUPER)}});await c.connect();` +
      `await c.query('DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)');await c.end();},1500);`;
    spawn(process.execPath, ['-e', code], { detached: true, stdio: 'ignore' }).unref();
  }
  process.exit(failed ? 1 : 0);
}

function report(failed: number) {
  const byScn = new Map<string, Row[]>();
  for (const r of rows) byScn.set(r.scn, [...(byScn.get(r.scn) ?? []), r]);
  const lines: string[] = [];
  lines.push('# Phase 6.4 — end-to-end scenarios');
  lines.push('');
  lines.push(`Generated by \`scripts/audit/e2e-scenarios.ts\` against a clone of \`${TEMPLATE}\`. ` +
    `**${rows.length - failed}/${rows.length} steps passed.**`);
  lines.push('');
  lines.push('## What this evidence is, and is not', '');
  lines.push('- **Real:** the domain layer (`packages/api/src/domain/*`) on the global Prisma client, and every consumer / partner RPC through `callRpcAs` (`SET LOCAL ROLE` + `request.jwt.claims`), against a committed clone of the post-Stage-5 database, with the real triggers, guards and SQL core. Concurrency cases use genuinely parallel connections.');
  lines.push('- **Emulated:** City Finance `verifyDeal` (a `\'use server\'` action behind a Better Auth session and re-auth) is reproduced as its two load-bearing writes: transaction and agreement to `verified`, then `fulfillRequirementForDeal` in the same transaction. Invoice numbering, commission ledger and payouts are not exercised here; the finance suite owns them. Steps that say `(emulated)` are these; scenario H and the edge cases run the same helper inside a larger step.');
  lines.push('- **Not exercised (no browser, no device):** screens and navigation, the phone-width browser in F1, partner-app and marketplace-app UI, SMS delivery (the OTP is read from the row, as the customer would read it aloud), and the HTTP redirect itself in the legacy-URL case (the redirect rule in `next.config.ts` and the `legacy_record_map` target are checked, not a request).');
  lines.push('- **Simulated clock:** "49 hours idle", "31 days old", "120 days later" are back-dated columns, not waiting.');
  lines.push('- **Data volume:** one city, three advisors, one premium broker. The restored production data is small, so this proves the rules, not load.');
  lines.push('');
  lines.push('| Scenario | Steps | Passed |');
  lines.push('|---|---|---|');
  for (const [s, rs] of byScn) lines.push(`| ${s} | ${rs.length} | ${rs.filter((r) => r.pass).length} |`);
  for (const [s, rs] of byScn) {
    lines.push('', `## ${s}`, '', '| # | Actor | Entry point | Expected | Observed (DB row read back) | |', '|---|---|---|---|---|---|');
    const cell = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');
    for (const r of rs) {
      lines.push(`| ${r.n} | ${cell(r.actor)} | ${cell(r.via)} | ${cell(r.expect)} | ${cell(r.got)} | ${r.pass ? 'PASS' : '**FAIL**'} |`);
    }
  }
  const out = lines.join('\n') + '\n';
  if (REPORT_OUT) writeFileSync(REPORT_OUT, out);
  console.log(`\n${rows.length - failed}/${rows.length} steps passed${REPORT_OUT ? `; report: ${REPORT_OUT}` : ''}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
