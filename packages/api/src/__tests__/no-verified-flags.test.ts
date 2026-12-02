/**
 * S3.4 / decision D17 rule 1 and spec `roles-and-permissions.md` §5: **there is no `is_verified` column anywhere.**
 *
 * A trust badge is a projection of an approved `verifications` row, so revoking the row removes the badge and no flag can fall out
 * of step with it. The way that rule is lost is quiet: somebody adds `is_verified` to `profiles` for a query that is "just one
 * join too many", and from then on there are two answers. This scan fails on any column of any table that is named like a
 * verification flag, in the Prisma schema (always) and in the live database (when `DATABASE_URL` is set).
 *
 * What is allowed is pinned by name below, with the reason, so adding to the list is a decision somebody reads.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld } from './module-harness';

/** A column or field that reads like a stored trust or verification state. */
const FLAG_LIKE = /verif|trusted|kyc|vetted|id_checked|license_checked|licence_checked|is_(pro|premium|featured|agency_member)\b/i;

/**
 * `table.column` pairs that match and are fine:
 * - Better Auth's own sign-in state for an address or a number. It is not shown as a badge and nothing reads it for trust: the phone
 *   badge is the `verifications` row `_record_phone_verification` writes when the OTP passes.
 */
const ALLOWED_COLUMNS = new Set(['ba_user.emailVerified', 'ba_user.phoneNumberVerified']);

/** Views may carry a derived column, never a stored one. `mobile_listings.ownership_verification_status` is the S2.4 compatibility
 *  column for shipped builds (computed from the same rows, typed 'verified' | 'unverified'); it goes with the compatibility window (S7.3). */
const ALLOWED_VIEW_COLUMNS = new Set(['mobile_listings.ownership_verification_status']);

/** The three tables the spec names. */
const SPEC_TABLES = ['profiles', 'agency_profiles', 'listings'] as const;

/** Scalar and enum fields of every model, as `table.field`. A field whose type is another model is a relation, not a column. */
function prismaFields(): Array<{ table: string; field: string }> {
  const schema = readFileSync(join(__dirname, '..', '..', '..', 'database', 'prisma', 'schema.prisma'), 'utf8');
  const models = new Set([...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]!));
  const out: Array<{ table: string; field: string }> = [];
  for (const block of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const body = block[2]!;
    const table = /@@map\("([^"]+)"\)/.exec(body)?.[1] ?? block[1]!;
    for (const line of body.split('\n')) {
      const m = /^\s{2}(\w+)\s+(\w+)[\[\]?]*/.exec(line);
      if (!m || line.trim().startsWith('//') || line.trim().startsWith('@@')) continue;
      if (models.has(m[2]!)) continue;
      out.push({ table, field: m[1]! });
    }
  }
  return out;
}

describe('no is_verified-style column (the Prisma schema)', () => {
  const fields = prismaFields();

  it('reads the schema (the scan cannot pass vacuously)', () => {
    expect(fields.length).toBeGreaterThan(300);
    for (const t of [...SPEC_TABLES, 'verifications', 'ba_user']) expect(fields.some((f) => f.table === t), t).toBe(true);
  });

  it('has no flag-like field except the allowed ones', () => {
    const hits = fields.filter((f) => FLAG_LIKE.test(f.field) && !ALLOWED_COLUMNS.has(`${f.table}.${f.field}`));
    expect(hits, 'a stored verification flag: derive it from `verifications` instead (D17 rule 1)').toEqual([]);
  });

  it.each(SPEC_TABLES)('has none on %s, which is where the spec forbids it', (table) => {
    expect(fields.filter((f) => f.table === table && FLAG_LIKE.test(f.field))).toEqual([]);
  });

  it('the allow-list is not stale: every entry is a real field', () => {
    for (const entry of ALLOWED_COLUMNS) {
      const [table, field] = entry.split('.');
      expect(fields.some((f) => f.table === table && f.field === field), entry).toBe(true);
    }
  });

  it('the scan really does catch one', () => {
    for (const name of ['is_verified', 'isVerified', 'verified', 'identity_verified_at', 'identity_verification_status', 'trusted', 'is_trusted', 'kyc_done', 'id_checked', 'is_pro', 'is_premium']) {
      expect(FLAG_LIKE.test(name), name).toBe(true);
    }
    for (const name of ['evidence_keys', 'reviewed_by', 'reason_code', 'badge_fast_reply_hours', 'created_at', 'account_type']) {
      expect(FLAG_LIKE.test(name), name).toBe(false);
    }
  });
});

describe.skipIf(!hasDatabase)('no is_verified-style column (the live database)', () => {
  it('has none in any table, except the allowed ones', () =>
    inWorld(async (w) => {
      const cols = await w.rows<{ table_name: string; column_name: string }>(
        `SELECT c.table_name, c.column_name
           FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
          WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'`);
      expect(cols.length).toBeGreaterThan(300);
      const hits = cols.filter((c) => FLAG_LIKE.test(c.column_name) && !ALLOWED_COLUMNS.has(`${c.table_name}.${c.column_name}`));
      expect(hits, 'a stored verification flag: derive it from `verifications` instead (D17 rule 1)').toEqual([]);
    }));

  it.each(SPEC_TABLES)('has none on %s', (table) =>
    inWorld(async (w) => {
      const cols = await w.rows<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, table);
      expect(cols.length).toBeGreaterThan(5);
      expect(cols.filter((c) => FLAG_LIKE.test(c.column_name))).toEqual([]);
    }));

  it('has a view column named like a flag only where it is derived and allowed', () =>
    inWorld(async (w) => {
      const cols = await w.rows<{ table_name: string; column_name: string }>(
        `SELECT c.table_name, c.column_name
           FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
          WHERE c.table_schema = 'public' AND t.table_type = 'VIEW'`);
      const hits = cols.filter((c) => FLAG_LIKE.test(c.column_name) && !ALLOWED_VIEW_COLUMNS.has(`${c.table_name}.${c.column_name}`));
      expect(hits).toEqual([]);
    }));

  it('stores a badge nowhere: the only badge columns are the two derived arrays of the views', () =>
    inWorld(async (w) => {
      const cols = await w.rows<{ table_name: string; column_name: string; table_type: string }>(
        `SELECT c.table_name, c.column_name, t.table_type
           FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
          WHERE c.table_schema = 'public' AND c.column_name ~* 'badge'
          ORDER BY 1, 2`);
      expect(cols.map((c) => `${c.table_type === 'VIEW' ? 'view' : 'table'}:${c.table_name}.${c.column_name}`)).toEqual([
        'view:mobile_listings.listing_badges',
        'view:mobile_listings.trust_badges',
        'view:profile_badges.status_badges',
        'view:profile_badges.trust_badges',
        // S4.1: which status badge a PLAN confers (spec monetization §5, `plans.badge`). A mapping that Admin cannot edit, not a stored
        // state: a member's badge is derived from an active subscription (S4.6) and is hidden the moment it lapses.
        'table:plans.badge',
        // thresholds for the activity badge (D17 rule 4), not a badge
        'table:system_configuration.badge_fast_reply_hours',
        'table:system_configuration.badge_fast_reply_min_threads',
      ].sort((a, b) => {
        const [ta, ca] = a.split(':')[1]!.split('.');
        const [tb, cb] = b.split(':')[1]!.split('.');
        return ta!.localeCompare(tb!) || ca!.localeCompare(cb!);
      }));
    }));
});
