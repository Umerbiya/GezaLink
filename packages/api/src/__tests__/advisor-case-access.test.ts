import { describe, it, expect, beforeEach, vi } from 'vitest';

// ensureCaseAccess (Phase 2 of docs/advisor/sep_25_implementationplan.md,
// §2.3 step 1) is the single guard every mutating action in availability.ts,
// getLeadForQualification, and (indirectly) callbacks.ts now routes through.
// These pin its three branches: super_admin and call_center_agent are
// admitted unconditionally (byte-for-byte the old ensureCallCenter() rule —
// no DB lookup, no city predicate), and an advisor is admitted ONLY for a
// lead they own — never for someone else's case, never for an unknown lead.

const getMyProfile = vi.fn();
const leadFindUnique = vi.fn();

vi.mock('../profile', () => ({ getMyProfile: (...a: unknown[]) => getMyProfile(...a) }));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    lead: { findUnique: (...a: unknown[]) => leadFindUnique(...a) },
  },
}));

import { ensureCaseAccess } from '../advisor-ownership';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ensureCaseAccess', () => {
  it('admits super_admin without touching the lead table', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'admin-1', role: 'super_admin' } });
    const actor = await ensureCaseAccess('lead-1');
    expect(actor).toEqual({ id: 'admin-1', role: 'super_admin' });
    expect(leadFindUnique).not.toHaveBeenCalled();
  });

  it('admits call_center_agent without touching the lead table (unchanged rule)', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'agent-1', role: 'call_center_agent' } });
    const actor = await ensureCaseAccess('lead-1');
    expect(actor).toEqual({ id: 'agent-1', role: 'call_center_agent' });
    expect(leadFindUnique).not.toHaveBeenCalled();
  });

  it('admits the advisor who owns the lead', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'adv-1', role: 'advisor' } });
    leadFindUnique.mockResolvedValue({ owning_advisor_id: 'adv-1' });
    const actor = await ensureCaseAccess('lead-1');
    expect(actor).toEqual({ id: 'adv-1', role: 'advisor' });
  });

  it('denies an advisor who does not own the lead', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'adv-1', role: 'advisor' } });
    leadFindUnique.mockResolvedValue({ owning_advisor_id: 'someone-else' });
    const actor = await ensureCaseAccess('lead-1');
    expect(actor).toBeNull();
  });

  it('denies an advisor when the lead has no owner yet', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'adv-1', role: 'advisor' } });
    leadFindUnique.mockResolvedValue({ owning_advisor_id: null });
    const actor = await ensureCaseAccess('lead-1');
    expect(actor).toBeNull();
  });

  it('denies an advisor when the lead does not exist', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'adv-1', role: 'advisor' } });
    leadFindUnique.mockResolvedValue(null);
    const actor = await ensureCaseAccess('lead-1');
    expect(actor).toBeNull();
  });

  it('denies every other role outright, before any lead lookup', async () => {
    getMyProfile.mockResolvedValue({ data: { id: 'sc-1', role: 'subcity_admin' } });
    const actor = await ensureCaseAccess('lead-1');
    expect(actor).toBeNull();
    expect(leadFindUnique).not.toHaveBeenCalled();
  });

  it('denies when signed out', async () => {
    getMyProfile.mockResolvedValue({ data: null });
    const actor = await ensureCaseAccess('lead-1');
    expect(actor).toBeNull();
  });
});
