/**
 * Oct-19 plan P5.6: decisions that were noted but never scheduled, now settled. Each test pins a
 * decision so changing it is a visible act rather than drift.
 *
 *  B3  `call_center_phone` / `call_center_working_hours` are permanent names, exempt from the sweep
 *  P2.4 decision 5  per-role `is_active` is availability, never authority (the per-role profile tables went to archive_v1 in S2.2,
 *                   so only the rule that authorization never reads it survives)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const schema = read('packages/database/prisma/schema.prisma');
describe('P5.6 settled decisions', () => {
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
});
