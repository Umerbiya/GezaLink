/**
 * Oct-19 plan P5.6 (audit A3): "can a customer see and act on this listing" has one definition
 * in TypeScript (`listing-visibility.ts`) and one in SQL (`listing_is_discoverable`,
 * `listing_accepts_offers`). This file pins the TypeScript half and fails if a raw copy of the
 * predicate reappears in a query. `listing-visibility.db.test.ts` pins TypeScript to SQL.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DISCOVERABLE_STATUSES,
  LISTING_ACCEPTS_OFFERS,
  LISTING_DISCOVERABLE,
  OFFERABLE_STATUSES,
  isListingDiscoverable,
  listingAcceptsOffers,
} from '../listing-visibility';

const SRC = join(__dirname, '..');
const live = { deleted_at: null };

describe('listing visibility (P5.6)', () => {
  it('discoverable means not deleted and active or under offer (S2.4)', () => {
    expect(isListingDiscoverable({ ...live, status: 'active' })).toBe(true);
    expect(isListingDiscoverable({ ...live, status: 'under_offer' })).toBe(true);
    for (const status of ['draft', 'pending_payment', 'pending_review', 'paused', 'rented', 'sold', 'expired', 'rejected', 'removed', 'archived']) {
      expect(isListingDiscoverable({ ...live, status }), status).toBe(false);
    }
    expect(isListingDiscoverable({ ...live, status: 'active', deleted_at: new Date() })).toBe(false);
    expect(isListingDiscoverable({ ...live, status: 'under_offer', deleted_at: new Date() })).toBe(false);
  });

  it('accepts offers only while active: an accepted offer closes the door to rivals', () => {
    expect(listingAcceptsOffers({ ...live, status: 'active' })).toBe(true);
    expect(listingAcceptsOffers({ ...live, status: 'under_offer' })).toBe(false);
    for (const status of ['paused', 'sold', 'rented', 'expired', 'draft', 'pending_review', 'pending_payment', 'rejected', 'removed', 'archived']) {
      expect(listingAcceptsOffers({ ...live, status }), status).toBe(false);
    }
    expect(listingAcceptsOffers({ ...live, status: 'active', deleted_at: new Date() })).toBe(false);
  });

  it('every status that can take an offer is also discoverable', () => {
    for (const s of OFFERABLE_STATUSES) expect(DISCOVERABLE_STATUSES).toContain(s);
  });

  it('the Prisma where fragments list the same statuses as the predicates', () => {
    expect(LISTING_DISCOVERABLE.status.in).toEqual([...DISCOVERABLE_STATUSES]);
    expect(LISTING_ACCEPTS_OFFERS.status.in).toEqual([...OFFERABLE_STATUSES]);
  });

  it('no query outside listing-visibility.ts repeats the predicate', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          if (name !== '__tests__') walk(p);
        } else if (/\.tsx?$/.test(name) && name !== 'listing-visibility.ts') {
          const src = readFileSync(p, 'utf8');
          // The visibility triple written out as a where clause.
          if (/status:\s*'active'(?:\s+as const)?,\s*is_public:\s*true,\s*deleted_at:\s*null/.test(src)) offenders.push(p.slice(SRC.length + 1));
          // A hand-rolled check that only looks at status and is_public.
          if (/status\s*!==\s*'active'\s*\|\|\s*!\w+\.is_public/.test(src)) offenders.push(p.slice(SRC.length + 1));
        }
      }
    };
    walk(SRC);
    expect(offenders, 'use LISTING_DISCOVERABLE / isListingDiscoverable from listing-visibility.ts').toEqual([]);
  });
});
