import { describe, expect, it } from 'vitest';
import { MANDATORY_2FA_ROLES, requiresSecondFactor } from '../two-factor-policy';

describe('requiresSecondFactor', () => {
  it('is mandatory for super_admin, city_admin and city_finance whatever the flag says', () => {
    for (const role of ['super_admin', 'city_admin', 'city_finance']) {
      expect(requiresSecondFactor(role, {})).toBe(true);
      expect(requiresSecondFactor(role, { REQUIRE_2FA: 'false' })).toBe(true);
    }
    expect(MANDATORY_2FA_ROLES.size).toBe(3);
  });

  it('leaves other staff on the REQUIRE_2FA flag', () => {
    for (const role of ['subcity_admin', 'intake_agent', 'advisor']) {
      expect(requiresSecondFactor(role, {})).toBe(false);
      expect(requiresSecondFactor(role, { REQUIRE_2FA: 'true' })).toBe(true);
    }
  });

  it('never applies to marketplace roles', () => {
    for (const role of ['tenant', 'local_broker', null, undefined]) {
      expect(requiresSecondFactor(role, { REQUIRE_2FA: 'true' })).toBe(false);
    }
  });
});
