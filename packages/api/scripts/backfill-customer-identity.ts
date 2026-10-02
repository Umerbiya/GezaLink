/**
 * Opt-in, reviewed backfill of CustomerIdentity links (Phase 2).
 *
 *   npx tsx packages/api/scripts/backfill-customer-identity.ts            # dry run
 *   npx tsx packages/api/scripts/backfill-customer-identity.ts --apply    # write
 *
 * Reads DATABASE_URL (or DIRECT_URL) from the environment; source the repo-root
 * .env first — it is NOT exported into an interactive shell:
 *   set -a && . ./.env && set +a
 *
 * WHY THIS IS A SCRIPT AND NOT PART OF THE MIGRATION. Both the second- and
 * third-order audits are explicit that historical rows must NOT be auto-linked by
 * phone:
 *
 *   "A batch job that groups existing Lead/ContactAttempt rows into
 *    CustomerIdentity buckets purely by exact phone-string equality would silently
 *    merge a family's shared landline into one 'customer', corrupting history."
 *
 * So the migration links nothing, every historical row stays NULL, and this exists
 * to be run deliberately, reviewed first, by a human.
 *
 * WHY RAW SQL AND NOT PRISMA. `@Gezalink/database`'s singleton is a pgBouncer-pooled,
 * long-lived client meant for a running server, not a one-shot CLI — this script
 * wants its own direct connection instead (same reasoning as
 * `scripts/migrate-auth-users.ts`). `pg` is already a dependency of
 * `@Gezalink/database` and is what the Prisma adapter itself drives, so this talks
 * to the same database the same way, one layer lower.
 *
 * THE GUARDS, each closing a specific way a phone-keyed merge goes wrong:
 *   1. Unparseable phones are skipped, never stored raw — a raw key forks one
 *      customer into several identities.
 *   2. A phone seen against MORE THAN ONE distinct authenticated profile is
 *      skipped. That is the shared-handset / household-line case the audits name:
 *      those rows are different people.
 *   3. Rows that already have a customer_identity_id are never touched.
 *   4. Two EXISTING identities are never merged. Unlinked rows attach to an
 *      existing identity; nothing is ever re-parented, and a phone already claimed
 *      by two identities is left for a human.
 *   5. Dry run is the default. `--apply` is the only way to write.
 */
import { Pool } from 'pg';
import { writeFileSync } from 'node:fs';
import { normalizePhone } from '../src/public/auth-core';

const APPLY = process.argv.includes('--apply');
const WRITE_REPORT = !process.argv.includes('--no-report');
const REPORT = `customer-identity-backfill-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;

interface Row { kind: 'lead' | 'attempt'; id: string; phone: string | null; profileId: string | null }
interface Bucket { key: string; rows: Row[]; profileIds: Set<string> }

async function main() {
  const connectionString = process.env.DATABASE_URL || process.env.DIRECT_URL;
  if (!connectionString) {
    console.error('DATABASE_URL (or DIRECT_URL) is not set. Try: set -a && . ./.env && set +a');
    process.exitCode = 1;
    return;
  }

  const pool = new Pool({ connectionString, max: 1 });
  console.log(`\nCustomerIdentity backfill — ${APPLY ? 'APPLY (will write)' : 'DRY RUN (no writes)'}\n`);

  try {
    // Guard 3 — only ever look at rows that are still unlinked.
    const { rows: leadRows } = await pool.query<{ id: string; prospect_contact: string | null; authenticated_prospect_id: string | null }>(
      `select id, prospect_contact, authenticated_prospect_id
         from public.leads where customer_identity_id is null`,
    );
    const { rows: attemptRows } = await pool.query<{ id: string; prospect_contact: string | null; authenticated_prospect_id: string | null }>(
      `select id, prospect_contact, authenticated_prospect_id
         from public.contact_attempts where customer_identity_id is null`,
    );

    const rows: Row[] = [
      ...leadRows.map((l) => ({ kind: 'lead' as const, id: l.id, phone: l.prospect_contact, profileId: l.authenticated_prospect_id })),
      ...attemptRows.map((a) => ({ kind: 'attempt' as const, id: a.id, phone: a.prospect_contact, profileId: a.authenticated_prospect_id })),
    ];

    // An authenticated row is better keyed by its Profile's phone: that is the
    // number the account itself was verified on, and it is what the SQL-side
    // identity lookups compare against.
    const profileIds = [...new Set(rows.map((r) => r.profileId).filter((v): v is string => !!v))];
    const phoneByProfile = new Map<string, string | null>();
    if (profileIds.length) {
      const { rows: profs } = await pool.query<{ id: string; phone_number: string | null }>(
        `select id, phone_number from public.profiles where id = any($1::uuid[])`, [profileIds],
      );
      for (const p of profs) phoneByProfile.set(p.id, p.phone_number);
    }

    const buckets = new Map<string, Bucket>();
    let skippedNoKey = 0;
    for (const r of rows) {
      const key = normalizePhone(phoneByProfile.get(r.profileId ?? '') || r.phone || '');
      if (!key) { skippedNoKey++; continue; }                       // guard 1
      let b = buckets.get(key);
      if (!b) { b = { key, rows: [], profileIds: new Set() }; buckets.set(key, b); }
      b.rows.push(r);
      if (r.profileId) b.profileIds.add(r.profileId);
    }

    // Guard 2 — the shared-phone case, skipped entirely.
    const ambiguous = [...buckets.values()].filter((b) => b.profileIds.size > 1);
    for (const b of ambiguous) buckets.delete(b.key);

    // Guard 4 — reuse an existing identity; never merge two.
    const keys = [...buckets.keys()];
    const identityByKey = new Map<string, Set<string>>();
    if (keys.length) {
      const { rows: pts } = await pool.query<{ value: string; customer_identity_id: string }>(
        `select value, customer_identity_id from public.customer_contact_points
          where value = any($1::text[]) and channel in ('phone','whatsapp')`, [keys],
      );
      for (const p of pts) {
        const s = identityByKey.get(p.value) ?? new Set<string>();
        s.add(p.customer_identity_id);
        identityByKey.set(p.value, s);
      }
    }
    // A key already claimed by two identities is itself unresolved — leave it.
    const contested = keys.filter((k) => (identityByKey.get(k)?.size ?? 0) > 1);
    for (const k of contested) buckets.delete(k);

    const plan = [...buckets.values()].map((b) => ({
      normalized_phone: b.key,
      existing_identity_id: [...(identityByKey.get(b.key) ?? [])][0] ?? null,
      profile_id: [...b.profileIds][0] ?? null,
      leads: b.rows.filter((r) => r.kind === 'lead').map((r) => r.id),
      attempts: b.rows.filter((r) => r.kind === 'attempt').map((r) => r.id),
    }));

    const report = {
      generated_at: new Date().toISOString(),
      mode: APPLY ? 'apply' : 'dry-run',
      totals: {
        unlinked_leads: leadRows.length,
        unlinked_attempts: attemptRows.length,
        linkable_customers: plan.length,
        linkable_rows: plan.reduce((n, p) => n + p.leads.length + p.attempts.length, 0),
        skipped_no_usable_phone: skippedNoKey,
        skipped_shared_phone: ambiguous.length,
        skipped_contested_key: contested.length,
      },
      skipped_shared_phone_keys: ambiguous.map((b) => ({
        normalized_phone: b.key, distinct_profiles: b.profileIds.size, rows: b.rows.length,
      })),
      plan,
    };

    console.table(report.totals);
    if (ambiguous.length) {
      console.log(`\n${ambiguous.length} phone number(s) are used by more than one account — SKIPPED as`);
      console.log('probable shared handsets. Those need a human to adjudicate, never an automatic merge.\n');
    }
    if (WRITE_REPORT) {
      writeFileSync(REPORT, JSON.stringify(report, null, 2));
      console.log(`Report written to ${REPORT}`);
    }
    if (!APPLY) {
      console.log('\nDry run complete — nothing was written. Review the report, then re-run with --apply.\n');
      return;
    }

    let created = 0;
    let linked = 0;
    for (const p of plan) {
      // One transaction per customer: a partial failure affects one person rather
      // than the batch, and re-running is safe (linked rows are excluded above).
      const client = await pool.connect();
      try {
        await client.query('begin');
        let identityId = p.existing_identity_id;
        if (!identityId) {
          const { rows: ins } = await client.query<{ id: string }>(
            `insert into public.customer_identities (profile_id) values ($1) returning id`, [p.profile_id],
          );
          identityId = ins[0].id;
          await client.query(
            `insert into public.customer_contact_points (customer_identity_id, channel, value)
             values ($1, 'phone', $2) on conflict (channel, value) do nothing`, [identityId, p.normalized_phone],
          );
          created++;
        } else if (p.profile_id) {
          // Fill the bridge only when empty (guard 4).
          await client.query(
            `update public.customer_identities set profile_id = $1
              where id = $2 and profile_id is null`, [p.profile_id, identityId],
          );
        }
        if (p.leads.length) {
          const r = await client.query(
            `update public.leads set customer_identity_id = $1
              where id = any($2::uuid[]) and customer_identity_id is null`, [identityId, p.leads],
          );
          linked += r.rowCount ?? 0;
        }
        if (p.attempts.length) {
          const r = await client.query(
            `update public.contact_attempts set customer_identity_id = $1
              where id = any($2::uuid[]) and customer_identity_id is null`, [identityId, p.attempts],
          );
          linked += r.rowCount ?? 0;
        }
        await client.query('commit');
      } catch (e) {
        await client.query('rollback');
        console.error(`Failed for ${p.normalized_phone}:`, e);
      } finally {
        client.release();
      }
    }
    console.log(`\nApplied: ${created} identities created, ${linked} rows linked.\n`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
