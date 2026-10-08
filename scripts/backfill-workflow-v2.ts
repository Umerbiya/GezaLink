/**
 * Phase 1.8 — workflow-v2 backfill (docs/new/implementation_plan/stage-1.md
 * §Phase 1.8; the full old → new map is workflow_diagnosis.md §8).
 *
 * Carries the MEANING of every legacy CRM row into the target model (Customer,
 * PropertyRequirement, RequirementListing, Inquiry, Activity, FollowUp,
 * RequirementAdvisorEvent) and leaves a permanent trail from every old record to
 * its new one(s), via `legacy_record_map` + `legacy_crm_archive`
 * (20261002200000_workflow_legacy_map). No legacy row is dropped; no legacy table
 * is touched beyond read. Runs in Stage 2 (initial) and Stage 5.1 (final delta).
 *
 * ---------------------------------------------------------------------------
 * Idempotent and resumable
 * ---------------------------------------------------------------------------
 * Every write checks `legacy_record_map` first (`uq_legacy_map`, ON CONFLICT DO
 * NOTHING) and every archive write checks `legacy_crm_archive` for an existing
 * snapshot of that source row. Re-running produces zero new rows. Pass
 * `--reset-archive` to force a fresh snapshot (Stage 5.1's "older snapshots kept"
 * re-take) — it never touches `legacy_record_map`.
 *
 * ---------------------------------------------------------------------------
 * Status writes
 * ---------------------------------------------------------------------------
 * Every `property_requirements.status` / `offers.status_v2` / `showing_requests
 * .status_v2` write goes through the Phase 1.7 `_transition_*` functions, inside
 * one transaction with `SET LOCAL gezalink.backfill = 'on'` (Phase 1.6/1.7's
 * contract: skips the terminal cascade and the showing executor-required check,
 * and — Phase 1.8's own guard, 20261002200000 — is what is required to insert a
 * `legacy_event` activity or back-date `created_at` on activities /
 * requirement_advisor_events / inquiries).
 *
 * `property_requirements.status` is guarded by `workflow_transitions` with NO
 * backfill bypass (unlike the two `_v2` twins, which start NULL and accept any
 * first value): a requirement created in `new` must be walked edge-by-edge to its
 * historical target status. `walkRequirementTo()` below does that.
 *
 * ---------------------------------------------------------------------------
 * Restructuring versus stage-1.md's step table (documented, not a deviation in
 * substance — every source row still lands exactly where §8.2/§8.3 say)
 * ---------------------------------------------------------------------------
 * stage-1.md lists "step 1: customers" and "step 2: requirements" and "step 3:
 * advisor history" as separate passes. Three of their sources only exist to feed
 * a write made in a LATER step and never need their own `legacy_record_map` row
 * (confirmed against §8.2, which gives `offers`/`showing_requests` only a
 * `same_row` map entry, and gives `contact_attempts` only an `inquiry` one — never
 * a `customer` entry of their own). So this script folds the "ensure a customer
 * exists" half of step 1 into the step that actually consumes the result:
 *   - Lead-derived customers: their own pass (`migrateLeadCustomers`), because
 *     every Lead DOES get an explicit `customer` map row (§8.2).
 *   - Offer.tenant_id / ShowingRequest.client_id: resolved inline inside steps 8/9.
 *   - ContactAttempt contact/profile: resolved inline inside step 5.
 * Similarly, steps 2 and 3 run together per requirement group (`migrateLeadGroup`):
 * a requirement's final status can only legally be reached once its advisor is
 * assigned (`ck_req_owner_when_live`), so creating the row in step 2 and leaving
 * its status transition for a disconnected later pass would mean re-deriving the
 * same group twice. Step 11's "fulfilled if verified" case is also decided right
 * there, since the legacy `listing_transactions` row it depends on already exists
 * before the backfill runs (it is not created by an earlier step) — step 11 itself
 * is left to do only what step 2 could not: `same_row` bookkeeping for every
 * transaction (verified or not, lead-linked or not) and a safety-net fulfillment
 * for one whose lead never entered a requirement group at all.
 *
 * ---------------------------------------------------------------------------
 * Usage
 * ---------------------------------------------------------------------------
 *   set -a && . apps/portal/.env && set +a        # or source the replica env
 *   pnpm backfill:workflow-v2                      # dry run — rolls back, prints the report
 *   pnpm backfill:workflow-v2 -- --apply            # commits, writes the report file
 *   pnpm backfill:workflow-v2 -- --apply --reset-archive
 *   pnpm backfill:workflow-v2 -- --apply --final   # Stage 5.1: --reset-archive + report-final.md
 *   pnpm backfill:workflow-v2 -- --apply --report-out=/tmp/r.md   # write the report there instead (the test suite)
 *
 * `--final` is the Stage 5.1 delta run. It re-takes the Step 0 snapshot of every legacy
 * row and every to-be-dropped column (earlier snapshots are kept — the archive is
 * append-only), records that snapshot's timestamp in the report as "Step 0 snapshot at",
 * and writes docs/new/implementation_plan/backfill-report-final.md. That timestamp is
 * the `<STEP_0_TS>` the final gate (`verify-workflow-backfill.sh --final`) compares
 * `legacy_crm_archive.archived_at` against, so run it immediately before the 5.3 contract
 * migration.
 *
 * Needs `DIRECT_URL` (preferred) or `DATABASE_URL` pointed at a database that has
 * migration 20261002200000_workflow_legacy_map applied.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { Pool } from 'pg';

import { normalizeEthiopianPhone } from '@Gezalink/core-sdk';

// ===========================================================================
// Connection — direct, service_role. Same posture as migrate-auth-users.ts:
// this is a bulk, one-shot script, not the pooled workspace singleton, and
// gezalink_app is NOINHERIT so a plain connection can read nothing without it.
// ===========================================================================

function connectionString(): string {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('DIRECT_URL (preferred) or DATABASE_URL must be set.');
    process.exit(2);
  }
  return url;
}

const pool = new Pool({ connectionString: connectionString(), max: 4, options: '-c role=service_role' });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

type Tx = Prisma.TransactionClient;

// ===========================================================================
// CLI
// ===========================================================================

type Args = { apply: boolean; resetArchive: boolean; final: boolean; reportOut: string | null };

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const final = argv.includes('--final');
  const reportOut = argv.find((a) => a.startsWith('--report-out='))?.slice('--report-out='.length) || null;
  return { apply: argv.includes('--apply'), resetArchive: final || argv.includes('--reset-archive'), final, reportOut };
}

// A sentinel thrown to roll back a dry run after every write has run (so the SQL
// path is fully exercised) without committing anything.
class DryRunRollback extends Error {
  constructor(public readonly report: Report) {
    super('dry-run-rollback');
  }
}

// ===========================================================================
// Report
// ===========================================================================

type Report = {
  startedAt: string;
  apply: boolean;
  final: boolean;
  /** Postgres transaction timestamp = `archived_at` of every snapshot step 0 wrote. */
  step0At: string | null;
  steps: Record<string, { processed: number; mapped: number; skipped: number; notes: string[] }>;
  warnings: string[];
};

function newReport(apply: boolean, final: boolean): Report {
  return { startedAt: new Date().toISOString(), apply, final, step0At: null, steps: {}, warnings: [] };
}

function stepCounters(report: Report, name: string) {
  report.steps[name] ??= { processed: 0, mapped: 0, skipped: 0, notes: [] };
  return report.steps[name];
}

function renderReport(report: Report): string {
  const lines: string[] = [];
  lines.push(report.final ? `# Workflow v2 backfill report — FINAL (Stage 5.1)` : `# Workflow v2 backfill report`);
  lines.push('');
  lines.push(`- Started: ${report.startedAt}`);
  lines.push(`- Mode: ${report.apply ? 'APPLY (committed)' : 'DRY RUN (rolled back)'}`);
  if (report.step0At) lines.push(`- Step 0 snapshot at: ${report.step0At}`);
  lines.push('');
  lines.push('| Step | Processed | Mapped | Skipped |');
  lines.push('|---|---|---|---|');
  for (const [name, c] of Object.entries(report.steps)) {
    lines.push(`| ${name} | ${c.processed} | ${c.mapped} | ${c.skipped} |`);
  }
  for (const [name, c] of Object.entries(report.steps)) {
    if (c.notes.length) {
      lines.push('');
      lines.push(`### ${name}`);
      for (const n of c.notes) lines.push(`- ${n}`);
    }
  }
  if (report.warnings.length) {
    lines.push('');
    lines.push('## Warnings (human review)');
    for (const w of report.warnings) lines.push(`- ${w}`);
  }
  return lines.join('\n');
}

// ===========================================================================
// legacy_record_map / legacy_crm_archive helpers
// ===========================================================================

type Relation =
  | 'customer'
  | 'requirement'
  | 'inquiry'
  | 'interaction'
  | 'timeline'
  | 'advisor_history'
  | 'same_row'
  | 'follow_up'
  | 'archived_only';

async function mapInsert(
  tx: Tx,
  sourceTable: string,
  sourceId: string,
  targetTable: string,
  targetId: string | null,
  relation: Relation,
  note: string | null = null,
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO legacy_record_map (source_table, source_id, target_table, target_id, relation, note)
    VALUES (${sourceTable}, ${sourceId}::uuid, ${targetTable}, ${targetId}::uuid, ${relation}, ${note})
    ON CONFLICT (source_table, source_id, target_table, relation,
                 coalesce(target_id, '00000000-0000-0000-0000-000000000000'::uuid))
    DO NOTHING
  `;
}

async function mapLookup(
  tx: Tx,
  sourceTable: string,
  sourceId: string,
  relation: Relation,
): Promise<string | null> {
  const rows = await tx.$queryRaw<{ target_id: string | null }[]>`
    SELECT target_id FROM legacy_record_map
     WHERE source_table = ${sourceTable} AND source_id = ${sourceId}::uuid AND relation = ${relation}
     LIMIT 1
  `;
  return rows[0]?.target_id ?? null;
}

async function hasMap(tx: Tx, sourceTable: string, sourceId: string, relation: Relation): Promise<boolean> {
  const rows = await tx.$queryRaw<{ exists: boolean }[]>`
    SELECT EXISTS(
      SELECT 1 FROM legacy_record_map
       WHERE source_table = ${sourceTable} AND source_id = ${sourceId}::uuid AND relation = ${relation}
    ) AS exists
  `;
  return rows[0]?.exists ?? false;
}

/** Returns whether it actually wrote a new snapshot (false = already archived). */
async function archiveRow(
  tx: Tx,
  sourceTable: string,
  sourceId: string,
  data: unknown,
  opts: { force: boolean },
): Promise<boolean> {
  if (!opts.force) {
    const rows = await tx.$queryRaw<{ exists: boolean }[]>`
      SELECT EXISTS(
        SELECT 1 FROM legacy_crm_archive WHERE source_table = ${sourceTable} AND source_id = ${sourceId}::uuid
      ) AS exists
    `;
    if (rows[0]?.exists) return false;
  }
  await tx.$executeRaw`
    INSERT INTO legacy_crm_archive (source_table, source_id, row_data)
    VALUES (${sourceTable}, ${sourceId}::uuid, ${JSON.stringify(data)}::jsonb)
  `;
  return true;
}

// ===========================================================================
// Small helpers
// ===========================================================================

function trimOrNull(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

/** `_normalize_phone` / core-sdk `normalizeEthiopianPhone` parity reference. */
function phoneKey(v: string | null | undefined): string | null {
  if (!v) return null;
  try {
    return normalizeEthiopianPhone(v);
  } catch {
    return null;
  }
}

async function findOrCreateCustomer(
  tx: Tx,
  input: { profileId?: string | null; phone?: string | null; email?: string | null; name?: string | null },
): Promise<string | null> {
  const phone = phoneKey(input.phone);
  const email = trimOrNull(input.email)?.toLowerCase() ?? null;
  if (!input.profileId && !phone && !email) return null;
  // A caller that only knows the profile (an offer's tenant, a showing's client)
  // passes no name, and `_find_or_create_customer` does not copy it from the profile:
  // the customer would be nameless, and a nameless customer cannot have a requirement
  // moved to `active` (`customer_name_required`) — which is exactly where the lead-less
  // offer step (8b) takes it. So fall back to the profile's own name.
  let name = trimOrNull(input.name);
  if (!name && input.profileId) {
    const p = await tx.$queryRaw<{ full_name: string | null }[]>`
      SELECT full_name FROM profiles WHERE id = ${input.profileId}::uuid`;
    name = trimOrNull(p[0]?.full_name);
  }
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT public._find_or_create_customer(
      ${input.profileId ?? null}::uuid, ${phone}, NULL, NULL, ${email}, ${name}, NULL::uuid
    ) AS id
  `;
  const id = rows[0]?.id ?? null;
  // The customer may already exist without a name (created by an earlier call); only
  // ever fill a blank, never overwrite one a person typed.
  if (id && name) {
    await tx.$executeRaw`
      UPDATE customers SET full_name = ${name}
       WHERE id = ${id}::uuid AND nullif(btrim(full_name), '') IS NULL`;
  }
  return id;
}

// Requirement status graph (workflow_transitions, Phase 1.6) — only the edges the
// backfill ever needs to walk from the creation default 'new'.
const REQUIREMENT_PATHS: Record<string, string[]> = {
  new: [],
  qualifying: ['qualifying'],
  active: ['active'],
  cancelled: ['cancelled'],
  fulfilled: ['active', 'fulfilled'],
};

async function walkRequirementTo(
  tx: Tx,
  requirementId: string,
  target: keyof typeof REQUIREMENT_PATHS,
  opts: { reason?: string | null; note?: string | null; deal?: string | null } = {},
): Promise<void> {
  const path = REQUIREMENT_PATHS[target];
  if (!path || path.length === 0) return; // already 'new', nothing to do
  for (let i = 0; i < path.length; i++) {
    const hop = path[i];
    const isLast = i === path.length - 1;
    // $executeRaw, not $queryRaw: the function RETURNS void, which the query
    // engine cannot deserialize as a result column.
    await tx.$executeRaw`
      SELECT public._transition_requirement(
        ${requirementId}::uuid, ${hop}::"RequirementStatus", NULL::uuid,
        ${isLast ? (opts.reason ?? null) : null}::"RequirementCloseReason",
        ${isLast ? (opts.note ?? null) : null},
        ${isLast ? (opts.deal ?? null) : null}::uuid
      )
    `;
  }
}

/** §8.3: LeadClosureReason → RequirementCloseReason, 1:1 except the three folds. */
function mapClosureReason(reason: string | null, note: string | null): { reason: string; note: string | null } {
  switch (reason) {
    case 'found_elsewhere':
    case 'no_longer_looking':
    case 'could_not_contact':
    case 'customer_cancelled':
      return { reason, note };
    case 'budget_too_low':
      return { reason: 'budget_mismatch', note };
    case 'requirements_changed':
      return { reason: 'other', note: note ?? 'legacy: requirements_changed' };
    case 'property_unavailable':
      return { reason: 'other', note: note ?? 'legacy: property_unavailable' };
    case 'not_interested':
      return { reason: 'other', note: note ?? 'legacy: not_interested' };
    default:
      return { reason: 'other', note: note ?? 'legacy: no reason recorded' };
  }
}

// ===========================================================================
// Row shapes (raw SQL — these are the live column names, not Prisma's camelCase)
// ===========================================================================

type LeadRow = {
  id: string;
  listing_id: string;
  prospect_name: string;
  prospect_contact: string;
  prospect_email: string | null;
  message: string;
  authenticated_prospect_id: string | null;
  assigned_subcity_admin_id: string | null;
  owning_advisor_id: string | null;
  status: string;
  unlocked_at: Date | null;
  source: string;
  sla_due_at: Date | null;
  sla_breached: boolean;
  escalated_at: Date | null;
  tc_accepted_at: Date;
  desired_move_in_date: Date | null;
  occupant_count: number | null;
  budget_confirmed: boolean;
  qualification_notes: string | null;
  qualified_at: Date | null;
  qualified_by_id: string | null;
  closure_reason: string | null;
  closure_note: string | null;
  closed_at: Date | null;
  closed_by_id: string | null;
  created_at: Date;
  city_id: string | null;
  sub_city_id: string | null;
};

type ListingBrief = {
  id: string;
  purpose: string | null;
  property_type: string;
  sub_city_id: string;
  city_id: string;
  title: string | null;
  owner_id: string | null;
  local_broker_id: string | null;
  is_single_unit: boolean;
  status: string;
};

async function listingBrief(tx: Tx, listingId: string): Promise<ListingBrief> {
  const rows = await tx.$queryRaw<ListingBrief[]>`
    SELECT l.id, l.purpose::text AS purpose, l.property_type::text AS property_type,
           l.sub_city_id, sc.city_id, l.title, l.owner_id, l.local_broker_id,
           l.is_single_unit, l.status::text AS status
      FROM listings l JOIN sub_cities sc ON sc.id = l.sub_city_id
     WHERE l.id = ${listingId}::uuid
  `;
  const row = rows[0];
  if (!row) throw new Error(`listing ${listingId} not found`);
  return row;
}

// ===========================================================================
// Step 0 — archive every legacy row + the to-be-dropped columns of kept tables
// ===========================================================================

const LEGACY_TABLES = [
  'leads',
  'contact_attempts',
  'property_requests',
  'callbacks',
  'offer_advisor_actions',
  'lead_submission_log',
  'customer_identities',
  'customer_contact_points',
] as const;

async function step0Archive(tx: Tx, report: Report, force: boolean): Promise<void> {
  const c = stepCounters(report, '0. archive');
  // `legacy_crm_archive.archived_at` defaults to now(), which is the transaction's start
  // time — the same value for every snapshot this run writes. Record it as Stage 5.1's
  // <STEP_0_TS> (as an ISO string with microseconds, so a `>=` against it is exact).
  const [{ ts }] = await tx.$queryRaw<{ ts: string }[]>`
    SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ts
  `;
  report.step0At = ts;
  for (const table of LEGACY_TABLES) {
    const rows = await tx.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * FROM ${table}`);
    for (const row of rows) {
      c.processed++;
      if (await archiveRow(tx, table, String(row.id), row, { force })) c.mapped++;
      else c.skipped++;
    }
  }

  // Dropped-columns-only snapshots of kept tables (Phase 1.5's removal list).
  const droppedColumnQueries: Array<{ table: string; sql: string }> = [
    { table: 'offers', sql: `SELECT id, tenant_id, assigned_advisor_id, lead_id, status::text AS status FROM offers` },
    {
      table: 'showing_requests',
      sql: `SELECT id, client_id, lead_id, assigned_subcity_admin_id, assigned_broker_id,
                   owner_confirmed, status::text AS status, outcome::text AS outcome
              FROM showing_requests`,
    },
    { table: 'agreements', sql: `SELECT id, lead_id FROM agreements` },
    { table: 'listing_transactions', sql: `SELECT id, lead_id FROM listing_transactions` },
    { table: 'lister_verification_tasks', sql: `SELECT id, lead_id FROM lister_verification_tasks` },
  ];
  for (const { table, sql } of droppedColumnQueries) {
    const rows = await tx.$queryRawUnsafe<Record<string, unknown>[]>(sql);
    for (const row of rows) {
      c.processed++;
      if (await archiveRow(tx, `${table}.legacy_columns`, String(row.id), row, { force })) c.mapped++;
      else c.skipped++;
    }
  }
}

// ===========================================================================
// Step 1 (Lead half only — see header) — customers from Leads
// ===========================================================================

async function migrateLeadCustomers(tx: Tx, report: Report, leads: LeadRow[]): Promise<Map<string, string>> {
  const c = stepCounters(report, '1. customers (from leads)');
  const leadCustomer = new Map<string, string>();
  for (const lead of leads) {
    c.processed++;
    const existing = await mapLookup(tx, 'leads', lead.id, 'customer');
    if (existing) {
      leadCustomer.set(lead.id, existing);
      c.skipped++;
      continue;
    }
    // A `prospect_contact` that does not normalize is never passed on as a key (it
    // would raise `invalid_phone`), so say so rather than let it vanish — the value
    // itself survives in legacy_crm_archive either way.
    if (lead.prospect_contact?.trim() && !phoneKey(lead.prospect_contact)) {
      report.warnings.push(
        `lead ${lead.id}: prospect_contact "${lead.prospect_contact}" is not a valid Ethiopian number — not used as a contact key (kept in the archive)`,
      );
    }
    const customerId = await findOrCreateCustomer(tx, {
      profileId: lead.authenticated_prospect_id,
      phone: lead.prospect_contact,
      email: lead.prospect_email,
      name: lead.prospect_name,
    });
    if (!customerId) {
      await mapInsert(tx, 'leads', lead.id, 'none', null, 'archived_only', 'lead has no usable contact key');
      report.warnings.push(`lead ${lead.id}: no phone/email/profile key — left unlinked (archived_only)`);
      c.skipped++;
      continue;
    }
    await mapInsert(tx, 'leads', lead.id, 'customers', customerId, 'customer');
    leadCustomer.set(lead.id, customerId);
    c.mapped++;
  }
  return leadCustomer;
}

// ===========================================================================
// Steps 2 + 3 (+ part of 11) — requirement per (customer, listing.purpose) group,
// its advisor history, and its final status transition
// ===========================================================================

type AdvisorEvent = {
  from_advisor_id: string | null;
  to_advisor_id: string | null;
  reason: string;
  note: string | null;
  actor_id: string | null;
  created_at: Date;
};

async function buildAdvisorEvents(tx: Tx, lead: LeadRow): Promise<AdvisorEvent[]> {
  const events: AdvisorEvent[] = [];
  const reassignments = await tx.$queryRaw<
    { old_value: { owning_advisor_id: string | null }; new_value: { owning_advisor_id: string | null }; actor_id: string | null; note: string | null; created_at: Date }[]
  >`
    SELECT old_value, new_value, actor_id, note, created_at
      FROM audit_logs
     WHERE action = 'lead_advisor_reassigned' AND entity_type = 'lead' AND entity_id = ${lead.id}::uuid
     ORDER BY created_at ASC
  `;
  // The initial value is what it was BEFORE the first reassignment, if any — not
  // `lead.owning_advisor_id`, which only ever holds the CURRENT value. Using the
  // current value here would be self-contradictory whenever a reassignment
  // happened: "initially assigned to Y" immediately followed by "reassigned from
  // X to Y", implying X was the owner in between with no record of how it got there.
  const initialTo = reassignments.length > 0 ? (reassignments[0].old_value?.owning_advisor_id ?? null) : lead.owning_advisor_id;
  if (initialTo) {
    events.push({
      from_advisor_id: null,
      to_advisor_id: initialTo,
      reason: 'initial_assignment',
      note: null,
      actor_id: null,
      created_at: lead.created_at,
    });
  }
  for (const r of reassignments) {
    events.push({
      from_advisor_id: r.old_value?.owning_advisor_id ?? null,
      to_advisor_id: r.new_value?.owning_advisor_id ?? null,
      reason: 'manual_reassignment',
      note: r.note ?? 'legacy reassignment (no reason recorded)',
      actor_id: r.actor_id,
      created_at: r.created_at,
    });
  }
  return events;
}

async function isActiveAdvisor(tx: Tx, profileId: string | null): Promise<boolean> {
  if (!profileId) return false;
  const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT public._active_advisor(${profileId}::uuid) AS ok`;
  return rows[0]?.ok ?? false;
}

async function migrateLeadGroups(
  tx: Tx,
  report: Report,
  leads: LeadRow[],
  leadCustomer: Map<string, string>,
): Promise<Map<string, string>> {
  const cReq = stepCounters(report, '2+3. requirements + advisor history');
  const leadRequirement = new Map<string, string>();

  type Group = { customerId: string; purpose: string | null; leads: LeadRow[] };
  const groups = new Map<string, Group>();
  for (const lead of leads) {
    const customerId = leadCustomer.get(lead.id);
    if (!customerId) continue; // already warned in migrateLeadCustomers
    const listing = await listingBrief(tx, lead.listing_id);
    const key = `${customerId}::${listing.purpose ?? 'null'}`;
    const g = groups.get(key) ?? { customerId, purpose: listing.purpose, leads: [] };
    g.leads.push(lead);
    groups.set(key, g);
  }

  for (const group of groups.values()) {
    cReq.processed++;
    group.leads.sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
    const already = await mapLookup(tx, 'leads', group.leads[0].id, 'requirement');
    if (already) {
      for (const lead of group.leads) leadRequirement.set(lead.id, already);
      cReq.skipped++;
      continue;
    }

    const listings = await Promise.all(group.leads.map((l) => listingBrief(tx, l.listing_id)));
    const propertyTypes = [...new Set(listings.map((l) => l.property_type))];
    const cityId = group.leads.find((l) => l.city_id)?.city_id ?? listings[0].city_id;
    const subCityId = group.leads.find((l) => l.sub_city_id)?.sub_city_id ?? listings[0].sub_city_id;
    const moveInDates = group.leads.map((l) => l.desired_move_in_date).filter((d): d is Date => d !== null);
    const moveInFrom = moveInDates.length ? new Date(Math.min(...moveInDates.map((d) => d.getTime()))) : null;
    const qualifiedLeads = group.leads.filter((l) => l.qualified_at !== null);
    const earliestQualified = qualifiedLeads.sort((a, b) => a.qualified_at!.getTime() - b.qualified_at!.getTime())[0];
    const latestQualifiedWithOccupants = [...qualifiedLeads]
      .sort((a, b) => b.qualified_at!.getTime() - a.qualified_at!.getTime())
      .find((l) => l.occupant_count !== null);

    const notesParagraphs = group.leads
      .map((l, i) => {
        const bits: string[] = [];
        if (l.qualification_notes) bits.push(l.qualification_notes);
        bits.push(`budget_confirmed=${l.budget_confirmed ? 'yes' : 'no'}`);
        return bits.length ? `[${listings[i].title ?? 'listing'}] ${bits.join('; ')}` : null;
      })
      .filter((p): p is string => p !== null);

    const requirementRows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO property_requirements
        (customer_id, status, purpose, property_types, city_id, primary_sub_city_id,
         move_in_from, occupant_count, notes, qualified_at, qualified_by_id, created_by_id)
      VALUES
        (${group.customerId}::uuid, 'new', ${group.purpose}::"ListingPurpose",
         ${propertyTypes}::"PropertyType"[], ${cityId}::uuid, ${subCityId}::uuid,
         ${moveInFrom}, ${latestQualifiedWithOccupants?.occupant_count ?? null},
         ${notesParagraphs.length ? notesParagraphs.join('\n\n') : null},
         ${earliestQualified?.qualified_at ?? null}, ${earliestQualified?.qualified_by_id ?? null}, NULL)
      RETURNING id
    `;
    const requirementId = requirementRows[0].id;

    for (const lead of group.leads) {
      await mapInsert(tx, 'leads', lead.id, 'property_requirements', requirementId, 'requirement');
      leadRequirement.set(lead.id, requirementId);
    }
    cReq.mapped++;

    // ---- advisor history (back-dated; requires gezalink.backfill = 'on') ----
    // Every event from every lead in the group is preserved, for a complete trail.
    const allEvents = (await Promise.all(group.leads.map((l) => buildAdvisorEvents(tx, l))))
      .flat()
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());

    for (const ev of allEvents) {
      await tx.$executeRaw`
        INSERT INTO requirement_advisor_events
          (requirement_id, from_advisor_id, to_advisor_id, reason, note, actor_id, created_at)
        VALUES (${requirementId}::uuid, ${ev.from_advisor_id}::uuid, ${ev.to_advisor_id}::uuid,
                ${ev.reason}::"AdvisorChangeReason", ${ev.note}, ${ev.actor_id}::uuid, ${ev.created_at})
      `;
    }

    // But the FINAL advisor is NOT simply "whichever event sorts last": leads in a
    // group are independently created and independently reassigned, so the
    // chronologically last EVENT can be an older lead's untouched
    // `initial_assignment` outliving a genuinely more recent reassignment on a
    // different lead. The group's most-recently-CREATED lead's own current
    // `owning_advisor_id` (already the end state of that lead's own history) is the
    // best available signal of who currently owns the merged case.
    // `group.leads` is sorted ascending by created_at a few lines up.
    // A newer lead with no owner of its own must not hide an older lead's owner (that
    // would hand the requirement to the resolver and log a second "initial" assignment),
    // so take the most recently created lead that HAS one.
    let finalAdvisor = [...group.leads].reverse().find((l) => l.owning_advisor_id)?.owning_advisor_id ?? null;
    if (finalAdvisor && !(await isActiveAdvisor(tx, finalAdvisor))) {
      const resolved = await tx.$queryRaw<{ id: string | null }[]>`
        SELECT public.resolve_requirement_advisor(${requirementId}::uuid) AS id
      `;
      const next = resolved[0]?.id ?? null;
      await tx.$executeRaw`
        INSERT INTO requirement_advisor_events
          (requirement_id, from_advisor_id, to_advisor_id, reason, note, actor_id, created_at)
        VALUES (${requirementId}::uuid, ${finalAdvisor}::uuid, ${next}::uuid,
                'advisor_unavailable'::"AdvisorChangeReason",
                'legacy owning advisor is no longer an active advisor', NULL, now())
      `;
      finalAdvisor = next;
      if (!next) report.warnings.push(`requirement ${requirementId}: no active advisor available at all`);
    } else if (!finalAdvisor) {
      const resolved = await tx.$queryRaw<{ id: string | null }[]>`
        SELECT public.resolve_requirement_advisor(${requirementId}::uuid) AS id
      `;
      finalAdvisor = resolved[0]?.id ?? null;
      if (finalAdvisor) {
        await tx.$executeRaw`
          INSERT INTO requirement_advisor_events
            (requirement_id, from_advisor_id, to_advisor_id, reason, note, actor_id, created_at)
          VALUES (${requirementId}::uuid, NULL, ${finalAdvisor}::uuid, 'initial_assignment'::"AdvisorChangeReason",
                  'no owning advisor on record — assigned by resolver during backfill', NULL, now())
        `;
      } else {
        report.warnings.push(`requirement ${requirementId}: no owning advisor on any source lead, and no active advisor to resolve to`);
      }
    }

    if (finalAdvisor) {
      await tx.$executeRaw`
        UPDATE property_requirements SET current_advisor_id = ${finalAdvisor}::uuid, updated_at = now()
         WHERE id = ${requirementId}::uuid
      `;
    }

    // ---- final status ----
    // The 'converted' + verified-deal -> 'fulfilled' case is deliberately NOT
    // decided here: `_transition_requirement`'s 'fulfilled' precondition checks
    // the DEAL's OFFER's requirement_id whenever the deal has a non-null offer_id
    // (`deal_requirement_mismatch` otherwise) — and that column is only populated
    // by step 8 (migrateOffers), which runs after this function returns. Step 11
    // (migrateListingTransactions) is where every verified deal's fulfillment
    // actually happens, uniformly, once offers are linked. Here we only need the
    // NEGATIVE case, which has no such dependency: a 'converted' lead with no
    // verified deal at all is cancelled immediately.
    const anyConverted = group.leads.some((l) => l.status === 'converted');
    if (anyConverted) {
      const deal = await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM listing_transactions t
         WHERE t.lead_id = ANY(${group.leads.map((l) => l.id)}::uuid[]) AND t.verification_status = 'verified'
         LIMIT 1
      `;
      if (!deal[0]) {
        await walkRequirementTo(tx, requirementId, 'cancelled', {
          reason: 'other',
          note: 'legacy: converted without a verified deal',
        });
      } else if (!finalAdvisor) {
        report.warnings.push(
          `requirement ${requirementId}: has a verified deal but no advisor — cannot reach 'active' en route to 'fulfilled'; left 'new'`,
        );
      }
      // else: left in 'new' on purpose — step 11 fulfills it.
    } else if (group.leads.every((l) => l.status === 'archived')) {
      const latestClosed = [...group.leads].sort(
        (a, b) => (b.closed_at?.getTime() ?? 0) - (a.closed_at?.getTime() ?? 0),
      )[0];
      const mapped = mapClosureReason(latestClosed.closure_reason, latestClosed.closure_note);
      await walkRequirementTo(tx, requirementId, 'cancelled', { reason: mapped.reason, note: mapped.note });
    } else if (group.leads.some((l) => !['new', 'unlocked', 'contacted', 'archived'].includes(l.status))) {
      if (finalAdvisor) {
        await walkRequirementTo(tx, requirementId, 'active');
      } else {
        report.warnings.push(`requirement ${requirementId}: wanted 'active' but has no advisor — left 'new'`);
      }
    }
    // else: new/unlocked/contacted only → stays 'new' (the creation default).
  }

  return leadRequirement;
}

// ===========================================================================
// Step 4 — requirement_listings (the shortlist) per lead
// ===========================================================================

async function migrateRequirementListings(
  tx: Tx,
  report: Report,
  leads: LeadRow[],
  leadRequirement: Map<string, string>,
): Promise<void> {
  const c = stepCounters(report, '4. requirement_listings');
  for (const lead of leads) {
    const requirementId = leadRequirement.get(lead.id);
    if (!requirementId) continue;
    c.processed++;
    if (await hasMap(tx, 'leads', lead.id, 'interaction')) {
      c.skipped++;
      continue;
    }
    const status =
      lead.closure_reason === 'property_unavailable'
        ? 'unavailable'
        : lead.closure_reason === 'not_interested'
          ? 'rejected'
          : lead.source === 'find_me'
            ? 'suggested'
            : 'interested';
    const source = lead.source === 'offer' ? 'offer' : lead.source === 'find_me' ? 'advisor_match' : 'inquiry';
    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO requirement_listings (requirement_id, listing_id, status, source, note)
      VALUES (${requirementId}::uuid, ${lead.listing_id}::uuid, ${status}::"RequirementListingStatus",
              ${source}::"RequirementListingSource", ${lead.closure_note})
      ON CONFLICT (requirement_id, listing_id) DO UPDATE SET updated_at = now()
      RETURNING id
    `;
    await mapInsert(tx, 'leads', lead.id, 'requirement_listings', rows[0].id, 'interaction');
    c.mapped++;
  }
}

// ===========================================================================
// Step 5 — contact_attempts → inquiries (channel contact_property), ALL rows
// ===========================================================================

type ContactAttemptRow = {
  id: string;
  listing_id: string;
  prospect_contact: string | null;
  device_id: string | null;
  authenticated_prospect_id: string | null;
  status: string;
  expires_at: Date;
  converted_lead_id: string | null;
  converted_at: Date | null;
  converted_by_id: string | null;
  created_at: Date;
};

async function migrateContactAttempts(
  tx: Tx,
  report: Report,
  attempts: ContactAttemptRow[],
  leadRequirement: Map<string, string>,
  leadCustomer: Map<string, string>,
): Promise<void> {
  const c = stepCounters(report, '5. contact_attempts -> inquiries');
  for (const a of attempts) {
    c.processed++;
    if (await hasMap(tx, 'contact_attempts', a.id, 'inquiry')) {
      c.skipped++;
      continue;
    }

    let customerId: string | null = null;
    let requirementId: string | null = null;
    let handledAt: Date | null = null;
    let handledById: string | null = null;
    let outcome: string | null = null;
    let outcomeNote: string | null = null;

    if (a.status === 'converted' && a.converted_lead_id) {
      customerId = leadCustomer.get(a.converted_lead_id) ?? null;
      requirementId = leadRequirement.get(a.converted_lead_id) ?? null;
      handledAt = a.converted_at;
      handledById = a.converted_by_id;
      outcome = 'linked';
      // `ck_inquiry_linked`: outcome 'linked' demands a requirement. A converted
      // attempt whose lead could not be given a customer (no usable contact key,
      // step 1) has none, so record the inquiry as still open rather than abort the
      // run on a constraint — the conversion itself stays in the archive.
      if (!requirementId) {
        report.warnings.push(
          `contact_attempt ${a.id}: converted to lead ${a.converted_lead_id}, which has no requirement — inquiry left unhandled (outcome unset)`,
        );
        outcome = null;
        handledAt = null;
        handledById = null;
      }
    } else {
      if (a.prospect_contact?.trim() && !phoneKey(a.prospect_contact)) {
        report.warnings.push(
          `contact_attempt ${a.id}: prospect_contact "${a.prospect_contact}" is not a valid Ethiopian number — no customer resolved, contact_value left null (kept in the archive)`,
        );
      }
      customerId = await findOrCreateCustomer(tx, {
        profileId: a.authenticated_prospect_id,
        phone: a.prospect_contact,
      });
      if (a.status === 'expired' || (a.status === 'pending' && a.expires_at.getTime() < Date.now())) {
        outcome = 'expired';
        handledAt = a.expires_at;
      } else if (a.status === 'unreachable') {
        const row = await tx.$queryRaw<{ note: string | null }[]>`
          SELECT note FROM audit_logs
           WHERE action = 'contact_attempt_marked_unreachable' AND entity_type = 'contact_attempt'
             AND entity_id = ${a.id}::uuid
           ORDER BY created_at DESC LIMIT 1
        `;
        outcome = 'unreachable';
        outcomeNote = row[0]?.note ?? 'legacy: marked unreachable (no note on file)';
        handledAt = new Date();
        handledById = null;
      }
      // status === 'pending' and not yet expired -> outcome stays NULL (still open).
    }

    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO inquiries
        (channel, listing_id, customer_id, requirement_id, profile_id, device_id, contact_value,
         expires_at, handled_at, handled_by_id, outcome, outcome_note, created_at)
      VALUES
        ('contact_property', ${a.listing_id}::uuid, ${customerId}::uuid, ${requirementId}::uuid,
         ${a.authenticated_prospect_id}::uuid, ${a.device_id}, ${phoneKey(a.prospect_contact)},
         ${a.expires_at}, ${handledAt}, ${handledById}::uuid, ${outcome}::"InquiryOutcome", ${outcomeNote},
         ${a.created_at})
      RETURNING id
    `;
    await mapInsert(tx, 'contact_attempts', a.id, 'inquiries', rows[0].id, 'inquiry');
    c.mapped++;
  }
}

// ===========================================================================
// Step 6 — a synthesized originating inquiry for every lead with no converted
// contact attempt pointing at it
// ===========================================================================

async function migrateOriginatingInquiries(
  tx: Tx,
  report: Report,
  leads: LeadRow[],
  attempts: ContactAttemptRow[],
  leadCustomer: Map<string, string>,
  leadRequirement: Map<string, string>,
): Promise<void> {
  const c = stepCounters(report, '6. originating inquiries (leads without a converted attempt)');
  const convertedTargets = new Set(attempts.filter((a) => a.status === 'converted').map((a) => a.converted_lead_id));
  const CHANNEL: Record<string, string> = { contact: 'contact_property', offer: 'send_offer', find_me: 'find_me' };

  for (const lead of leads) {
    if (convertedTargets.has(lead.id)) continue;
    c.processed++;
    if (await hasMap(tx, 'leads', lead.id, 'inquiry')) {
      c.skipped++;
      continue;
    }
    const customerId = leadCustomer.get(lead.id) ?? null;
    const requirementId = leadRequirement.get(lead.id) ?? null;
    // `ck_inquiry_linked` / `ck_inquiry_handled`: outcome 'linked' demands a
    // requirement, and handled_at and outcome are set or unset together. A lead with
    // no requirement (no usable contact key in step 1) gets an unhandled inquiry.
    if (!requirementId) {
      report.warnings.push(
        `lead ${lead.id}: no requirement — its originating inquiry is recorded unhandled (outcome unset)`,
      );
    }
    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO inquiries
        (channel, listing_id, customer_id, requirement_id, profile_id, contact_value, contact_name,
         message, terms_accepted_at, handled_at, outcome, created_at)
      VALUES
        (${CHANNEL[lead.source] ?? 'contact_property'}::"InquiryChannel", ${lead.listing_id}::uuid,
         ${customerId}::uuid, ${requirementId}::uuid, ${lead.authenticated_prospect_id}::uuid,
         ${phoneKey(lead.prospect_contact)}, ${lead.prospect_name}, ${lead.message}, ${lead.tc_accepted_at},
         ${requirementId ? lead.created_at : null}, ${requirementId ? 'linked' : null}::"InquiryOutcome",
         ${lead.created_at})
      RETURNING id
    `;
    await mapInsert(tx, 'leads', lead.id, 'inquiries', rows[0].id, 'inquiry');
    c.mapped++;
  }
}

// ===========================================================================
// Step 7 — lead lifecycle facts with no target column -> legacy_event activities
// ===========================================================================

async function migrateLegacyTimeline(
  tx: Tx,
  report: Report,
  leads: LeadRow[],
  leadCustomer: Map<string, string>,
  leadRequirement: Map<string, string>,
): Promise<void> {
  const c = stepCounters(report, '7. legacy timeline activities');

  // Every emitted activity gets its OWN map row (ck_legacy_map_target_present
  // requires a non-null target_id for anything but relation = 'archived_only',
  // and a lead can emit several of these facts).
  async function emit(lead: LeadRow, body: string, at: Date, actorId: string | null): Promise<void> {
    const customerId = leadCustomer.get(lead.id);
    if (!customerId) return;
    c.processed++;
    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO activities (customer_id, requirement_id, listing_id, type, body, actor_id, created_at)
      VALUES (${customerId}::uuid, ${leadRequirement.get(lead.id) ?? null}::uuid, ${lead.listing_id}::uuid,
              'legacy_event', ${body}, ${actorId}::uuid, ${at})
      RETURNING id
    `;
    await mapInsert(tx, 'leads', lead.id, 'activities', rows[0].id, 'timeline', body);
    c.mapped++;
  }

  for (const lead of leads) {
    if (await hasMap(tx, 'leads', lead.id, 'timeline')) {
      c.skipped += 1;
      continue;
    }
    if (lead.unlocked_at) {
      await emit(lead, 'Legacy pipeline stage: unlocked', lead.unlocked_at, null);
    }
    if (lead.qualified_at) {
      const bits = [`Qualified${lead.qualified_by_id ? ' by staff' : ''}`];
      if (lead.qualification_notes) bits.push(lead.qualification_notes);
      await emit(lead, bits.join(' — '), lead.qualified_at, lead.qualified_by_id);
    }
    if (lead.sla_breached) {
      await emit(lead, 'Legacy pipeline stage: SLA breached', lead.sla_due_at ?? lead.created_at, null);
    }
    if (lead.escalated_at) {
      await emit(lead, 'Legacy pipeline stage: escalated', lead.escalated_at, null);
    }
    if (lead.closed_at) {
      const reasonText = lead.closure_reason ?? 'no reason recorded';
      await emit(
        lead,
        `Closed: ${reasonText}${lead.closure_note ? ` — ${lead.closure_note}` : ''}`,
        lead.closed_at,
        lead.closed_by_id,
      );
    }
    if (lead.assigned_subcity_admin_id) {
      await emit(lead, 'SubCity Admin assigned to this case', lead.created_at, null);
    }
  }
}

// ===========================================================================
// Steps 8-9 — offers / showing_requests: same row, gains customer_id/requirement_id
// ===========================================================================

const OFFER_STATUS_MAP: Record<string, { status_v2: string; closeReasonFromActor?: Record<string, string> }> = {
  awaiting_owner: { status_v2: 'submitted' },
  awaiting_tenant: { status_v2: 'countered' },
  ghost: { status_v2: 'submitted' }, // refined below using last_actor_role
  accepted: { status_v2: 'accepted' },
  declined: { status_v2: 'rejected', closeReasonFromActor: { owner: 'rejected_by_property', tenant: 'rejected_by_customer' } },
  auto_declined: { status_v2: 'rejected' },
  withdrawn: { status_v2: 'withdrawn' },
  expired: { status_v2: 'expired' },
  fell_through: { status_v2: 'fell_through' },
};

/**
 * Guards `fk_offer_requirement` / `fk_showing_requirement` (composite FKs onto
 * `property_requirements(id, customer_id)`). The lead-derived requirement and the
 * offer/showing's own tenant/client-derived customer are usually the same person,
 * but D7 only auto-links a PROFILE to a customer through a VERIFIED contact
 * (`_link_customer_profile`) — an offer whose tenant profile has no verified
 * phone/email gets its OWN new customer (and a `customer_merge_review` audit row
 * `_find_or_create_customer` already wrote), which would violate the composite FK
 * if wired to the lead's requirement anyway.
 */
async function requirementBelongsToCustomer(tx: Tx, requirementId: string, customerId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ customer_id: string }[]>`
    SELECT customer_id FROM property_requirements WHERE id = ${requirementId}::uuid
  `;
  return rows[0]?.customer_id === customerId;
}

async function migrateOffers(tx: Tx, report: Report, leadRequirement: Map<string, string>): Promise<void> {
  const c = stepCounters(report, '8. offers');
  const offers = await tx.$queryRaw<
    { id: string; listing_id: string; tenant_id: string; status: string; last_actor_role: string; ghost_at: Date | null; lead_id: string | null }[]
  >`SELECT id, listing_id, tenant_id, status::text AS status, last_actor_role::text AS last_actor_role, ghost_at, lead_id FROM offers`;

  for (const o of offers) {
    c.processed++;
    if (await hasMap(tx, 'offers', o.id, 'same_row')) {
      c.skipped++;
      continue;
    }
    const customerId = await findOrCreateCustomer(tx, { profileId: o.tenant_id });
    let requirementId = o.lead_id ? (leadRequirement.get(o.lead_id) ?? null) : null;
    if (requirementId && customerId && !(await requirementBelongsToCustomer(tx, requirementId, customerId))) {
      report.warnings.push(
        `offer ${o.id}: tenant resolved to a different customer than its lead's requirement (unverified tenant contact?) — leaving requirement_id unset`,
      );
      requirementId = null;
    }

    let statusV2 = OFFER_STATUS_MAP[o.status]?.status_v2 ?? 'submitted';
    let closeReason: string | null = null;
    if (o.status === 'ghost') statusV2 = o.last_actor_role === 'tenant' ? 'submitted' : 'countered';
    if (o.status === 'declined') {
      closeReason = o.last_actor_role === 'owner' ? 'rejected_by_property' : 'rejected_by_customer';
    } else if (o.status === 'auto_declined') {
      closeReason = 'competing_offer_won';
    } else if (o.status === 'withdrawn') {
      closeReason = 'customer_withdrew';
    } else if (o.status === 'expired') {
      closeReason = o.ghost_at ? 'ghost_exit' : 'ttl_elapsed';
    }

    // customer_id / requirement_id are unguarded columns: a plain UPDATE.
    await tx.$executeRaw`
      UPDATE offers SET customer_id = ${customerId}::uuid, requirement_id = ${requirementId}::uuid
       WHERE id = ${o.id}::uuid
    `;
    // status_v2 is guarded by fn_guard_status_transition (Phase 1.6): only the
    // sanctioned _transition_offer may set it, even for the NULL -> first-value
    // case (the guard still requires gezalink.transition = 'offer').
    await tx.$executeRaw`
      SELECT public._transition_offer(
        ${o.id}::uuid, ${statusV2}::"OfferStatusV2", NULL::uuid, ${closeReason}::"OfferCloseReason"
      )
    `;
    // requirement_listings upsert (source='offer').
    if (requirementId) {
      await tx.$executeRaw`
        INSERT INTO requirement_listings (requirement_id, listing_id, status, source)
        VALUES (${requirementId}::uuid, ${o.listing_id}::uuid, 'interested', 'offer')
        ON CONFLICT (requirement_id, listing_id) DO NOTHING
      `;
    }
    await mapInsert(tx, 'offers', o.id, 'offers', o.id, 'same_row');
    c.mapped++;
  }
}

// ---------------------------------------------------------------------------
// Step 8b — offers with no lead_id get a requirement of their own (Stage 5.1, Option A)
// ---------------------------------------------------------------------------
//
// Step 8 can only wire an offer to a requirement through its lead. An offer made
// without one (a direct offer, or seed data) would keep `requirement_id` NULL, and
// Stage 5.3's `ALTER COLUMN requirement_id SET NOT NULL` would then fail. So, for
// every offer that has a customer but no requirement, derive one from what the offer
// itself carries: the customer, and the listing's purpose/type/location. Offers of one
// customer for the same purpose share a requirement ("one demand, many properties").
//
// Status: any open (submitted/countered) or accepted offer in the group makes the
// requirement `active` — it needs an advisor to get there, resolved exactly as for
// lead groups. A group of only closed offers is `cancelled` ("legacy: …") so the
// expiry clock does not resurrect it. A fulfilled deal is never inferred here: a
// deal's requirement is only linked through a lead (step 11).
//
// Idempotent without a prior-run marker: it selects offers whose `requirement_id` is
// still NULL, so it also repairs rows an earlier run of step 8 left unlinked. Each
// created requirement is mapped (`offers` -> `property_requirements`, relation
// `requirement`) and noted as derived from a lead-less offer.

async function migrateLeadlessOffers(tx: Tx, report: Report): Promise<void> {
  const c = stepCounters(report, '8b. lead-less offers -> requirements');
  const offers = await tx.$queryRaw<
    { id: string; listing_id: string; customer_id: string; status_v2: string; created_at: Date }[]
  >`
    SELECT id, listing_id, customer_id, status_v2::text AS status_v2, created_at
      FROM offers
     WHERE requirement_id IS NULL AND customer_id IS NOT NULL
     ORDER BY created_at ASC
  `;

  type Item = (typeof offers)[number] & { listing: ListingBrief };
  const groups = new Map<string, Item[]>();
  for (const o of offers) {
    c.processed++;
    const listing = await listingBrief(tx, o.listing_id);
    const key = `${o.customer_id}::${listing.purpose ?? 'null'}`;
    groups.set(key, [...(groups.get(key) ?? []), { ...o, listing }]);
  }

  for (const items of groups.values()) {
    const { customer_id: customerId, listing: first } = items[0];
    const open = items.some((o) => ['submitted', 'countered', 'accepted'].includes(o.status_v2));

    const requirementRows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO property_requirements
        (customer_id, status, purpose, property_types, city_id, primary_sub_city_id, notes, created_by_id, created_at)
      VALUES
        (${customerId}::uuid, 'new', ${first.purpose}::"ListingPurpose",
         ${[...new Set(items.map((o) => o.listing.property_type))]}::"PropertyType"[],
         ${first.city_id}::uuid, ${first.sub_city_id}::uuid,
         ${'Derived from an offer with no lead (Stage 5.1 backfill): ' + items.map((o) => o.listing.title ?? 'listing').join('; ')},
         NULL, ${items[0].created_at})
      RETURNING id
    `;
    const requirementId = requirementRows[0].id;

    for (const o of items) {
      await tx.$executeRaw`UPDATE offers SET requirement_id = ${requirementId}::uuid WHERE id = ${o.id}::uuid`;
      await tx.$executeRaw`
        INSERT INTO requirement_listings (requirement_id, listing_id, status, source)
        VALUES (${requirementId}::uuid, ${o.listing_id}::uuid, 'interested', 'offer')
        ON CONFLICT (requirement_id, listing_id) DO NOTHING
      `;
      await mapInsert(
        tx, 'offers', o.id, 'property_requirements', requirementId, 'requirement',
        'requirement derived from an offer with no lead_id (Stage 5.1)',
      );
      c.mapped++;
    }

    const resolved = await tx.$queryRaw<{ id: string | null }[]>`
      SELECT public.resolve_requirement_advisor(${requirementId}::uuid) AS id
    `;
    const advisor = resolved[0]?.id ?? null;
    if (advisor) {
      await tx.$executeRaw`
        INSERT INTO requirement_advisor_events
          (requirement_id, from_advisor_id, to_advisor_id, reason, note, actor_id, created_at)
        VALUES (${requirementId}::uuid, NULL, ${advisor}::uuid, 'initial_assignment'::"AdvisorChangeReason",
                'no lead on record — assigned by resolver during backfill', NULL, now())
      `;
      await tx.$executeRaw`
        UPDATE property_requirements SET current_advisor_id = ${advisor}::uuid, updated_at = now()
         WHERE id = ${requirementId}::uuid
      `;
    }

    if (open) {
      if (advisor) await walkRequirementTo(tx, requirementId, 'active');
      else report.warnings.push(`requirement ${requirementId}: derived from lead-less offers but no active advisor — left 'new'`);
    } else {
      await walkRequirementTo(tx, requirementId, 'cancelled', {
        reason: 'other',
        note: 'legacy: only closed offers, no lead',
      });
    }
  }
}

async function migrateShowings(tx: Tx, report: Report, leadRequirement: Map<string, string>): Promise<void> {
  const c = stepCounters(report, '9. showing_requests');
  const showings = await tx.$queryRaw<
    {
      id: string;
      listing_id: string;
      client_id: string;
      status: string;
      outcome: string | null;
      assigned_rep_id: string | null;
      started_at: Date | null;
      lead_id: string | null;
    }[]
  >`SELECT id, listing_id, client_id, status::text AS status, outcome::text AS outcome,
           assigned_rep_id, started_at, lead_id
      FROM showing_requests`;

  for (const s of showings) {
    c.processed++;
    if (await hasMap(tx, 'showing_requests', s.id, 'same_row')) {
      c.skipped++;
      continue;
    }
    const customerId = await findOrCreateCustomer(tx, { profileId: s.client_id });
    let requirementId = s.lead_id ? (leadRequirement.get(s.lead_id) ?? null) : null;
    if (requirementId && customerId && !(await requirementBelongsToCustomer(tx, requirementId, customerId))) {
      report.warnings.push(
        `showing ${s.id}: client resolved to a different customer than its lead's requirement (unverified client contact?) — leaving requirement_id unset`,
      );
      requirementId = null;
    }

    let statusV2: string;
    let outcomeV2: string | null = null;
    let cancelReason: string | null = null;
    if (['dispatched', 'scheduled', 'confirmed'].includes(s.status)) statusV2 = 'confirmed';
    else if (s.status === 'in_progress') statusV2 = 'in_progress';
    else if (s.status === 'completed') {
      if (s.outcome === 'tenant_did_not_attend') statusV2 = 'no_show';
      else {
        statusV2 = 'completed';
        if (s.outcome === 'interested' || s.outcome === 'not_interested' || s.outcome === 'needs_follow_up') {
          outcomeV2 = s.outcome;
        }
      }
    } else if (s.status === 'cancelled') {
      statusV2 = 'cancelled';
      cancelReason = s.outcome === 'owner_cancelled' ? 'owner_cancelled' : 'customer_cancelled';
    } else if (s.status === 'bypassed') {
      statusV2 = 'cancelled';
      cancelReason = 'bypassed';
    } else {
      statusV2 = 'requested';
    }

    const executedById = s.started_at && s.assigned_rep_id ? s.assigned_rep_id : null;

    // customer_id / requirement_id / outcome_v2 are unguarded; executed_by_id is
    // guarded by trg_showing_executor_rules but that trigger's own backfill
    // exemption (rule d, Phase 1.6) allows setting it here, to the executor, with
    // gezalink.backfill = 'on'.
    await tx.$executeRaw`
      UPDATE showing_requests
         SET customer_id = ${customerId}::uuid, requirement_id = ${requirementId}::uuid,
             outcome_v2 = ${outcomeV2}::"ShowingOutcomeV2", executed_by_id = ${executedById}::uuid
       WHERE id = ${s.id}::uuid
    `;
    // status_v2 is guarded by fn_guard_status_transition: only _transition_showing
    // may set it, same NULL -> first-value requirement as offers above. It also
    // re-stamps executed_by_id on a transition INTO 'in_progress' — harmless here,
    // since it coalesces with what the UPDATE above already set.
    await tx.$executeRaw`
      SELECT public._transition_showing(
        ${s.id}::uuid, ${statusV2}::"ShowingStatusV2", NULL::uuid, ${cancelReason}::"ShowingCancelReason"
      )
    `;
    if (requirementId) {
      await tx.$executeRaw`
        INSERT INTO requirement_listings (requirement_id, listing_id, status, source)
        VALUES (${requirementId}::uuid, ${s.listing_id}::uuid, 'interested', 'showing')
        ON CONFLICT (requirement_id, listing_id) DO NOTHING
      `;
    }
    await mapInsert(tx, 'showing_requests', s.id, 'showing_requests', s.id, 'same_row');
    c.mapped++;
  }
}

// ===========================================================================
// Step 10 — agreements: same row, lead_id -> offer_id (exact match only)
// ===========================================================================

async function migrateAgreements(tx: Tx, report: Report): Promise<void> {
  const c = stepCounters(report, '10. agreements');
  const agreements = await tx.$queryRaw<{ id: string; listing_id: string; lead_id: string | null }[]>`
    SELECT id, listing_id, lead_id FROM agreements
  `;
  for (const a of agreements) {
    c.processed++;
    if (await hasMap(tx, 'agreements', a.id, 'same_row')) {
      c.skipped++;
      continue;
    }
    if (!a.lead_id) {
      report.warnings.push(`agreement ${a.id}: no lead_id — leaving offer_id unset for manual review`);
      await mapInsert(tx, 'agreements', a.id, 'agreements', a.id, 'same_row', 'no lead_id to resolve an offer from');
      c.skipped++;
      continue;
    }
    const requirementId = await mapLookup(tx, 'leads', a.lead_id, 'requirement');
    const candidates = requirementId
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM offers
           WHERE listing_id = ${a.listing_id}::uuid AND requirement_id = ${requirementId}::uuid AND status_v2 = 'accepted'
        `
      : [];
    if (candidates.length === 1) {
      await tx.$executeRaw`UPDATE agreements SET offer_id = ${candidates[0].id}::uuid WHERE id = ${a.id}::uuid`;
      await mapInsert(tx, 'agreements', a.id, 'agreements', a.id, 'same_row');
    } else {
      report.warnings.push(
        `agreement ${a.id}: ${candidates.length} accepted-offer candidates on listing ${a.listing_id} — needs manual review`,
      );
      await mapInsert(tx, 'agreements', a.id, 'agreements', a.id, 'same_row', 'ambiguous offer match — stopped for review');
    }
    c.mapped++;
  }
}

// ===========================================================================
// Step 11 — listing_transactions: same row + requirement.fulfilled_deal_id
// (safety net: the common case is already handled inline in migrateLeadGroups)
// ===========================================================================

async function migrateListingTransactions(tx: Tx, report: Report): Promise<void> {
  const c = stepCounters(report, '11. listing_transactions');
  const deals = await tx.$queryRaw<{ id: string; lead_id: string | null; verification_status: string }[]>`
    SELECT id, lead_id, verification_status::text AS verification_status FROM listing_transactions
  `;
  for (const d of deals) {
    c.processed++;
    if (await hasMap(tx, 'listing_transactions', d.id, 'same_row')) {
      c.skipped++;
      continue;
    }
    if (d.lead_id && d.verification_status === 'verified') {
      const requirementId = await mapLookup(tx, 'leads', d.lead_id, 'requirement');
      if (requirementId) {
        const already = await tx.$queryRaw<{ status: string; fulfilled_deal_id: string | null }[]>`
          SELECT status::text AS status, fulfilled_deal_id FROM property_requirements WHERE id = ${requirementId}::uuid
        `;
        if (already[0] && already[0].status !== 'fulfilled') {
          await walkRequirementTo(tx, requirementId, 'fulfilled', { deal: d.id });
        }
      }
    }
    await mapInsert(tx, 'listing_transactions', d.id, 'listing_transactions', d.id, 'same_row');
    c.mapped++;
  }
}

// ===========================================================================
// Step 12 — lister_verification_tasks: same row, lead_id -> requirement_id
// ===========================================================================

async function migrateListerVerificationTasks(tx: Tx, report: Report): Promise<void> {
  const c = stepCounters(report, '12. lister_verification_tasks');
  const tasks = await tx.$queryRaw<{ id: string; lead_id: string | null }[]>`
    SELECT id, lead_id FROM lister_verification_tasks
  `;
  for (const t of tasks) {
    c.processed++;
    if (await hasMap(tx, 'lister_verification_tasks', t.id, 'same_row')) {
      c.skipped++;
      continue;
    }
    const requirementId = t.lead_id ? await mapLookup(tx, 'leads', t.lead_id, 'requirement') : null;
    await tx.$executeRaw`
      UPDATE lister_verification_tasks SET requirement_id = ${requirementId}::uuid WHERE id = ${t.id}::uuid
    `;
    await mapInsert(tx, 'lister_verification_tasks', t.id, 'lister_verification_tasks', t.id, 'same_row');
    c.mapped++;
  }
}

// ===========================================================================
// Step 13 — callbacks -> follow_ups; offer_advisor_actions -> activities;
// lead_submission_log -> linked inquiry or archived_only
// ===========================================================================

async function migrateCallbacks(tx: Tx, report: Report, leadRequirement: Map<string, string>, leadCustomer: Map<string, string>): Promise<void> {
  const c = stepCounters(report, '13a. callbacks -> follow_ups');
  const callbacks = await tx.$queryRaw<
    { id: string; customer_identity_id: string; lead_id: string | null; reason: string; due_at: Date; notes: string | null; status: string; completed_at: Date | null; assigned_to_id: string | null; created_by_id: string | null; created_at: Date }[]
  >`SELECT id, customer_identity_id, lead_id, reason::text AS reason, due_at, notes,
           status::text AS status, completed_at, assigned_to_id, created_by_id, created_at
      FROM callbacks`;

  for (const cb of callbacks) {
    c.processed++;
    if (await hasMap(tx, 'callbacks', cb.id, 'follow_up')) {
      c.skipped++;
      continue;
    }
    const requirementId = cb.lead_id ? await mapLookup(tx, 'leads', cb.lead_id, 'requirement') : null;
    const customerId = cb.lead_id ? await mapLookup(tx, 'leads', cb.lead_id, 'customer') : null;
    if (!requirementId || !customerId) {
      await mapInsert(tx, 'callbacks', cb.id, 'none', null, 'archived_only', 'no resolvable requirement/customer');
      c.skipped++;
      continue;
    }
    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO follow_ups
        (customer_id, requirement_id, reason, due_at, notes, status, completed_at, assigned_to_id, created_by_id, created_at)
      VALUES (${customerId}::uuid, ${requirementId}::uuid, ${cb.reason}::"FollowUpReason", ${cb.due_at}, ${cb.notes},
              ${cb.status}::"FollowUpStatus", ${cb.completed_at}, ${cb.assigned_to_id}::uuid, ${cb.created_by_id}::uuid,
              ${cb.created_at})
      RETURNING id
    `;
    await mapInsert(tx, 'callbacks', cb.id, 'follow_ups', rows[0].id, 'follow_up');
    c.mapped++;
  }
}

async function migrateOfferAdvisorActions(tx: Tx, report: Report): Promise<void> {
  const c = stepCounters(report, '13b. offer_advisor_actions -> activities');
  const actions = await tx.$queryRaw<{ id: string; offer_id: string; advisor_id: string | null; type: string; note: string | null; created_at: Date }[]>`
    SELECT id, offer_id, advisor_id, type::text AS type, note, created_at FROM offer_advisor_actions
  `;
  for (const a of actions) {
    c.processed++;
    if (await hasMap(tx, 'offer_advisor_actions', a.id, 'timeline')) {
      c.skipped++;
      continue;
    }
    const offer = await tx.$queryRaw<{ customer_id: string | null; requirement_id: string | null; listing_id: string }[]>`
      SELECT customer_id, requirement_id, listing_id FROM offers WHERE id = ${a.offer_id}::uuid
    `;
    if (!offer[0]?.customer_id) {
      await mapInsert(tx, 'offer_advisor_actions', a.id, 'none', null, 'archived_only', 'offer has no customer');
      c.skipped++;
      continue;
    }
    const activityType = a.type === 'note' ? 'note' : 'owner_outreach';
    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO activities (customer_id, requirement_id, offer_id, type, body, actor_id, created_at)
      VALUES (${offer[0].customer_id}::uuid, ${offer[0].requirement_id}::uuid, ${a.offer_id}::uuid,
              ${activityType}::"ActivityType", ${a.note ?? a.type}, ${a.advisor_id}::uuid, ${a.created_at})
      RETURNING id
    `;
    await mapInsert(tx, 'offer_advisor_actions', a.id, 'activities', rows[0].id, 'timeline');
    c.mapped++;
  }
}

async function migrateLeadSubmissionLog(tx: Tx, report: Report, leads: LeadRow[]): Promise<void> {
  const c = stepCounters(report, '13c. lead_submission_log');
  const rows = await tx.$queryRaw<{ id: string; phone: string; listing_id: string | null; created_at: Date }[]>`
    SELECT id, phone, listing_id, created_at FROM lead_submission_log
  `;
  for (const r of rows) {
    c.processed++;
    if (await hasMap(tx, 'lead_submission_log', r.id, 'inquiry') || (await hasMap(tx, 'lead_submission_log', r.id, 'archived_only'))) {
      c.skipped++;
      continue;
    }
    const phone = phoneKey(r.phone);
    const match = leads.find(
      (l) => l.listing_id === r.listing_id && phoneKey(l.prospect_contact) === phone && phone !== null,
    );
    if (match) {
      const inquiryId = await mapLookup(tx, 'leads', match.id, 'inquiry');
      if (inquiryId) {
        await mapInsert(tx, 'lead_submission_log', r.id, 'inquiries', inquiryId, 'inquiry', 'matched by phone + listing');
        c.mapped++;
        continue;
      }
    }
    await mapInsert(tx, 'lead_submission_log', r.id, 'none', null, 'archived_only', 'no matching lead by phone + listing');
    c.skipped++;
  }
}

// ===========================================================================
// Step 14 — expiry clock reset for every requirement left live, with a note
// ===========================================================================

async function resetExpiryClocks(tx: Tx, report: Report): Promise<void> {
  const c = stepCounters(report, '14. expiry clock reset');
  const live = await tx.$queryRaw<{ id: string; customer_id: string }[]>`
    SELECT id, customer_id FROM property_requirements WHERE status IN ('new', 'qualifying', 'active', 'paused')
  `;
  for (const r of live) {
    c.processed++;
    if (await hasMap(tx, 'property_requirements', r.id, 'timeline')) {
      c.skipped++;
      continue;
    }
    await tx.$executeRaw`
      UPDATE property_requirements SET last_activity_at = greatest(last_activity_at, now()) WHERE id = ${r.id}::uuid
    `;
    await tx.$executeRaw`
      INSERT INTO activities (customer_id, requirement_id, type, body, created_at)
      VALUES (${r.customer_id}::uuid, ${r.id}::uuid, 'legacy_event', 'Migrated — expiry clock restarted', now())
    `;
    await mapInsert(tx, 'property_requirements', r.id, 'activities', r.id, 'timeline', 'expiry clock reset on migration');
    c.mapped++;
  }
}

// ===========================================================================
// Main
// ===========================================================================

async function run(args: Args): Promise<Report> {
  const report = newReport(args.apply, args.final);

  await prisma.$transaction(
    async (tx: Tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL gezalink.backfill = 'on'`);

      await step0Archive(tx, report, args.resetArchive);

      // property_requests / customer_identities / customer_contact_points were 0
      // rows in every extraction this plan was built against (workflow_diagnosis.md
      // §1.2, §8.2: "Rule defined; count asserted"). This script asserts that and
      // refuses to silently drop real rows rather than mapping a path that was
      // never implemented against actual data — implement a real migration for
      // whichever of these goes non-zero before the Stage 5.1 final-delta run.
      for (const table of ['property_requests', 'customer_identities', 'customer_contact_points'] as const) {
        const [{ n }] = await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint AS n FROM ${table}`);
        if (Number(n) > 0) {
          throw new Error(
            `${table} has ${n} row(s) — this script's migration for it was written against 0 rows and ` +
              'is not implemented. Implement and test it before running the backfill against this data.',
          );
        }
      }

      const leads = await tx.$queryRaw<LeadRow[]>`
        SELECT id, listing_id, prospect_name, prospect_contact, prospect_email, message,
               authenticated_prospect_id, assigned_subcity_admin_id, owning_advisor_id,
               status::text AS status, unlocked_at, source::text AS source, sla_due_at, sla_breached,
               escalated_at, tc_accepted_at, desired_move_in_date, occupant_count, budget_confirmed,
               qualification_notes, qualified_at, qualified_by_id, closure_reason::text AS closure_reason,
               closure_note, closed_at, closed_by_id, created_at, city_id, sub_city_id
          FROM leads ORDER BY created_at ASC
      `;
      const attempts = await tx.$queryRaw<ContactAttemptRow[]>`
        SELECT id, listing_id, prospect_contact, device_id, authenticated_prospect_id,
               status::text AS status, expires_at, converted_lead_id, converted_at, converted_by_id, created_at
          FROM contact_attempts ORDER BY created_at ASC
      `;

      const leadCustomer = await migrateLeadCustomers(tx, report, leads);
      const leadRequirement = await migrateLeadGroups(tx, report, leads, leadCustomer);
      await migrateRequirementListings(tx, report, leads, leadRequirement);
      await migrateContactAttempts(tx, report, attempts, leadRequirement, leadCustomer);
      await migrateOriginatingInquiries(tx, report, leads, attempts, leadCustomer, leadRequirement);
      await migrateLegacyTimeline(tx, report, leads, leadCustomer, leadRequirement);
      await migrateOffers(tx, report, leadRequirement);
      await migrateLeadlessOffers(tx, report);
      await migrateShowings(tx, report, leadRequirement);
      await migrateAgreements(tx, report);
      await migrateListingTransactions(tx, report);
      await migrateListerVerificationTasks(tx, report);
      await migrateCallbacks(tx, report, leadRequirement, leadCustomer);
      await migrateOfferAdvisorActions(tx, report);
      await migrateLeadSubmissionLog(tx, report, leads);
      await resetExpiryClocks(tx, report);

      if (!args.apply) throw new DryRunRollback(report);
    },
    { timeout: 300_000, maxWait: 30_000 },
  );

  return report;
}

async function main(): Promise<void> {
  const args = parseArgs();
  console.log(`→ ${args.apply ? 'APPLY' : 'DRY RUN'} against ${connectionString().replace(/:[^:@]*@/, ':***@')}`);

  let report: Report;
  try {
    report = await run(args);
  } catch (e) {
    // prisma.$transaction's callback form re-throws whatever the callback threw,
    // after rolling back — so a dry run's sentinel arrives here unwrapped.
    if (e instanceof DryRunRollback) {
      report = e.report;
    } else {
      throw e;
    }
  }

  const rendered = renderReport(report);
  console.log('\n' + rendered + '\n');

  if (args.apply) {
    const path =
      args.reportOut ??
      join(
        __dirname,
        '..',
        'docs/new/implementation_plan',
        args.final ? 'backfill-report-final.md' : `backfill-report-${new Date().toISOString().slice(0, 10)}.md`,
      );
    writeFileSync(path, rendered + '\n');
    console.log(`→ report written to ${path}`);
  } else {
    console.log('→ dry run: transaction rolled back, nothing was written. Pass --apply to commit.');
  }

  if (report.warnings.length > 0) {
    console.log(`\n→ ${report.warnings.length} row(s) need human review (see "Warnings" above).`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
    await pool.end().catch(() => undefined);
  });
