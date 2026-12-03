/**
 * `updateSystemConfig` writes a NEW `system_configuration` row (the table is append only) by copying the current one column by
 * column. A column it forgets silently falls back to its default on the next save: S3.4's "responds quickly" thresholds were reset
 * that way, and a forgotten `billing_enforce` would switch the whole platform's billing off on an unrelated edit.
 *
 * This reads the Prisma model and the action's source and fails when a column is neither carried nor deliberately left out.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');
const schema = readFileSync(join(ROOT, 'packages', 'database', 'prisma', 'schema.prisma'), 'utf8');
const action = readFileSync(join(__dirname, '..', 'system-config.ts'), 'utf8');
const settings = readFileSync(join(__dirname, '..', 'system-settings.ts'), 'utf8');

/** A version's own identity: new on every write, never carried. */
const PER_VERSION = new Set(['id', 'created_by_id', 'created_at', 'updated_at']);

function modelFields(name: string): string[] {
  const m = new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`).exec(schema);
  if (!m) throw new Error(`model ${name} not found`);
  return m[1]!
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[a-z_][a-z0-9_]*\s+[A-Za-z]/.test(l) && !l.startsWith('//') && !l.startsWith('@@'))
    .map((l) => l.split(/\s+/)[0]!);
}

describe('updateSystemConfig carries every column of the version it copies', () => {
  const settingKeys = [...(/SYSTEM_SETTING_KEYS = \[([^\]]*)\]/.exec(settings)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);

  it('finds the model and the settings keys', () => {
    expect(modelFields('SystemConfiguration').length).toBeGreaterThan(15);
    expect(settingKeys).toContain('vat_rate');
    expect(settingKeys).toContain('free_window_duration_days');
  });

  it.each(modelFields('SystemConfiguration').filter((f) => !PER_VERSION.has(f)))('carries %s', (field) => {
    const carriedExplicitly = new RegExp(`\\b${field}:[^\\n]*current\\.${field}\\b`).test(action);
    const carriedAsSetting = settingKeys.includes(field);
    expect(carriedExplicitly || carriedAsSetting, `${field} would reset to its default on the next save`).toBe(true);
  });
});
