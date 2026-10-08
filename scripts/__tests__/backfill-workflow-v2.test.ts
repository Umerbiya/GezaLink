/**
 * Stage 6.1 — the backfill, end to end, on a fixture copy of the pre-contract schema.
 *
 * `scripts/backfill-workflow-v2.ts` reads the legacy CRM tables that Stage 5.3 drops, so
 * it can only be tested against a database that still has them: the Stage 5.2 rehearsal
 * database (`BACKFILL_TEMPLATE_DB`, default `rehearsal_pre`) — schema only, no rows. Each
 * run clones it, loads `fixtures/legacy-crm.sql` (invented rows), runs the real script
 * and the real gate (`infra/scripts/verify-workflow-backfill.sh`), then drops the clone.
 *
 * Skips (loudly) when the server or the template is absent.
 *
 *   node --import tsx --test scripts/__tests__/backfill-workflow-v2.test.ts
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const REPO = resolve(__dirname, '..', '..');
const CONTAINER = process.env.SELFHOST_PG_CONTAINER ?? 'gezalink-selfhost-postgres';
const TEMPLATE = process.env.BACKFILL_TEMPLATE_DB ?? 'rehearsal_pre';
const HOST_URL = process.env.SELFHOST_SERVER_URL ?? 'postgres://postgres:devpassword@localhost:55433';
const SCRATCH = `bf_test_${process.pid}`;
const SCRATCH_URL = `${HOST_URL}/${SCRATCH}`;

function psql(db: string, sql: string, stdin?: string): { ok: boolean; out: string } {
  const args = ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', db, '-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1'];
  if (!stdin) args.push('-c', sql);
  const r = spawnSync('docker', args, { input: stdin, encoding: 'utf8' });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}
const q = (sql: string) => {
  const r = psql(SCRATCH, sql);
  assert.ok(r.ok, `${sql}\n${r.out}`);
  return r.out;
};
const n = (sql: string) => Number(q(sql));

const template = psql('postgres', `select 1 from pg_database where datname='${TEMPLATE}'`);
const available = template.ok && template.out === '1';

function backfill(reportOut: string) {
  const r = spawnSync('npx', ['tsx', 'scripts/backfill-workflow-v2.ts', '--apply', `--report-out=${reportOut}`], {
    cwd: REPO,
    env: { ...process.env, DIRECT_URL: SCRATCH_URL },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  return readFileSync(reportOut, 'utf8');
}

/** Sum of every step's "Mapped" column in a report. */
function mappedTotal(report: string): number {
  return report
    .split('\n')
    .filter((l) => /^\| \d+[a-z]?\. /.test(l))
    .reduce((sum, l) => sum + Number(l.split('|')[3]), 0);
}

describe('backfill-workflow-v2 (needs the self-hosted server and the rehearsal template)', { skip: !available && `template database "${TEMPLATE}" not reachable` }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'backfill-test-'));
  const snapshot = join(dir, 'before.sha256');
  let first = '';
  let second = '';
  let auditBefore = 0;
  let offerEventsBefore = 0;

  before(() => {
    assert.ok(psql('postgres', `CREATE DATABASE ${SCRATCH} TEMPLATE ${TEMPLATE}`).ok, 'clone the template');
    const load = psql(SCRATCH, '', readFileSync(join(__dirname, 'fixtures', 'legacy-crm.sql'), 'utf8'));
    assert.ok(load.ok, load.out);
    auditBefore = n(`select count(*) from audit_logs`);
    offerEventsBefore = n(`select count(*) from offer_events`);
    const gate = (...args: string[]) =>
      spawnSync(join(REPO, 'infra/scripts/verify-workflow-backfill.sh'), args, {
        env: { ...process.env, SELFHOST_SUPERUSER_URL: SCRATCH_URL, WORKFLOW_BACKFILL_SNAPSHOT: snapshot },
        encoding: 'utf8',
      });
    assert.equal(gate('--before').status, 0);
    first = backfill(join(dir, 'r1.md'));
    (globalThis as { __gate?: unknown }).__gate = gate;
  });

  after(() => {
    psql('postgres', `DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`);
    rmSync(dir, { recursive: true, force: true });
  });

  it('maps every legacy row: no orphans, each with a final archive snapshot', () => {
    for (const [table, src] of [['leads', 3], ['contact_attempts', 4], ['offer_advisor_actions', 1], ['lead_submission_log', 1]] as const) {
      assert.equal(n(`select count(*) from ${table} t where not exists (select 1 from legacy_record_map m where m.source_table='${table}' and m.source_id=t.id)`), 0, `${table} unmapped`);
      assert.equal(n(`select count(*) from ${table} t where not exists (select 1 from legacy_crm_archive a where a.source_table='${table}' and a.source_id=t.id)`), 0, `${table} unarchived`);
      assert.equal(n(`select count(*) from ${table}`), src);
    }
  });

  it('turns every contact attempt into exactly one inquiry', () => {
    assert.equal(n(`select count(*) from legacy_record_map where source_table='contact_attempts' and relation='inquiry'`), 4);
    assert.equal(n(`select count(distinct target_id) from legacy_record_map where source_table='contact_attempts' and relation='inquiry'`), 4);
  });

  it('one person, one purpose -> one customer and one requirement', () => {
    const ld = (id: string, rel: string) =>
      q(`select target_id from legacy_record_map where source_table='leads' and source_id='d0000000-0000-4000-8000-00000000000${id}' and relation='${rel}'`);
    assert.equal(ld('1', 'customer'), ld('2', 'customer'));
    assert.equal(ld('1', 'requirement'), ld('2', 'requirement'));
    assert.notEqual(ld('1', 'customer'), ld('3', 'customer'));
  });

  it('rebuilds advisor history from lead_advisor_reassigned', () => {
    const req = q(`select target_id from legacy_record_map where source_table='leads' and source_id='d0000000-0000-4000-8000-000000000001' and relation='requirement'`);
    const events = q(`select reason||':'||coalesce(from_advisor_id::text,'-')||'>'||coalesce(to_advisor_id::text,'-') from requirement_advisor_events where requirement_id='${req}' order by created_at, id`).split('\n');
    assert.deepEqual(events, [
      'initial_assignment:->a0000000-0000-4000-8000-000000000001',
      'manual_reassignment:a0000000-0000-4000-8000-000000000001>a0000000-0000-4000-8000-000000000002',
    ]);
    assert.equal(q(`select current_advisor_id from property_requirements where id='${req}'`), 'a0000000-0000-4000-8000-000000000002');
  });

  it('wires offers, showings and the agreement; no live requirement lacks an advisor', () => {
    assert.equal(n(`select count(*) from offers where customer_id is null or status_v2 is null`), 0);
    assert.equal(n(`select count(*) from showing_requests where customer_id is null or status_v2 is null`), 0);
    assert.equal(n(`select count(*) from property_requirements where status in ('active','paused') and current_advisor_id is null`), 0);
    assert.equal(n(`select count(*) from offers where lead_id is null and requirement_id is not null`), 1); // the lead-less offer got a requirement
  });

  it('leaves audit_logs and offer_events untouched', () => {
    assert.equal(n(`select count(*) from offer_events`), offerEventsBefore);
    assert.ok(n(`select count(*) from audit_logs`) >= auditBefore);
    assert.equal(n(`select count(*) from audit_logs where action='lead_advisor_reassigned'`), 1);
  });

  it('is idempotent: a second run maps nothing new and changes no row counts', () => {
    const counts = () => q(`select (select count(*) from legacy_record_map)||'/'||(select count(*) from customers)||'/'||(select count(*) from property_requirements)||'/'||(select count(*) from inquiries)||'/'||(select count(*) from requirement_advisor_events)`);
    const before = counts();
    assert.ok(mappedTotal(first) > 0);
    second = backfill(join(dir, 'r2.md'));
    assert.equal(mappedTotal(second), 0, second);
    assert.equal(counts(), before);
  });

  it('passes the Phase 1.8 gate', () => {
    const r = (globalThis as unknown as { __gate: (...a: string[]) => { status: number | null; stdout: string } }).__gate();
    assert.equal(r.status, 0, r.stdout);
  });
});
