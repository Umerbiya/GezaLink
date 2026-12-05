/**
 * S6.4: the lister card of a listing, as the real roles against a real database.
 */
import { describe, expect, it } from 'vitest';

import { becomeAgency } from '../agency';
import { getListingLister } from '../lister';
import { hasDatabase, inWorld } from '../../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

d('getListingLister', () => {
  it('is an agency by its business name, an individual by a first name and an initial, and never a phone or an email', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const listing = await w.listing(owner, { status: 'active' });
      const seeker = await w.lister();
      await w.rows(`UPDATE profiles SET full_name = 'Sara Tesfaye' WHERE id = $1::uuid`, owner);

      const seen = await getListingLister(w.tx, await w.asUser(seeker), { listing_id: listing });
      expect(seen).toMatchObject({ kind: 'individual', name: 'Sara T.', profile_id: owner, agency_slug: null });
      expect(Object.keys(seen ?? {}).sort()).toEqual(['agency_slug', 'kind', 'member_since', 'name', 'profile_id', 'status_badges', 'trust_badges']);

      await becomeAgency(w.tx, await w.asUser(owner), { business_name: 'Bole Homes', slug: `bole-${crypto.randomUUID().slice(0, 8)}` });
      const agency = await getListingLister(w.tx, await w.asUser(seeker), { listing_id: listing });
      expect(agency).toMatchObject({ kind: 'agency', name: 'Bole Homes' });
      expect(agency?.agency_slug).toMatch(/^bole-/);
    }));

  it('answers null for a listing the caller cannot see, and for one that does not exist', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const hidden = await w.listing(owner, { status: 'draft' });
      const seeker = await w.lister();
      const actor = await w.asUser(seeker);
      expect(await getListingLister(w.tx, actor, { listing_id: hidden })).toBeNull();
      expect(await getListingLister(w.tx, actor, { listing_id: '00000000-0000-4000-8000-000000000001' })).toBeNull();
    }));
});
