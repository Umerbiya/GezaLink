/**
 * The portal's smart-search adapter (`runSmartSearch`, flag `v2_smart_search`): the legacy result shape, cards built by the legacy select
 * and serializer, in the SQL order, with the Premium strip apart and the interpretation in URL form. Rolled back.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: <T>(fn: T) => fn }));
vi.mock('@sentry/nextjs', () => ({ startSpan: (_o: unknown, f: () => unknown) => f(), captureException: () => undefined }));
vi.mock('../rate-limit', () => ({ checkRateLimit: async () => undefined, getSearchApiLimit: () => ({}) }));

import { hasDatabase, inWorld } from '../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

type Search = typeof import('../search');
let search: Search;
beforeAll(async () => {
  search = await import('../search');
});

d('runSmartSearch', () => {
  it('returns legacy-shaped cards in the search order, with the strip apart and the reading of the text', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const c = await w.one<{ id: string }>(`INSERT INTO cities (name) VALUES ('Smart City ' || gen_random_uuid()) RETURNING id`);
      const sub = await w.one<{ id: string }>(`INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'Bole') RETURNING id`, c.id);
      const mk = async (title: string, beds: number, minutesAgo: number) => {
        const id = await w.listing(owner, { status: 'active', title, photos: 1 });
        await w.rows(`UPDATE listings SET sub_city_id = $2::uuid, ranked_at = now() - make_interval(mins => $3) WHERE id = $1::uuid`, id, sub.id, minutesAgo);
        await w.rows(`UPDATE property_metadata SET bedrooms = $2 WHERE id = $1::uuid`, id, beds);
        return id;
      };
      const a = await mk('Garden flat', 2, 5);
      const b = await mk('Roof flat', 2, 50);
      await mk('Big house', 4, 1);
      const ent = await w.one<{ id: string }>(
        `INSERT INTO entitlements (user_id, kind, duration_days, source, status) VALUES ($1::uuid, 'boost_premium', 7, 'grant', 'consumed') RETURNING id`, owner);
      await w.rows(
        `INSERT INTO listing_boosts (listing_id, kind, entitlement_id, duration_days, starts_at, ends_at, status)
         VALUES ($1::uuid, 'premium', $2::uuid, 7, now() - interval '1 hour', now() + interval '6 days', 'active')`, b, ent.id);

      const r = await search.runSmartSearch(w.tx, { city_id: c.id, q: '2 bed in bole' });
      expect(r.premium.map((x) => x.id)).toEqual([b]);
      expect(r.items.map((x) => x.id)).toEqual([a]);
      expect(r.total).toBe(2);
      expect(r.items[0]).toMatchObject({ title: 'Garden flat', bedrooms: 2, sub_city: { name: 'Bole' } });
      expect(r.items[0]!.image_count).toBe(1);
      expect(r.interpretation?.params).toMatchObject({ bedrooms: '2', q: 'bole', city_id: c.id });
      expect(r.interpretation?.terms.map((t) => t.kind)).toContain('bedrooms');
    }));
});
