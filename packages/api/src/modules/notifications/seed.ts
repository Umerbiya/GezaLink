/**
 * The seed of `notification_templates` as SQL (v2 S5.5).
 *
 * The migration `20261210100000_v2_notifications` carries this text between its `BEGIN GENERATED SEED` and `END GENERATED SEED` markers.
 * `pnpm --filter @Gezalink/api generate:notification-seed` rewrites the block from the catalog (`templates.ts`), and `seed.test.ts` fails if the
 * committed block is stale, so the table a fresh database starts with is always what the code says. A later change to the DEFAULT words is a new
 * migration (an `UPDATE` of the rows nobody has edited), never an edit of this one.
 */

import { seedRows } from './templates';

export const SEED_BEGIN = '-- BEGIN GENERATED SEED';
export const SEED_END = '-- END GENERATED SEED';
export const SEED_MIGRATION = '20261210100000_v2_notifications';

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

export function seedSql(): string {
  const rows = seedRows().map(
    (r) =>
      `  (${lit(r.key)}, ${lit(r.channel)}, ${lit(r.locale)}, ${lit(r.category)}, ${lit(r.title)}, ${lit(r.body)}, ${lit(r.deep_link_pattern)}, ${lit(r.web_link_pattern)}, ARRAY[${r.variables.map(lit).join(', ')}]::text[])`,
  );
  return [
    'INSERT INTO public.notification_templates (key, channel, locale, category, title, body, deep_link_pattern, web_link_pattern, variables) VALUES',
    `${rows.join(',\n')};`,
  ].join('\n');
}

/** The migration text with its seed block replaced by `seedSql()`. */
export function withSeed(migration: string): string {
  const a = migration.indexOf(SEED_BEGIN);
  const b = migration.indexOf(SEED_END);
  if (a < 0 || b < a) throw new Error('the migration has no seed markers');
  return `${migration.slice(0, a + SEED_BEGIN.length)}\n${seedSql()}\n${migration.slice(b)}`;
}
