import { describe, expect, it } from 'vitest';

import { STAFF_ROLES, V2_ROLES, V2_STATUSES, isStaffRole, parseRole, parseStatus } from './index';

describe('parseRole', () => {
  it('passes every v2 role through', () => {
    for (const role of V2_ROLES) expect(parseRole(role), role).toBe(role);
  });

  it('is null for every v1 role: nothing is mapped any more, so a stale value fails closed', () => {
    for (const role of ['super_admin', 'city_admin', 'city_finance', 'subcity_admin', 'intake_agent', 'advisor', 'local_broker', 'tenant']) {
      expect(parseRole(role), role).toBeNull();
    }
  });

  it('is null for anything else, including near misses and non-strings', () => {
    for (const role of ['call_center_agent', 'SUPER_ADMIN', ' admin', 'Admin', 'nonsense', '', null, undefined, 1, {}]) {
      expect(parseRole(role), String(role)).toBeNull();
    }
  });
});

describe('isStaffRole', () => {
  it('is true for admin, moderator and finance only', () => {
    expect(V2_ROLES.filter((r) => isStaffRole(r))).toEqual(['admin', 'moderator', 'finance']);
    expect([...STAFF_ROLES]).toEqual(['admin', 'moderator', 'finance']);
  });

  it('is false for user, for every v1 role (a v1 staff role is no longer staff) and for junk', () => {
    for (const role of ['user', 'super_admin', 'city_admin', 'city_finance', 'subcity_admin', 'tenant', '', null, undefined, 3]) {
      expect(isStaffRole(role), String(role)).toBe(false);
    }
  });
});

describe('parseStatus', () => {
  it('passes every v2 status through', () => {
    for (const status of V2_STATUSES) expect(parseStatus(status), status).toBe(status);
  });

  it('is null for the v1 assignment values and for junk: nothing is quietly widened or narrowed', () => {
    for (const status of ['blocked', 'revoked', 'something_new', '', null, undefined, 0]) {
      expect(parseStatus(status), String(status)).toBeNull();
    }
  });
});
