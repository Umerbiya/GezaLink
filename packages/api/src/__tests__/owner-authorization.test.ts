/**
 * Oct-19 plan P5.2: the owner self-serve rows (`owner_listing.*`) and the helper that asks them.
 *
 *   1. Matrix cells: an allow and a deny per row.
 *   2. `authorizeOwnerListing`, end to end with the session, listing and actor mocked: the
 *      owner and the assigned broker pass, a stranger and a blocked owner are refused, and
 *      `ownerOnly` shuts the assigned broker out.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  session: { data: { user: { id: 'OWNER' } as { id: string } | null }, error: null as unknown },
  listing: null as null | { id: string; owner_id: string | null; local_broker_id: string | null },
  profile: { id: 'OWNER', role: 'tenant', assignment_status: 'active' } as {
    id: string;
    role: string;
    assignment_status: string;
  },
  isOwner: true,
}));

vi.mock('@Gezalink/database', () => ({
  prisma: { listing: { findUnique: vi.fn(async () => h.listing) } },
}));
vi.mock('../auth', () => ({ getServerSession: vi.fn(async () => h.session) }));
vi.mock('../profile', () => ({
  getMyProfile: vi.fn(async () => ({ data: h.profile, error: null })),
}));
vi.mock('../domain/actor', () => ({
  loadActor: vi.fn(async (id: string) => ({
    id,
    role: h.profile.role,
    assignmentStatus: h.profile.assignment_status,
    ...(h.isOwner ? { isOwner: true } : {}),
  })),
}));

import { can, type Action, type Actor, type ActorRole } from '../domain/permissions';
import { authorizeFor } from '../domain/authorize';
import { authorizeOwnerListing } from '../public/owner-authz';

const OWN = 'OWNER';
const OTHER = 'SOMEONE-ELSE';
const asActor = (role: ActorRole, extra: Partial<Actor> = {}): Actor => ({
  id: OWN,
  role,
  assignmentStatus: 'active',
  ...extra,
});

const LISTING_ROWS: Action[] = ['owner_listing.edit', 'owner_listing.media', 'owner_listing.verify', 'owner_listing.read'];
const ALL_ROLES: ActorRole[] = [
  'super_admin', 'city_admin', 'city_finance', 'subcity_admin', 'intake_agent', 'advisor', 'local_broker', 'tenant',
];

describe('owner_listing.* matrix cells', () => {
  describe.each(LISTING_ROWS)('%s', (action) => {
    it('allows the listing\'s responder (the owner, or the assigned broker)', () => {
      expect(can(asActor('tenant'), action, { listingResponderId: OWN })).toBe(true);
      expect(can(asActor('local_broker'), action, { listingResponderId: OWN })).toBe(true);
    });
    it.each(ALL_ROLES)('%s: denied on someone else\'s listing, and with no listing at all', (role) => {
      expect(can(asActor(role), action, { listingResponderId: OTHER })).toBe(false);
      expect(can(asActor(role), action, {})).toBe(false);
    });
    it('a staff role gets nothing from its role column (staff use listing.*)', () => {
      for (const role of ['super_admin', 'city_admin', 'subcity_admin'] as ActorRole[]) {
        expect(can(asActor(role), action, { listingResponderId: OTHER })).toBe(false);
      }
    });
  });

  it('write rows refuse a blocked or revoked owner; the read row keeps a blocked one', () => {
    const blocked = asActor('tenant', { assignmentStatus: 'blocked' });
    for (const action of ['owner_listing.edit', 'owner_listing.media', 'owner_listing.verify'] as Action[]) {
      expect(can(blocked, action, { listingResponderId: OWN })).toBe(false);
    }
    expect(can(blocked, 'owner_listing.read', { listingResponderId: OWN })).toBe(true);
    expect(can(asActor('tenant', { assignmentStatus: 'revoked' }), 'owner_listing.read', { listingResponderId: OWN })).toBe(false);
  });

  describe('owner_listing.create', () => {
    it('allows an actor carrying the owner flag, whatever their role', () => {
      expect(can(asActor('tenant', { isOwner: true }), 'owner_listing.create')).toBe(true);
      expect(can(asActor('local_broker', { isOwner: true }), 'owner_listing.create')).toBe(true);
    });
    it.each(ALL_ROLES)('%s: denied without the owner flag', (role) => {
      expect(can(asActor(role), 'owner_listing.create')).toBe(false);
      expect(can(asActor(role, { isOwner: false }), 'owner_listing.create')).toBe(false);
    });
    it('a blocked owner cannot create', () => {
      expect(can(asActor('tenant', { isOwner: true, assignmentStatus: 'blocked' }), 'owner_listing.create')).toBe(false);
    });
  });
});

describe('authorizeOwnerListing', () => {
  beforeEach(() => {
    h.session = { data: { user: { id: OWN } }, error: null };
    h.listing = { id: 'L1', owner_id: OWN, local_broker_id: 'BROKER' };
    h.profile = { id: OWN, role: 'tenant', assignment_status: 'active' };
    h.isOwner = true;
  });

  it('allows the owner', async () => {
    const r = await authorizeOwnerListing('owner_listing.edit', 'L1');
    expect(r.error).toBeNull();
    expect(r.listing?.id).toBe('L1');
  });

  it('allows the assigned broker on the media row, and refuses them under ownerOnly', async () => {
    h.session = { data: { user: { id: 'BROKER' } }, error: null };
    h.profile = { id: 'BROKER', role: 'local_broker', assignment_status: 'active' };
    expect((await authorizeOwnerListing('owner_listing.media', 'L1')).error).toBeNull();
    expect((await authorizeOwnerListing('owner_listing.edit', 'L1', { ownerOnly: true })).error).toBe('UNAUTHORIZED');
  });

  it('refuses a stranger', async () => {
    h.session = { data: { user: { id: 'STRANGER' } }, error: null };
    h.profile = { id: 'STRANGER', role: 'tenant', assignment_status: 'active' };
    expect((await authorizeOwnerListing('owner_listing.read', 'L1')).error).toBe('UNAUTHORIZED');
  });

  it('refuses a super admin: staff do not reach owner self-serve', async () => {
    h.session = { data: { user: { id: 'ADMIN' } }, error: null };
    h.profile = { id: 'ADMIN', role: 'super_admin', assignment_status: 'active' };
    expect((await authorizeOwnerListing('owner_listing.edit', 'L1')).error).toBe('UNAUTHORIZED');
  });

  it('refuses a blocked owner on a write row', async () => {
    h.profile = { id: OWN, role: 'tenant', assignment_status: 'blocked' };
    expect((await authorizeOwnerListing('owner_listing.edit', 'L1')).error).toBe('UNAUTHORIZED');
    expect((await authorizeOwnerListing('owner_listing.read', 'L1')).error).toBeNull();
  });

  it('keeps the existing error contract for no session and no listing', async () => {
    h.session = { data: { user: null }, error: null };
    expect((await authorizeOwnerListing('owner_listing.edit', 'L1')).error).toBe('UNAUTHENTICATED');
    h.session = { data: { user: { id: OWN } }, error: null };
    h.listing = null;
    expect((await authorizeOwnerListing('owner_listing.edit', 'L1')).error).toBe('NOT_FOUND');
  });

  it('a listing with no owner and no broker matches nobody', async () => {
    h.listing = { id: 'L1', owner_id: null, local_broker_id: null };
    expect((await authorizeOwnerListing('owner_listing.edit', 'L1')).error).toBe('UNAUTHORIZED');
  });
});

describe('authorizeFor(owner_listing.create)', () => {
  beforeEach(() => {
    h.profile = { id: OWN, role: 'tenant', assignment_status: 'active' };
  });
  it('loads the actor so the owner flag is seen: allowed with it, denied without', async () => {
    h.isOwner = true;
    expect((await authorizeFor('owner_listing.create')).error).toBeNull();
    h.isOwner = false;
    expect((await authorizeFor('owner_listing.create')).error?.code).toBe('FORBIDDEN');
  });
});
