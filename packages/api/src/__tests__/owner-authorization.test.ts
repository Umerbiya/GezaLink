/**
 * Oct-19 plan P5.2, re-pointed at the v2 matrix (S1.6): the owner self-serve doors and the helper that asks the
 * matrix for them.
 *
 *   1. Matrix cells: an allow and a deny for the two keys the owner surface uses (`listing.create`,
 *      `listing.update`; the `owner_listing.*` keys are gone, the lister is a relationship now).
 *   2. `authorizeOwnerListing`, end to end with the session, listing and profile mocked: the owner passes,
 *      a stranger, a staff member and a suspended owner are refused (v2 has one lister per listing, so there
 *      is no assigned broker and `ownerOnly` changes nothing).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  session: { data: { user: { id: 'OWNER' } as { id: string } | null }, error: null as unknown },
  listing: null as null | { id: string; owner_id: string | null },
  profile: { id: 'OWNER', role: 'user', status: 'active' } as {
    id: string;
    role: string;
    status: string;
  },
}));

vi.mock('@Gezalink/database', () => ({
  prisma: { listing: { findUnique: vi.fn(async () => h.listing) } },
}));
vi.mock('../auth', () => ({ getServerSession: vi.fn(async () => h.session) }));
vi.mock('../profile', () => ({
  getMyProfile: vi.fn(async () => ({ data: h.profile, error: null })),
}));

import { can, type Actor, type ActorRole } from '../core/permissions';
import { authorizeFor } from '../domain/authorize';
import { authorizeOwnerListing } from '../public/owner-authz';

const OWN = 'OWNER';
const OTHER = 'SOMEONE-ELSE';
const asActor = (role: ActorRole, extra: Partial<Actor> = {}): Actor => ({ id: OWN, role, status: 'active', ...extra });

describe('owner surface: matrix cells', () => {
  describe('listing.update', () => {
    it('allows the listing’s lister', () => {
      expect(can(asActor('user'), 'listing.update', { listingOwnerId: OWN })).toBe(true);
    });
    it.each(['user', 'moderator', 'finance', 'admin'] as ActorRole[])('%s: denied on someone else’s listing, and with no listing at all', (role) => {
      expect(can(asActor(role), 'listing.update', { listingOwnerId: OTHER })).toBe(false);
      expect(can(asActor(role), 'listing.update', {})).toBe(false);
    });
    it('a staff role gets nothing from its column, even on a listing that is theirs (staff moderate, they do not edit)', () => {
      for (const role of ['moderator', 'finance', 'admin'] as ActorRole[]) {
        expect(can(asActor(role), 'listing.update', { listingOwnerId: OWN })).toBe(false);
      }
    });
    it('a suspended owner loses the write', () => {
      expect(can(asActor('user', { status: 'suspended' }), 'listing.update', { listingOwnerId: OWN })).toBe(false);
      expect(can(asActor('user', { status: 'deleted' }), 'listing.update', { listingOwnerId: OWN })).toBe(false);
    });
  });

  describe('listing.create', () => {
    it('allows any active user: the owner flag is no longer a gate (spec §2)', () => {
      expect(can(asActor('user'), 'listing.create')).toBe(true);
    });
    it.each(['moderator', 'finance', 'admin'] as ActorRole[])('%s: denied (staff cannot list)', (role) => {
      expect(can(asActor(role), 'listing.create')).toBe(false);
    });
    it('a suspended user cannot create', () => {
      expect(can(asActor('user', { status: 'suspended' }), 'listing.create')).toBe(false);
    });
  });
});

describe('authorizeOwnerListing', () => {
  beforeEach(() => {
    h.session = { data: { user: { id: OWN } }, error: null };
    h.listing = { id: 'L1', owner_id: OWN };
    h.profile = { id: OWN, role: 'user', status: 'active' };
  });

  it('allows the owner', async () => {
    const r = await authorizeOwnerListing('listing.update', 'L1');
    expect(r.error).toBeNull();
    expect(r.listing?.id).toBe('L1');
  });

  it('ownerOnly changes nothing: the owner is the only lister', async () => {
    expect((await authorizeOwnerListing('listing.update', 'L1', { ownerOnly: true })).error).toBeNull();
  });

  it('a former broker is a plain user and a stranger to a listing that is not theirs', async () => {
    h.session = { data: { user: { id: 'BROKER' } }, error: null };
    h.profile = { id: 'BROKER', role: 'user', status: 'active' };
    expect((await authorizeOwnerListing('listing.update', 'L1')).error).toBe('UNAUTHORIZED');
  });

  it('refuses a stranger', async () => {
    h.session = { data: { user: { id: 'STRANGER' } }, error: null };
    h.profile = { id: 'STRANGER', role: 'user', status: 'active' };
    expect((await authorizeOwnerListing('listing.update', 'L1')).error).toBe('UNAUTHORIZED');
  });

  it('refuses an admin: staff do not reach owner self-serve', async () => {
    h.session = { data: { user: { id: 'ADMIN' } }, error: null };
    h.profile = { id: 'ADMIN', role: 'admin', status: 'active' };
    expect((await authorizeOwnerListing('listing.update', 'L1')).error).toBe('UNAUTHORIZED');
  });

  it('refuses a suspended owner', async () => {
    h.profile = { id: OWN, role: 'user', status: 'suspended' };
    expect((await authorizeOwnerListing('listing.update', 'L1')).error).toBe('UNAUTHORIZED');
  });

  it('keeps the existing error contract for no session and no listing', async () => {
    h.session = { data: { user: null }, error: null };
    expect((await authorizeOwnerListing('listing.update', 'L1')).error).toBe('UNAUTHENTICATED');
    h.session = { data: { user: { id: OWN } }, error: null };
    h.listing = null;
    expect((await authorizeOwnerListing('listing.update', 'L1')).error).toBe('NOT_FOUND');
  });

  it('a listing with no owner matches nobody', async () => {
    h.listing = { id: 'L1', owner_id: null };
    expect((await authorizeOwnerListing('listing.update', 'L1')).error).toBe('UNAUTHORIZED');
  });
});

describe('authorizeFor(listing.create)', () => {
  it('allows an active user and refuses staff and a suspended user, with the portal’s codes', async () => {
    h.profile = { id: OWN, role: 'user', status: 'active' };
    expect((await authorizeFor('listing.create')).error).toBeNull();
    h.profile = { id: OWN, role: 'moderator', status: 'active' };
    expect((await authorizeFor('listing.create')).error?.code).toBe('FORBIDDEN');
    h.profile = { id: OWN, role: 'user', status: 'suspended' };
    expect((await authorizeFor('listing.create')).error?.code).toBe('ASSIGNMENT_BLOCKED');
  });
});
