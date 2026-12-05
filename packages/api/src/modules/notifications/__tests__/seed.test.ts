/**
 * S5.5: the seed block of the migration is what the catalog says. A stale block means a fresh database starts with other words than the code's
 * defaults; regenerate with `pnpm --filter @Gezalink/api generate:notification-seed`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { NOTIFICATION_KEYS } from '../templates';

import { SEED_KEYS, SEED_MIGRATION, seedSql, withSeed } from '../seed';

const fileOf = (name: string) => join(__dirname, '../../../../../database/prisma/migrations', name, 'migration.sql');

describe('the notification_templates seed', () => {
  it.each(Object.keys(SEED_KEYS))('is up to date in %s', (name) => {
    const current = readFileSync(fileOf(name), 'utf8');
    expect(withSeed(current, name), 'run pnpm --filter @Gezalink/api generate:notification-seed').toBe(current);
  });

  it('seeds every key exactly once, across the migrations', () => {
    const seeded = Object.values(SEED_KEYS).flat();
    expect(new Set(seeded).size).toBe(seeded.length);
    expect(seeded.length).toBe(NOTIFICATION_KEYS.length);
  });

  it('quotes a single quote, keeps a newline and writes the variables as a text array', () => {
    const sql = seedSql();
    expect(sql.startsWith('INSERT INTO public.notification_templates')).toBe(true);
    expect(sql).toContain("ARRAY['listing_title']::text[]");
    expect(sql).toContain("'These conversations are waiting for your reply:\n{{thread_lines}}");
    // every row is one tuple; the statement ends once
    expect(sql.trimEnd().endsWith(';')).toBe(true);
    expect(sql.match(/;/g)).toHaveLength(1);
  });
});
