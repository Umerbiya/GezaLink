import { describe, it, expect, beforeEach, vi } from 'vitest';

// P15 — the blocked/revoked-user gate (§0.1). Every portal write action funnels
// through assertActiveAssignment; a blocked or revoked staffer must be denied
// while an active one passes. We mock the session + profile lookup seams.

const getServerSession = vi.fn();
const profileFindUnique = vi.fn();

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: vi.fn() }));
vi.mock('../auth', () => ({ getServerSession: (...a: unknown[]) => getServerSession(...a) }));
vi.mock('@Gezalink/database', () => ({
  AssignmentStatus: { active: 'active', blocked: 'blocked', revoked: 'revoked' },
  prisma: { profile: { findUnique: (...a: unknown[]) => profileFindUnique(...a) } },
}));

import { assertActiveAssignment } from '../session-security';

describe('assertActiveAssignment (blocked-user gate)', () => {
  beforeEach(() => {
    getServerSession.mockReset();
    profileFindUnique.mockReset();
  });

  it('denies an unauthenticated caller', async () => {
    getServerSession.mockResolvedValue({ data: { user: null }, error: null });
    const res = await assertActiveAssignment();
    expect(res.error?.code).toBe('UNAUTHORIZED');
  });

  it('allows an active assignment', async () => {
    getServerSession.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    profileFindUnique.mockResolvedValue({ assignment_status: 'active' });
    const res = await assertActiveAssignment();
    expect(res.error).toBeNull();
    expect(res.data).toBe(true);
  });

  it('blocks a blocked assignment', async () => {
    getServerSession.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    profileFindUnique.mockResolvedValue({ assignment_status: 'blocked' });
    const res = await assertActiveAssignment();
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
  });

  it('blocks a revoked assignment', async () => {
    getServerSession.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    profileFindUnique.mockResolvedValue({ assignment_status: 'revoked' });
    const res = await assertActiveAssignment();
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
  });
});
