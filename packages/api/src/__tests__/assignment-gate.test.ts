import { describe, it, expect, beforeEach, vi } from 'vitest';

// P15 — the suspended/deleted-account gate (§0.1, `profiles.status` since S2.3). Every portal write action funnels
// through assertActiveAssignment; a suspended or deleted account must be denied
// while an active one passes. We mock the session + profile lookup seams.

const getServerSession = vi.fn();
const profileFindUnique = vi.fn();

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('../auth', () => ({ getServerSession: (...a: unknown[]) => getServerSession(...a) }));
vi.mock('@Gezalink/database', () => ({
  ProfileStatus: { active: 'active', suspended: 'suspended', deleted: 'deleted' },
  prisma: { profile: { findUnique: (...a: unknown[]) => profileFindUnique(...a) } },
}));

import { assertActiveAssignment } from '../session-security';

describe('assertActiveAssignment (suspended-account gate)', () => {
  beforeEach(() => {
    getServerSession.mockReset();
    profileFindUnique.mockReset();
  });

  it('denies an unauthenticated caller', async () => {
    getServerSession.mockResolvedValue({ data: { user: null }, error: null });
    const res = await assertActiveAssignment();
    expect(res.error?.code).toBe('UNAUTHORIZED');
  });

  it('allows an active account', async () => {
    getServerSession.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    profileFindUnique.mockResolvedValue({ status: 'active' });
    const res = await assertActiveAssignment();
    expect(res.error).toBeNull();
    expect(res.data).toBe(true);
  });

  it('blocks a suspended account', async () => {
    getServerSession.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    profileFindUnique.mockResolvedValue({ status: 'suspended' });
    const res = await assertActiveAssignment();
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
  });

  it('blocks a deleted account', async () => {
    getServerSession.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    profileFindUnique.mockResolvedValue({ status: 'deleted' });
    const res = await assertActiveAssignment();
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
  });
});
