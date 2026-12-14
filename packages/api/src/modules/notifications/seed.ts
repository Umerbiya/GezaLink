/**
 * The seed of `notification_templates` as SQL (v2 S5.5).
 *
 * The migration `20261210100000_v2_notifications` carries this text between its `BEGIN GENERATED SEED` and `END GENERATED SEED` markers.
 * `pnpm --filter @Gezalink/api generate:notification-seed` rewrites the block from the catalog (`templates.ts`), and `seed.test.ts` fails if the
 * committed block is stale, so the table a fresh database starts with is always what the code says. A later change to the DEFAULT words is a new
 * migration (an `UPDATE` of the rows nobody has edited), never an edit of this one.
 */

import { ACCOUNT_DELETED_NOTIFICATION_KEYS, ACCOUNT_NOTIFICATION_KEYS, NOTIFICATION_KEYS, seedRows, type NotificationKey } from './templates';

export const SEED_BEGIN = '-- BEGIN GENERATED SEED';
export const SEED_END = '-- END GENERATED SEED';
export const SEED_MIGRATION = '20261210100000_v2_notifications';
/** S6.2 added two keys after S5.5 had shipped its block; their rows are the block of this migration. */
export const ACCOUNT_SEED_MIGRATION = '20261212100000_v2_users_staff';
/** R3.1 added `account.deleted` after both; its row is the block of this migration. */
export const DELETION_SEED_MIGRATION = '20261218100000_v2_account_deletion';

/** The keys a migration's block seeds. A key added in a later phase gets its own migration and its own block, never an edit of an older one. */
export const SEED_KEYS: Record<string, readonly NotificationKey[]> = {
  [SEED_MIGRATION]: NOTIFICATION_KEYS.filter(
    (k) => !(ACCOUNT_NOTIFICATION_KEYS as readonly string[]).includes(k) && !(ACCOUNT_DELETED_NOTIFICATION_KEYS as readonly string[]).includes(k),
  ),
  [ACCOUNT_SEED_MIGRATION]: ACCOUNT_NOTIFICATION_KEYS,
  [DELETION_SEED_MIGRATION]: ACCOUNT_DELETED_NOTIFICATION_KEYS,
};

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

export function seedSql(migration: string = SEED_MIGRATION): string {
  const keys = SEED_KEYS[migration];
  if (!keys) throw new Error(`no seed keys for ${migration}`);
  const rows = seedRows(keys).map(
    (r) =>
      `  (${lit(r.key)}, ${lit(r.channel)}, ${lit(r.locale)}, ${lit(r.category)}, ${lit(r.title)}, ${lit(r.body)}, ${lit(r.deep_link_pattern)}, ${lit(r.web_link_pattern)}, ARRAY[${r.variables.map(lit).join(', ')}]::text[])`,
  );
  return [
    'INSERT INTO public.notification_templates (key, channel, locale, category, title, body, deep_link_pattern, web_link_pattern, variables) VALUES',
    `${rows.join(',\n')};`,
  ].join('\n');
}

/** The migration text with its seed block replaced by `seedSql(name)`. */
export function withSeed(migration: string, name: string = SEED_MIGRATION): string {
  const a = migration.indexOf(SEED_BEGIN);
  const b = migration.indexOf(SEED_END);
  if (a < 0 || b < a) throw new Error('the migration has no seed markers');
  return `${migration.slice(0, a + SEED_BEGIN.length)}\n${seedSql(name)}\n${migration.slice(b)}`;
}
