/**
 * Rewrite the seed blocks of the migrations that seed `notification_templates` from the template catalog (S5.5's, and S6.2's for the
 * account notices). `--check` only compares (exit 1 when stale).
 *
 *   pnpm --filter @Gezalink/api generate:notification-seed
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { SEED_KEYS, withSeed } from '../src/modules/notifications/seed';

let stale = false;
for (const name of Object.keys(SEED_KEYS)) {
  const file = join(__dirname, '../../database/prisma/migrations', name, 'migration.sql');
  const current = readFileSync(file, 'utf8');
  const next = withSeed(current, name);
  if (process.argv.includes('--check')) {
    if (next !== current) {
      console.error(`${name}: the seed block is stale; run pnpm --filter @Gezalink/api generate:notification-seed`);
      stale = true;
    }
  } else if (next !== current) {
    writeFileSync(file, next);
    console.log(`${name}: seed block rewritten`);
  }
}
if (stale) process.exit(1);
