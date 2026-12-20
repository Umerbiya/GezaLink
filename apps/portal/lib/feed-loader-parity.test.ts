import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The web list and the Expo list page by the same rules (one request at a time, none stale, none twice), so there is ONE loader, and
 * the app imports it from `@Gezalink/api-client` (the portal does not depend on that package, and the app cannot import the portal).
 * Two files, byte for byte the same; this fails the moment they drift. Edit one, copy it over the other.
 */
describe('feed-loader: the portal and the Expo app run the same file', () => {
  it('apps/portal/lib/feed-loader.ts equals packages/api-client/src/shared/feed-loader.ts', () => {
    const portal = readFileSync(resolve(__dirname, 'feed-loader.ts'), 'utf8');
    const shared = readFileSync(resolve(__dirname, '../../../packages/api-client/src/shared/feed-loader.ts'), 'utf8');
    expect(shared).toBe(portal);
  });
});
