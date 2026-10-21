/**
 * Oct-19 plan P5.6: decisions that were noted but never scheduled, now settled. Each test pins a
 * decision so changing it is a visible act rather than drift.
 *
 *  B2  dial-tap TTL is no shorter than the intake SLA
 *  B3  `call_center_phone` / `call_center_working_hours` are permanent names, exempt from the sweep
 *  P2.4 decision 5  per-role `is_active` is availability, never authority
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const schema = read('packages/database/prisma/schema.prisma');
const intDefault = (field: string) => {
  const m = schema.match(new RegExp(`^\\s*${field}\\s+Int\\s+@default\\((\\d+)\\)`, 'm'));
  expect(m, `${field} default in schema.prisma`).not.toBeNull();
  return Number((m as RegExpMatchArray)[1]);
};

describe('P5.6 settled decisions', () => {
  it('B2: a dial tap outlives the intake SLA', () => {
    expect(intDefault('contact_attempt_ttl_hours')).toBe(24);
    expect(intDefault('contact_attempt_ttl_hours') * 60).toBeGreaterThanOrEqual(intDefault('intake_sla_minutes'));
  });

  it('B2: the SQL fallback for a missing config row matches the schema default', () => {
    const migration = read('packages/database/prisma/migrations/20261025100000_settle_leftovers/migration.sql');
    expect(migration).toContain('coalesce(sc.contact_attempt_ttl_hours, 24)');
    expect(migration).toContain('v_ttl := coalesce(v_ttl, 24);');
  });

  it('B3: the call_center_* names are documented as permanent and exempt from the legacy sweep', () => {
    expect(schema).toMatch(/The `call_center_` name is permanent/);
    const sweep = read('infra/scripts/verify-legacy-sweep.sh');
    expect(sweep).toContain('call_center_(phone|working_hours)');
    expect(sweep).toContain('PERMANENT');
  });

  it('is_active: authorization never reads the per-role availability flag', () => {
    for (const f of ['domain/permissions.ts', 'domain/actor.ts', 'write-guard.ts']) {
      const src = readFileSync(join(__dirname, '..', f), 'utf8');
      expect(src, `${f} must not authorize from is_active`).not.toMatch(/\bis_active\b/);
    }
  });

  it('is_active: every per-role profile field carries the availability-not-authority note', () => {
    const models = ['CityAdminProfile', 'CityFinanceProfile', 'SubCityAdminProfile', 'AdvisorProfile', 'LocalBrokerProfile'];
    for (const model of models) {
      const body = schema.match(new RegExp(`model ${model} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? '';
      expect(body, model).toMatch(/Availability flag, NOT authority/);
    }
  });
});
