/**
 * Rewrite `core-sdk/src/__fixtures__/notification-links.json`: the app route every notification template opens, straight from the catalog.
 * `marketplace-app/src/lib/deep-link.test.ts` runs every row through `resolveDeepLink`, so a template that points at a route the app lacks
 * fails there. `--check` only compares (exit 1 when stale; `notification-links.test.ts` does the same in the suite).
 *
 *   pnpm --filter @Gezalink/api generate:notification-links
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { notificationLinksFixture } from '../src/modules/notifications/links';

const file = join(__dirname, '../../core-sdk/src/__fixtures__/notification-links.json');
const next = `${JSON.stringify(notificationLinksFixture(), null, 2)}\n`;
let current = '';
try {
  current = readFileSync(file, 'utf8');
} catch {
  // first run
}
if (process.argv.includes('--check')) {
  if (next !== current) {
    console.error('notification-links.json is stale; run pnpm --filter @Gezalink/api generate:notification-links');
    process.exit(1);
  }
} else if (next !== current) {
  writeFileSync(file, next);
  console.log('notification-links.json rewritten');
}
