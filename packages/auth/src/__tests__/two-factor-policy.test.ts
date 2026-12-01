import { describe, expect, it } from 'vitest';
import { MANDATORY_2FA_ROLES, requiresSecondFactor } from '../two-factor-policy';

describe('requiresSecondFactor (v2 roles, S1.6)', () => {
  it('is mandatory for admin, finance and moderator', () => {
    for (const role of ['admin', 'finance', 'moderator']) expect(requiresSecondFactor(role), role).toBe(true);
    expect([...MANDATORY_2FA_ROLES].sort()).toEqual(['admin', 'finance', 'moderator']);
  });

  it('does not map the v1 values: after the S2.3 migration profiles.role is v2, and a v1 string is just not staff', () => {
    for (const role of ['super_admin', 'city_finance', 'city_admin']) expect(requiresSecondFactor(role), role).toBe(false);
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
