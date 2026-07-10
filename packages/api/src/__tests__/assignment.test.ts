import { describe, it, expect, beforeEach, vi } from 'vitest';

// §2.11 / §4.5 — the showing/deal fallback chain. Routing correctness is
// commission-critical: assigning the wrong (blocked) rep would let a blocked
// party keep taking new work. We mock Prisma and assert each branch of
// Premium Broker → SubCity Admin → City Admin → escalate.

const listingFindUnique = vi.fn();
const subCityAdminFindMany = vi.fn();
const cityAdminFindMany = vi.fn();

vi.mock('@Gezalink/database', () => ({
  AssignmentStatus: { active: 'active', blocked: 'blocked', revoked: 'revoked' },
  prisma: {
    listing: { findUnique: (...a: unknown[]) => listingFindUnique(...a) },
    subCityAdminProfile: { findMany: (...a: unknown[]) => subCityAdminFindMany(...a) },
    cityAdminProfile: { findMany: (...a: unknown[]) => cityAdminFindMany(...a) },
  },
}));

import { resolveAssignmentChain } from '../assignment';

function listing(overrides: Record<string, unknown> = {}) {
  return {
    id: 'listing-1',
    sub_city_id: 'sc-1',
    sub_city: { city_id: 'city-1' },
    local_broker: null,
    ...overrides,
  };
}

const broker = (status: string) => ({
  id: 'broker-1',
  tier: 'premium',
  assignment_status: status,
  profile: { full_name: 'Bruk Broker' },
});
const subAdmin = (status: string, id = 'sca-1') => ({
  id,
  assignment_status: status,
  profile: { full_name: 'Sara SubCity' },
});
const cityAdmin = (status: string) => ({
  id: 'ca-1',
  assignment_status: status,
  profile: { full_name: 'Chala City' },
});

beforeEach(() => {
  listingFindUnique.mockReset();
  subCityAdminFindMany.mockReset().mockResolvedValue([]);
  cityAdminFindMany.mockReset().mockResolvedValue([]);
});

describe('resolveAssignmentChain', () => {
  it('escalates when the listing does not exist', async () => {
    listingFindUnique.mockResolvedValue(null);
    const r = await resolveAssignmentChain('missing');
    expect(r.escalate).toBe(true);
  });

  it('returns the active Premium Broker as primary (no fallback)', async () => {
    listingFindUnique.mockResolvedValue(listing({ local_broker: broker('active') }));
    const r = await resolveAssignmentChain('listing-1');
    expect(r).toMatchObject({
      escalate: false,
      assignee: { profileId: 'broker-1', role: 'premium_broker', isFallback: false, fallbackReason: null },
    });
  });

  it('falls back to the SubCity Admin when the Premium Broker is blocked', async () => {
    listingFindUnique.mockResolvedValue(listing({ local_broker: broker('blocked') }));
    subCityAdminFindMany.mockResolvedValue([subAdmin('active')]);
    const r = await resolveAssignmentChain('listing-1');
    expect(r).toMatchObject({
      escalate: false,
      assignee: {
        profileId: 'sca-1',
        role: 'subcity_admin',
        isFallback: true,
        fallbackReason: 'Premium Broker blocked by City Admin',
      },
    });
  });

  it('treats an absent broker as SubCity-Admin-primary (not a fallback)', async () => {
    listingFindUnique.mockResolvedValue(listing({ local_broker: null }));
    subCityAdminFindMany.mockResolvedValue([subAdmin('active')]);
    const r = await resolveAssignmentChain('listing-1');
    expect(r).toMatchObject({
      escalate: false,
      assignee: { role: 'subcity_admin', isFallback: false, fallbackReason: null },
    });
  });

  it('prefers the earliest ACTIVE SubCity Admin when several exist', async () => {
    listingFindUnique.mockResolvedValue(listing());
    subCityAdminFindMany.mockResolvedValue([subAdmin('blocked', 'sca-old'), subAdmin('active', 'sca-new')]);
    const r = await resolveAssignmentChain('listing-1');
    expect(r).toMatchObject({ escalate: false, assignee: { profileId: 'sca-new' } });
  });

  it('falls back to the City Admin when broker and all SubCity Admins are blocked', async () => {
    listingFindUnique.mockResolvedValue(listing({ local_broker: broker('blocked') }));
    subCityAdminFindMany.mockResolvedValue([subAdmin('blocked')]);
    cityAdminFindMany.mockResolvedValue([cityAdmin('active')]);
    const r = await resolveAssignmentChain('listing-1');
    expect(r).toMatchObject({
      escalate: false,
      assignee: {
        profileId: 'ca-1',
        role: 'city_admin',
        isFallback: true,
        fallbackReason: 'SubCity Admin blocked by City Admin',
      },
    });
  });

  it('escalates when every party is blocked or absent', async () => {
    listingFindUnique.mockResolvedValue(listing({ local_broker: broker('revoked') }));
    subCityAdminFindMany.mockResolvedValue([subAdmin('blocked')]);
    cityAdminFindMany.mockResolvedValue([cityAdmin('blocked')]);
    const r = await resolveAssignmentChain('listing-1');
    expect(r).toMatchObject({ escalate: true, assignee: null });
  });

  it('ignores a non-premium (standard/verified) broker and routes to SubCity Admin', async () => {
    listingFindUnique.mockResolvedValue(
      listing({ local_broker: { ...broker('active'), tier: 'standard' } })
    );
    subCityAdminFindMany.mockResolvedValue([subAdmin('active')]);
    const r = await resolveAssignmentChain('listing-1');
    expect(r).toMatchObject({
      escalate: false,
      assignee: { role: 'subcity_admin', isFallback: false },
    });
  });
});
