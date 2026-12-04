/**
 * Rewrite the seed block of the S5.5 migration from the template catalog. `--check` only compares (exit 1 when stale).
 *
 *   pnpm --filter @Gezalink/api generate:notification-seed
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { SEED_MIGRATION, withSeed } from '../src/modules/notifications/seed';

const file = join(__dirname, '../../database/prisma/migrations', SEED_MIGRATION, 'migration.sql');
const current = readFileSync(file, 'utf8');
const next = withSeed(current);
if (process.argv.includes('--check')) {
  if (next !== current) {
    console.error(`${SEED_MIGRATION}: the seed block is stale; run pnpm --filter @Gezalink/api generate:notification-seed`);
    process.exit(1);
  }
} else if (next !== current) {
  writeFileSync(file, next);
  console.log(`${SEED_MIGRATION}: seed block rewritten`);
}
