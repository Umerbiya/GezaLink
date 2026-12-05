/**
 * S6.3: the three public reads the web pass added, against a real database, every test rolled back (the functions take the client, so the
 * rollback harness stands in for the service-role client the portal reads with).
 *
 * Proved here: "Recently reduced" holds exactly the listings that wear the `price_reduced` badge (a cut of 5% or more in the last 14 days
 * that still holds), the newest cut first, and never a listing that is no longer discoverable; the lister behind a listing is an agency
 * (its name, never the owner's) or an individual (a first name and an initial), its badges come from `profile_badges` and a revoked
 * document takes its badge away at once, with no phone number or email anywhere in the read; the agency directory lists agencies with a
 * live listing only, Verified Agency first then the busiest, matches a name as text (a `%` or `_` is not a wildcard) and pages.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: <T>(fn: T) => fn }));
vi.mock('@sentry/nextjs', () => ({ startSpan: (_o: unknown, f: () => unknown) => f(), captureException: () => undefined }));
vi.mock('../rate-limit', () => ({ checkRateLimit: async () => undefined, getSearchApiLimit: () => ({}) }));

import { hasDatabase, inWorld, type World } from '../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

type Search = typeof import('../search');
type Lister = typeof import('../lister-profile');
let search: Search;
let lister: Lister;
beforeAll(async () => {
  search = await import('../search');
  lister = await import('../lister-profile');
});

async function agency(w: World, name: string, slug: string, opts: { listings?: number; license?: boolean } = {}): Promise<string> {
  const owner = await w.profile('user', { name });
  await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, owner);
  await w.rows(
    `INSERT INTO agency_profiles (profile_id, business_name, slug, sub_city_id) VALUES ($1::uuid, $2, $3, $4::uuid)`,
    owner, name, slug, await w.subCity(),
  );
  if (opts.license) {
    await w.rows(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1::uuid, 'business_license', 'approved')`, owner);
  }
  for (let i = 0; i < (opts.listings ?? 0); i++) await w.listing(owner, { status: 'active', photos: 1 });
  return owner;
}

/** A price change as the trigger on `listings` records it, then dated `daysAgo` (the trigger stamps now). */
async function cut(w: World, listingId: string, from: number, to: number, daysAgo: number): Promise<void> {
  await w.rows(`UPDATE listings SET price = $2 WHERE id = $1::uuid`, listingId, to);
  await w.rows(
    `UPDATE listing_price_history SET changed_at = now() - make_interval(days => $2) WHERE listing_id = $1::uuid AND old_price = $3 AND new_price = $4`,
    listingId, daysAgo, from, to,
  );
}

d('getRecentlyReducedListings', () => {
  it('holds the listings that wear the price_reduced badge, newest cut first', async () => {
    await inWorld(async (w) => {
      const owner = await w.lister();
      const older = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      const newer = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      const tiny = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      const stale = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      const untouched = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      await cut(w, older, 100000, 90000, 6);
      await cut(w, newer, 100000, 80000, 1);
      await cut(w, tiny, 100000, 98000, 1); // 2%: under the 5% bar
      await cut(w, stale, 100000, 70000, 20); // older than 14 days
      const got = (await search.getRecentlyReducedListings(10, w.tx)).map((l) => l.id);
      expect(got).toEqual([newer, older]);
      expect(got).not.toContain(untouched);
      expect(got).not.toContain(tiny);
      expect(got).not.toContain(stale);
    });
  });

  it('carries the badge on the card it returns, and respects the limit', async () => {
    await inWorld(async (w) => {
      const owner = await w.lister();
      const a = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      const b = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      await cut(w, a, 100000, 90000, 2);
      await cut(w, b, 100000, 90000, 1);
      const one = await search.getRecentlyReducedListings(1, w.tx);
      expect(one.map((l) => l.id)).toEqual([b]);
      expect(one[0]!.listing_badges).toContain('price_reduced');
    });
  });

  it('drops a listing that stopped being discoverable, and a price that went back up', async () => {
    await inWorld(async (w) => {
      const owner = await w.lister();
      const gone = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      const back = await w.listing(owner, { status: 'active', price: 100000, photos: 1 });
      await cut(w, gone, 100000, 80000, 1);
      await cut(w, back, 100000, 80000, 1);
      await w.rows(`UPDATE listings SET deleted_at = now() WHERE id = $1::uuid`, gone); // a status goes through its door; a soft delete is not discoverable either
      await w.rows(`UPDATE listings SET price = 120000 WHERE id = $1::uuid`, back); // above the old price: no longer a reduction
      expect(await search.getRecentlyReducedListings(10, w.tx)).toEqual([]);
    });
  });
});

d('getListingLister', () => {
  it('names an agency by its business, never the owner, with the licence badge and the live count', async () => {
    await inWorld(async (w) => {
      const owner = await agency(w, 'Habesha Homes', 'habesha-homes', { listings: 2, license: true });
      const lst = await lister.getListingLister(owner, w.tx);
      expect(lst).toMatchObject({
        kind: 'agency', name: 'Habesha Homes', agency_slug: 'habesha-homes', listing_count: 2, profile_id: owner,
      });
      expect(lst!.trust_badges).toEqual(['verified_agency']);
      expect(lst!.status_badges).toContain('member_since');
    });
  });

  it('gives an individual a first name and an initial, and no contact details', async () => {
    await inWorld(async (w) => {
      const owner = await w.lister({ phone: true });
      await w.rows(`UPDATE profiles SET full_name = 'Dawit Bekele', phone_number = '+251911000099', email = 'dawit@example.com' WHERE id = $1::uuid`, owner);
      await w.listing(owner, { status: 'active', photos: 1 });
      const lst = await lister.getListingLister(owner, w.tx);
      expect(lst).toMatchObject({ kind: 'individual', name: 'Dawit B.', agency_slug: null, listing_count: 1 });
      expect(lst!.trust_badges).toEqual(['phone_verified']);
      expect(JSON.stringify(lst)).not.toMatch(/251911000099|dawit@example/);
    });
  });

  it('loses a badge as soon as its document expires, and has no card for an owner with nothing live', async () => {
    await inWorld(async (w) => {
      const owner = await agency(w, 'Yeka Realty', 'yeka-realty', { listings: 1, license: true });
      expect((await lister.getListingLister(owner, w.tx))!.trust_badges).toEqual(['verified_agency']);
      // A status goes through its door (the guard); the badge rule also drops a document that has expired, which is a plain column.
      await w.rows(`UPDATE verifications SET expires_on = current_date - 1 WHERE profile_id = $1::uuid AND kind = 'business_license'`, owner);
      expect((await lister.getListingLister(owner, w.tx))!.trust_badges).toEqual([]);

      const idle = await w.lister();
      await w.listing(idle, { status: 'draft' });
      expect(await lister.getListingLister(idle, w.tx)).toBeNull();
      expect(await lister.getListingLister('not-a-uuid', w.tx)).toBeNull();
    });
  });
});

d('listAgencies', () => {
  it('lists agencies with a live listing only, Verified Agency first, then the busiest, then by name', async () => {
    await inWorld(async (w) => {
      const prefix = `Zq${Date.now()}`;
      await agency(w, `${prefix} Plain`, `${prefix}-plain`.toLowerCase(), { listings: 3 });
      await agency(w, `${prefix} Licensed`, `${prefix}-licensed`.toLowerCase(), { listings: 1, license: true });
      await agency(w, `${prefix} Busy`, `${prefix}-busy`.toLowerCase(), { listings: 5 });
      await agency(w, `${prefix} Empty`, `${prefix}-empty`.toLowerCase(), { listings: 0 });
      const dir = await lister.listAgencies({ q: prefix }, w.tx);
      expect(dir.items.map((a) => a.business_name)).toEqual([`${prefix} Licensed`, `${prefix} Busy`, `${prefix} Plain`]);
      expect(dir.total).toBe(3);
      expect(dir.items[0]!.trust_badges).toEqual(['verified_agency']);
      expect(dir.items[1]!.listing_count).toBe(5);
    });
  });

  it('matches a name as text: % and _ are not wildcards, and a hidden or suspended agency is not listed', async () => {
    await inWorld(async (w) => {
      const prefix = `Zr${Date.now()}`;
      await agency(w, `${prefix} 100% Homes`, `${prefix}-pct`.toLowerCase(), { listings: 1 });
      await agency(w, `${prefix} Other`, `${prefix}-other`.toLowerCase(), { listings: 1 });
      const suspended = await agency(w, `${prefix} Suspended`, `${prefix}-susp`.toLowerCase(), { listings: 1 });
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, suspended);

      expect((await lister.listAgencies({ q: '%' }, w.tx)).items.map((a) => a.business_name)).toEqual([`${prefix} 100% Homes`]);
      expect((await lister.listAgencies({ q: '_' }, w.tx)).total).toBe(0);
      expect((await lister.listAgencies({ q: `${prefix} 100%` }, w.tx)).total).toBe(1);
      const all = await lister.listAgencies({ q: prefix }, w.tx);
      expect(all.items.map((a) => a.business_name).sort()).toEqual([`${prefix} 100% Homes`, `${prefix} Other`]);
    });
  });

  it('pages: a page past the end is empty, and an invalid page is page one', async () => {
    await inWorld(async (w) => {
      const prefix = `Zs${Date.now()}`;
      for (let i = 0; i < lister.AGENCY_DIRECTORY_PAGE_SIZE + 2; i++) {
        await agency(w, `${prefix} ${String(i).padStart(2, '0')}`, `${prefix}-${i}`.toLowerCase(), { listings: 1 });
      }
      const first = await lister.listAgencies({ q: prefix, page: 1 }, w.tx);
      const second = await lister.listAgencies({ q: prefix, page: 2 }, w.tx);
      const beyond = await lister.listAgencies({ q: prefix, page: 3 }, w.tx);
      expect(first.items).toHaveLength(lister.AGENCY_DIRECTORY_PAGE_SIZE);
      expect(second.items).toHaveLength(2);
      expect(first.page_count).toBe(2);
      expect(beyond.items).toEqual([]);
      expect(new Set([...first.items, ...second.items].map((a) => a.profile_id)).size).toBe(lister.AGENCY_DIRECTORY_PAGE_SIZE + 2);
      expect((await lister.listAgencies({ q: prefix, page: -4 }, w.tx)).page).toBe(1);
      expect((await lister.listAgencies({ q: prefix, page: Number.NaN }, w.tx)).page).toBe(1);
    });
  });
});

describe('likePattern', () => {
  it('escapes the three characters that mean something to LIKE', async () => {
    const { likePattern } = await import('../lister-profile');
    expect(likePattern('plain')).toBe('%plain%');
    expect(likePattern('100%')).toBe('%100\\%%');
    expect(likePattern('a_b')).toBe('%a\\_b%');
    expect(likePattern('c:\\x')).toBe('%c:\\\\x%');
  });
});
