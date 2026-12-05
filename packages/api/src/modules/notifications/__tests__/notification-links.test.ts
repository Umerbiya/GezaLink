import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { notificationLinksFixture } from '../links';
import { NOTIFICATION_KEYS } from '../templates';

describe('notification-links fixture (read by marketplace-app deep-link.test.ts)', () => {
  const file = join(__dirname, '../../../../../core-sdk/src/__fixtures__/notification-links.json');

  it('is the catalog as it stands; run `pnpm --filter @Gezalink/api generate:notification-links` after a change', () => {
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(notificationLinksFixture());
  });

  it('has one row per key, each with a route that starts with a slash and names at most the entity slot', () => {
    const rows = notificationLinksFixture();
    expect(rows.map((r) => r.key)).toEqual([...NOTIFICATION_KEYS]);
    for (const { key, link } of rows) {
      expect([key, link.startsWith('/')]).toEqual([key, true]);
      expect([key, link.replace('{{entity_id}}', '')]).toEqual([key, expect.not.stringContaining('{{')]);
    }
  });
});
