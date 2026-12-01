import { describe, expect, it } from 'vitest';
import { MANDATORY_2FA_ROLES, requiresSecondFactor } from '../two-factor-policy';

describe('requiresSecondFactor (v2 roles, S1.6)', () => {
  it('is mandatory for admin, finance and moderator', () => {
    for (const role of ['admin', 'finance', 'moderator']) expect(requiresSecondFactor(role), role).toBe(true);
    expect([...MANDATORY_2FA_ROLES].sort()).toEqual(['admin', 'finance', 'moderator']);
  });

  it('applies to the v1 enum values that map to those roles, so it holds before the Stage 2 migration', () => {
    expect(requiresSecondFactor('super_admin')).toBe(true); // admin
    expect(requiresSecondFactor('city_finance')).toBe(true); // finance
    expect(requiresSecondFactor('city_admin')).toBe(true); // moderator
  });

  it('is not an opt-in: REQUIRE_2FA does not exist any more, and nothing but the role decides', () => {
    expect(requiresSecondFactor.length).toBe(1);
  });

  it('never applies to a plain user, which includes the v1 roles that lost staff access (R8)', () => {
    for (const role of ['user', 'tenant', 'local_broker', 'subcity_admin', 'intake_agent', 'advisor', 'call_center_agent', 'nonsense', '', null, undefined]) {
      expect(requiresSecondFactor(role), String(role)).toBe(false);
    }
  });
});
