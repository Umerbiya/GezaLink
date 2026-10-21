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
  OFFERABLE_STATUSES,
  isListingDiscoverable,
  listingAcceptsOffers,
} from '../listing-visibility';

const SRC = join(__dirname, '..');
const live = { is_public: true, deleted_at: null };

describe('listing visibility (P5.6)', () => {
  it('discoverable means public, not deleted and active', () => {
    expect(isListingDiscoverable({ ...live, status: 'active' })).toBe(true);
    expect(isListingDiscoverable({ ...live, status: 'under_offer' })).toBe(false);
    expect(isListingDiscoverable({ ...live, status: 'reserved' })).toBe(false);
    expect(isListingDiscoverable({ ...live, status: 'active', is_public: false })).toBe(false);
    expect(isListingDiscoverable({ ...live, status: 'active', deleted_at: new Date() })).toBe(false);
  });

  it('accepts offers adds under_offer and nothing else', () => {
    expect(listingAcceptsOffers({ ...live, status: 'under_offer' })).toBe(true);
    expect(listingAcceptsOffers({ ...live, status: 'active' })).toBe(true);
    for (const status of ['reserved', 'unavailable', 'temporarily_closed', 'sold', 'rented', 'closed', 'expired', 'draft', 'pending_verification']) {
      expect(listingAcceptsOffers({ ...live, status })).toBe(false);
    }
    expect(listingAcceptsOffers({ ...live, status: 'under_offer', is_public: false })).toBe(false);
    expect(listingAcceptsOffers({ ...live, status: 'under_offer', deleted_at: new Date() })).toBe(false);
  });

  it('every discoverable status can also take offers', () => {
    for (const s of DISCOVERABLE_STATUSES) expect(OFFERABLE_STATUSES).toContain(s);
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
