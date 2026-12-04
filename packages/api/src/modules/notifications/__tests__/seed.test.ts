/**
 * S5.5: the seed block of the migration is what the catalog says. A stale block means a fresh database starts with other words than the code's
 * defaults; regenerate with `pnpm --filter @Gezalink/api generate:notification-seed`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { SEED_MIGRATION, seedSql, withSeed } from '../seed';

const file = join(__dirname, '../../../../../database/prisma/migrations', SEED_MIGRATION, 'migration.sql');

describe('the notification_templates seed', () => {
  it('is up to date in the migration', () => {
    const current = readFileSync(file, 'utf8');
    expect(withSeed(current), 'run pnpm --filter @Gezalink/api generate:notification-seed').toBe(current);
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
