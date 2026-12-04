/**
 * The settings editor's three lists must say the same thing (S6.1): the registry (`@Gezalink/core-sdk/settings`, what the form and the
 * action validate against), the SQL door's whitelist (`_settings_save`), and the Prisma model (the table's columns).
 *
 * This replaces `system-config-carry.test.ts`, which read the TypeScript copy-by-column writer's source. The save now copies the whole
 * row in SQL, so a forgotten column cannot reset; what remains to catch is a NEW column that nobody can edit or that the door refuses.
 * `console.db.test.ts` proves the carry against a real database.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SETTING_FIELDS, SETTINGS_NOT_EDITABLE, validateSetting } from '@Gezalink/core-sdk/settings';
import { describe, expect, it } from 'vitest';

import { SYSTEM_SETTING_DEFAULTS, SYSTEM_SETTING_KEYS } from '../system-settings';

const ROOT = join(__dirname, '..', '..', '..', '..');
const schema = readFileSync(join(ROOT, 'packages', 'database', 'prisma', 'schema.prisma'), 'utf8');
const migrations = join(ROOT, 'packages', 'database', 'prisma', 'migrations');

function modelFields(name: string): string[] {
  const m = new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`).exec(schema);
  if (!m) throw new Error(`model ${name} not found`);
  return m[1]!
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[a-z_][a-z0-9_]*\s+[A-Za-z]/.test(l) && !l.startsWith('//') && !l.startsWith('@@'))
    .map((l) => l.split(/\s+/)[0]!);
}

/** The whitelist of the newest migration that defines `_settings_save`. */
function doorWhitelist(): string[] {
  const dirs = readdirSync(migrations).filter((d) => /^\d{14}_/.test(d)).sort();
  for (const dir of dirs.reverse()) {
    const sql = readFileSync(join(migrations, dir, 'migration.sql'), 'utf8');
    if (!sql.includes('FUNCTION public._settings_save')) continue;
    const m = /v_editable text\[\] := ARRAY\[([\s\S]*?)\];/.exec(sql);
    if (!m) throw new Error('the _settings_save whitelist was not found');
    return [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!);
  }
  throw new Error('no migration defines _settings_save');
}

describe('the settings registry, the door and the model', () => {
  const columns = modelFields('SystemConfiguration');
  const registry = SETTING_FIELDS.map((f) => f.key);

  it('every column of the table is either an editable setting or listed as not editable', () => {
    for (const column of columns) {
      const known = registry.includes(column) || (SETTINGS_NOT_EDITABLE as readonly string[]).includes(column);
      expect(known, `${column} is a column of system_configuration that the settings editor neither edits nor excludes`).toBe(true);
    }
  });

  it('every registry field and every not-editable name is a real column', () => {
    for (const key of [...registry, ...SETTINGS_NOT_EDITABLE]) expect(columns, key).toContain(key);
  });

  it('the SQL door accepts exactly the registry keys', () => {
    expect([...doorWhitelist()].sort()).toEqual([...registry].sort());
  });

  it('every setting the server reads through getSystemSettings is editable here, and its default passes the registry', () => {
    for (const key of SYSTEM_SETTING_KEYS) {
      const field = SETTING_FIELDS.find((f) => f.key === key);
      expect(field, key).toBeDefined();
      expect(validateSetting(field!, SYSTEM_SETTING_DEFAULTS[key]).ok, key).toBe(true);
    }
  });
});
