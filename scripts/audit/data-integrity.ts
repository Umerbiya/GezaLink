/**
 * Phase 6.3 — data-integrity audit.
 *
 *   DATABASE_URL=postgres://gezalink_app:…@localhost:55433/<db> \
 *     npx tsx --conditions=react-server scripts/audit/data-integrity.ts [--report-out=<file.md>]
 *
 * Optional: STAGE_2_DEPLOY_TS=<iso>  (default: when `20261007120000_workflow_cutover` finished
 * in `_prisma_migrations`, i.e. when the new RPCs went live).
 *
 * Part A — every SQL check from stage-6.md §6.3; each must return 0 rows.
 * Part B — the "prove it" half: the constraints that make some of those checks impossible to
 *          fail actually exist, and the phone-uniqueness one is exercised with a real insert
 *          that is rolled back. The dropped tables are really gone.
 * Part C — report reconciliation: the Stage 3.6 funnel and intake report, called through the
 *          real domain functions as a super_admin, against independent COUNT(*) SQL.
 *
 * Read-only: the only writes are inside a transaction that is always rolled back.
 * Exit status is non-zero if anything fails.
 */

import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Client as PgClient } from 'pg';

// `pg` is a dependency of packages/api, not of the repo root.
const { Client } = createRequire(new URL('../../packages/api/package.json', import.meta.url))('pg') as typeof import('pg');
type Client = PgClient;

type Row = Record<string, unknown>;
type Result = { section: string; name: string; expected: string; actual: string; pass: boolean; detail?: string };
const results: Result[] = [];
const record = (section: string, name: string, expected: string, actual: string, detail?: string) =>
  results.push({ section, name, expected, actual, pass: expected === actual, detail });

// ===========================================================================
// Part A — zero-row checks
// ===========================================================================

type ZeroCheck = { name: string; sql: string };

const zeroChecks = (ts: string): ZeroCheck[] => [
  {
    name: 'one person per phone: no phone shared by two customers',
    sql: `select value, count(distinct customer_id) n from customer_contacts where kind='phone'
          group by value having count(distinct customer_id) > 1`,
  },
  {
    name: 'one person per contact (any kind): no (kind,value) shared by two customers',
    sql: `select kind, value, count(distinct customer_id) n from customer_contacts
          group by kind, value having count(distinct customer_id) > 1`,
  },
  {
    name: 'live requirement without an advisor',
    sql: `select id from property_requirements where status in ('active','paused') and current_advisor_id is null`,
  },
  {
    name: 'current advisor who is not an active advisor',
    sql: `select r.id from property_requirements r join profiles p on p.id = r.current_advisor_id
           where r.status in ('active','paused') and (p.role <> 'advisor' or p.assignment_status = 'revoked')`,
  },
  {
    name: 'offer whose requirement belongs to a different customer',
    sql: `select o.id from offers o join property_requirements r on r.id = o.requirement_id where r.customer_id <> o.customer_id`,
  },
  {
    name: 'showing whose requirement belongs to a different customer',
    sql: `select s.id from showing_requests s join property_requirements r on r.id = s.requirement_id
           where r.customer_id <> s.customer_id`,
  },
  {
    name: 'deal whose offer is not accepted / not on the same listing',
    sql: `select t.id from listing_transactions t join offers o on o.id = t.offer_id
           where o.status <> 'accepted' or o.listing_id <> t.listing_id`,
  },
  {
    name: 'fulfilled requirement without a verified deal',
    sql: `select r.id from property_requirements r left join listing_transactions t on t.id = r.fulfilled_deal_id
           where r.status = 'fulfilled' and (t.id is null or t.verification_status <> 'verified')`,
  },
  {
    name: 'customer deactivated outside an audited workflow',
    sql: `select c.id from customers c where c.status <> 'active'
            and not exists (select 1 from audit_logs a where a.entity_id = c.id
                              and a.action in ('customer_updated','customer_merged'))`,
  },
  {
    name: 'open offer under a terminal requirement',
    sql: `select o.id from offers o join property_requirements r on r.id = o.requirement_id
           where r.status in ('fulfilled','cancelled','expired') and o.status in ('draft','submitted','countered')`,
  },
  {
    name: 'open showing under a terminal requirement',
    sql: `select s.id from showing_requests s join property_requirements r on r.id = s.requirement_id
           where r.status in ('fulfilled','cancelled','expired') and s.status in ('requested','confirmed','in_progress')`,
  },
  {
    name: 'D10: agreement keyed to an offer on a different listing',
    sql: `select a.id from agreements a join offers o on o.id = a.offer_id where o.listing_id <> a.listing_id`,
  },
  {
    name: 'D10: agreement without an offer created after the Stage 2 deploy',
    sql: `select a.id from agreements a where a.offer_id is null and a.created_at >= $1::timestamptz`,
  },
  {
    name: 'D10: bound code whose agreement was not filled by its custodian',
    sql: `select c.id from agreement_codes c join agreements a on a.id = c.agreement_id
           where c.allocated_to_id is distinct from a.filled_by_id`,
  },
  {
    name: 'D10: consumed code whose agreement has no deal',
    sql: `select c.id from agreement_codes c where c.status = 'consumed_on_deal'
            and not exists (select 1 from listing_transactions t join agreements a on a.transaction_id = t.id
                             where a.id = c.agreement_id)`,
  },
  {
    name: 'traceability: archived legacy row without a map entry',
    sql: `select x.source_table, x.source_id from legacy_crm_archive x
           where not exists (select 1 from legacy_record_map m
                              -- '<table>.legacy_columns' snapshots the dropped columns of a row that
                              -- survives; its map entry is keyed by the plain table name.
                              where m.source_table = regexp_replace(x.source_table, '\\.legacy_columns$', '')
                                and m.source_id = x.source_id)`,
  },
  {
    name: 'legacy audit action written after the Stage 2 deploy',
    sql: `select id from audit_logs
           where action::text ~ '^(lead_|contact_attempt_|property_request_|callback_)' and created_at >= $1::timestamptz`,
  },
  {
    name: 'advisor history: latest event does not match the current advisor',
    sql: `select r.id from property_requirements r
            join lateral (select to_advisor_id from requirement_advisor_events e
                           where e.requirement_id = r.id order by created_at desc limit 1) e on true
           where e.to_advisor_id is distinct from r.current_advisor_id`,
  },
];

// ===========================================================================
// Part B — constraints that make checks impossible to fail
// ===========================================================================

/** Does a constraint or unique index of this shape exist? */
async function probes(c: Client) {
  const S = 'B constraints';
  const one = async (sql: string, args: unknown[] = []) => (await c.query(sql, args)).rows[0] as Row;

  // customer_contacts UNIQUE (kind, value)
  const uq = await one(`
    select count(*)::int n from pg_index i
      join pg_class t on t.oid = i.indrelid and t.relname = 'customer_contacts'
      join pg_namespace ns on ns.oid = t.relnamespace and ns.nspname = 'public'
     where i.indisunique and i.indpred is null
       and (select array_agg(a.attname::text order by a.attname::text) from pg_attribute a
             where a.attrelid = t.oid and a.attnum = any(i.indkey)) = array['kind','value']`);
  record(S, 'customer_contacts has a UNIQUE (kind, value) index', '1', String(uq.n));

  // composite FKs (requirement_id, customer_id)
  for (const table of ['offers', 'showing_requests']) {
    const fk = await one(
      `select count(*)::int n from pg_constraint k
         where k.contype = 'f' and k.conrelid = ('public.' || $1)::regclass
           and k.confrelid = 'public.property_requirements'::regclass
           and (select array_agg(a.attname::text order by a.attname::text) from pg_attribute a
                 where a.attrelid = k.conrelid and a.attnum = any(k.conkey)) = array['customer_id','requirement_id']`,
      [table],
    );
    record(S, `${table} has the composite FK (requirement_id, customer_id)`, '1', String(fk.n));
  }

  // NOT NULL tightened by the contract migration
  for (const [table, col] of [
    ['offers', 'customer_id'], ['offers', 'requirement_id'], ['offers', 'status'],
    ['showing_requests', 'customer_id'], ['showing_requests', 'requirement_id'],
    ['agreements', 'offer_id'],
  ]) {
    const nn = await one(
      `select is_nullable from information_schema.columns where table_schema='public' and table_name=$1 and column_name=$2`,
      [table, col],
    );
    record(S, `${table}.${col} is NOT NULL`, 'NO', String(nn?.is_nullable));
  }

  // Check constraints the workflow relies on
  for (const [table, name] of [
    ['property_requirements', 'ck_req_owner_when_live'],
    ['showing_requests', 'ck_showing_scheduled_has_executor'],
    ['showing_requests', 'ck_showing_cancel_reason'],
    ['showing_requests', 'ck_showing_executed_by'],
    ['listing_transactions', 'ck_deal_offer_required'],
  ]) {
    const k = await one(
      `select convalidated v from pg_constraint where conname = $1 and conrelid = ('public.' || $2)::regclass`,
      [name, table],
    );
    record(S, `${table}.${name} exists and is validated`, 'true', String(k?.v ?? 'missing'));
  }

  // Guard triggers present (a status can only move through _transition_*)
  for (const table of ['property_requirements', 'offers', 'showing_requests', 'customers']) {
    const g = await one(
      `select count(*)::int n from pg_trigger t where not t.tgisinternal and t.tgenabled <> 'D'
         and t.tgrelid = ('public.' || $1)::regclass and t.tgname like 'trg\\_%\\_transition\\_guard'`,
      [table],
    );
    record(S, `${table} has an enabled transition-guard trigger`, '1', String(g.n));
  }

  // Dropped tables are really gone; the permanent ones are not.
  for (const t of ['leads', 'contact_attempts', 'property_requests', 'callbacks', 'offer_advisor_actions',
    'lead_submission_log', 'customer_contact_points', 'customer_identities']) {
    const r = await one(`select to_regclass('public.' || $1) is null as gone`, [t]);
    record(S, `dropped table ${t} does not exist`, 'true', String(r.gone));
  }
  for (const t of ['legacy_record_map', 'legacy_crm_archive']) {
    const r = await one(`select to_regclass('public.' || $1) is not null as present`, [t]);
    record(S, `permanent table ${t} exists`, 'true', String(r.present));
  }

  // The unique index, exercised: two customers, one phone. Always rolled back.
  await c.query('begin');
  try {
    await c.query('savepoint p');
    const ids = (await c.query(
      `insert into customers (id, full_name, status) values (gen_random_uuid(), 'audit-a', 'active'),
         (gen_random_uuid(), 'audit-b', 'active') returning id`,
    )).rows.map((r) => r.id as string);
    await c.query(`insert into customer_contacts (customer_id, kind, value) values ($1, 'phone', '+251900000001')`, [ids[0]]);
    let code = 'no error';
    try {
      await c.query(`insert into customer_contacts (customer_id, kind, value) values ($1, 'phone', '+251900000001')`, [ids[1]]);
    } catch (e) {
      code = (e as { code?: string }).code ?? 'error';
    }
    record(S, 'inserting the same phone for a second customer fails (23505)', '23505', code);
  } catch (e) {
    record(S, 'duplicate-phone probe could run', 'ran', `setup failed: ${(e as Error).message}`);
  } finally {
    await c.query('rollback');
  }
}

// ===========================================================================
// Part C — report reconciliation
// ===========================================================================

async function reconcile(c: Client) {
  const S = 'C reports';
  const n = async (sql: string) => Number(((await c.query(sql)).rows[0] as Row).n);

  const { getRequirementsFunnel, getIntakeReport } = await import('../../packages/api/src/domain/requirement-reports');
  const actor = { id: '00000000-0000-0000-0000-000000000000', role: 'super_admin', assignmentStatus: 'active' } as const;

  // ---- funnel ---------------------------------------------------------
  const funnel = await getRequirementsFunnel(actor as never, {});
  const qualified = `qualified_at is not null`;
  const active = `(current_advisor_id is not null or exists (select 1 from requirement_advisor_events e where e.requirement_id = r.id))`;
  const showing = `exists (select 1 from showing_requests s where s.requirement_id = r.id and s.status <> 'cancelled')`;
  const offer = `exists (select 1 from offers o where o.requirement_id = r.id and o.status <> 'draft')`;
  const accepted = `(exists (select 1 from offers o where o.requirement_id = r.id and o.status in ('accepted','fell_through')) or r.status = 'fulfilled')`;
  const fulfilled = `r.status = 'fulfilled'`;
  const steps: [string, string[]][] = [
    ['created', []], ['qualified', [qualified]], ['active', [qualified, active]],
    ['showing', [qualified, active, showing]], ['offer', [qualified, active, showing, offer]],
    ['accepted', [qualified, active, showing, offer, accepted]],
    ['fulfilled', [qualified, active, showing, offer, accepted, fulfilled]],
  ];
  for (const [key, conds] of steps) {
    const expected = await n(`select count(*) n from property_requirements r ${conds.length ? 'where ' + conds.join(' and ') : ''}`);
    const got = funnel.steps.find((s) => s.key === key)?.count;
    record(S, `funnel step "${key}"`, String(expected), String(got));
  }
  const stillOpen = await n(`select count(*) n from property_requirements where status in ('new','qualifying','active','paused')`);
  record(S, 'funnel stillOpen', String(stillOpen), String(funnel.stillOpen));
  const exits = await n(`select count(*) n from property_requirements where status in ('cancelled','expired')`);
  record(S, 'funnel exits (sum)', String(exits), String(funnel.exits.reduce((s, e) => s + e.count, 0)));
  const nonIncreasing = funnel.steps.every((s, i) => i === 0 || s.count <= funnel.steps[i - 1].count);
  record(S, 'funnel is non-increasing step to step', 'true', String(nonIncreasing));

  // ---- intake ---------------------------------------------------------
  const intake = await getIntakeReport(actor as never, {});
  const expectInt: [string, string, number][] = [
    ['intake: inquiries received', `select count(*) n from inquiries`, intake.totals.received],
    ['intake: handled by a person', `select count(*) n from inquiries where handled_by_id is not null`, intake.totals.handled],
    ['intake: closed by the system', `select count(*) n from inquiries where handled_at is not null and handled_by_id is null`, intake.totals.systemClosed],
    ['intake: still open', `select count(*) n from inquiries where handled_at is null`, intake.totals.open],
    ['intake: linked', `select count(*) n from inquiries where handled_by_id is not null and outcome = 'linked'`, intake.totals.linked],
    ['intake: unreachable', `select count(*) n from inquiries where handled_by_id is not null and outcome = 'unreachable'`, intake.totals.unreachable],
    ['intake: spam', `select count(*) n from inquiries where handled_by_id is not null and outcome = 'spam'`, intake.totals.spam],
    ['intake: requirements created', `select count(*) n from property_requirements`, intake.requirements.created],
    ['intake: requirements qualified', `select count(*) n from property_requirements where qualified_at is not null`, intake.requirements.qualified],
    ['intake backlog: open inquiries', `select count(*) n from inquiries where handled_at is null`, intake.backlog?.openInquiries ?? -1],
    ['intake backlog: awaiting qualification', `select count(*) n from property_requirements where status in ('new','qualifying')`, intake.backlog?.awaitingQualification ?? -1],
    ['intake backlog: awaiting advisor', `select count(*) n from property_requirements where status='qualifying' and qualified_at is not null and current_advisor_id is null`, intake.backlog?.awaitingAdvisor ?? -1],
  ];
  for (const [name, sql, got] of expectInt) record(S, name, String(await n(sql)), String(got));
  record(
    S,
    'intake: received = handled + system-closed + open',
    String(intake.totals.received),
    String(intake.totals.handled + intake.totals.systemClosed + intake.totals.open),
  );
}

// ===========================================================================

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const c = new Client({ connectionString: url, options: `-c role=${process.env.DATABASE_SESSION_ROLE ?? 'service_role'}` });
  await c.connect();

  const override = process.env.STAGE_2_DEPLOY_TS;
  const ts = override
    ?? ((await c.query(
      `select finished_at from _prisma_migrations where migration_name = '20261007120000_workflow_cutover'`,
    )).rows[0]?.finished_at as Date | undefined)?.toISOString();
  if (!ts) throw new Error('cannot determine the Stage 2 deploy timestamp; set STAGE_2_DEPLOY_TS');

  const counts: Record<string, number> = {};
  for (const t of ['customers', 'customer_contacts', 'property_requirements', 'offers', 'showing_requests',
    'agreements', 'agreement_codes', 'listing_transactions', 'inquiries', 'legacy_record_map', 'legacy_crm_archive']) {
    counts[t] = Number((await c.query(`select count(*) n from ${t}`)).rows[0].n);
  }

  for (const chk of zeroChecks(ts)) {
    const params = chk.sql.includes('$1') ? [ts] : [];
    const rows = (await c.query(chk.sql, params)).rows;
    record('A zero-row checks', chk.name, '0', String(rows.length), rows.length ? JSON.stringify(rows.slice(0, 5)) : undefined);
  }
  await probes(c);
  await reconcile(c);
  await c.end();

  const failed = results.filter((r) => !r.pass);
  const reportArg = process.argv.find((a) => a.startsWith('--report-out='))?.slice('--report-out='.length);
  const lines: string[] = [
    '# Phase 6.3 — data-integrity audit',
    '',
    `Run against \`${url.replace(/:[^:@/]+@/, ':***@')}\` on ${new Date().toISOString()}.`,
    `Stage 2 deploy timestamp used: \`${ts}\`.`,
    '',
    `Row counts: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}.`,
    '',
    `**${results.length - failed.length}/${results.length} checks pass.**`,
    '',
  ];
  let section = '';
  for (const r of results) {
    if (r.section !== section) {
      section = r.section;
      lines.push('', `## ${section}`, '', '| Check | Expected | Actual | |', '|---|---|---|---|');
    }
    lines.push(`| ${r.name} | ${r.expected} | ${r.actual} | ${r.pass ? 'pass' : '**FAIL**' + (r.detail ? ' ' + r.detail : '')} |`);
  }
  const text = lines.join('\n') + '\n';
  if (reportArg) writeFileSync(reportArg, text);
  console.log(text);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
