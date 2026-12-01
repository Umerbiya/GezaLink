import { describe, expect, it } from 'vitest';

import { STAFF_ROLES, V1_STAFF_ROLES, V2_ROLES, V2_STATUSES, isStaffRole, toV2Role, toV2Status } from './index';

describe('toV2Role (decision R8)', () => {
  it('maps the three v1 staff roles to the three v2 staff roles', () => {
    expect(toV2Role('super_admin')).toBe('admin');
    expect(toV2Role('city_admin')).toBe('moderator');
    expect(toV2Role('city_finance')).toBe('finance');
  });

  it('maps every other v1 role to user, including the three that lose staff access', () => {
    for (const role of ['subcity_admin', 'intake_agent', 'advisor', 'local_broker', 'tenant']) {
      expect(toV2Role(role), role).toBe('user');
    }
  });

  it('passes a v2 value through, so it keeps working after the Stage 2 enum migration', () => {
    for (const role of V2_ROLES) expect(toV2Role(role), role).toBe(role);
  });

  it('treats an unknown, retired or missing role as a plain user (least privilege)', () => {
    for (const role of ['call_center_agent', 'direct_owner', 'SUPER_ADMIN', ' admin', 'nonsense', '', null, undefined]) {
      expect(toV2Role(role), String(role)).toBe('user');
    }
  });

  it('never maps anything to a staff role that is not on the R8 list', () => {
    const staff = ['super_admin', 'city_admin', 'city_finance', 'admin', 'moderator', 'finance'];
    for (const role of ['subcity_admin', 'intake_agent', 'advisor', 'local_broker', 'tenant', 'call_center_agent', 'user']) {
      expect(staff).not.toContain(role);
      expect(isStaffRole(toV2Role(role)), role).toBe(false);
    }
  });

  it('the v1 staff values are exactly the ones that map to staff roles', () => {
    expect([...V1_STAFF_ROLES].map(toV2Role).sort()).toEqual([...STAFF_ROLES].sort());
  });
});

describe('isStaffRole', () => {
  it('is true for admin, moderator and finance only', () => {
    expect(V2_ROLES.filter(isStaffRole)).toEqual(['admin', 'moderator', 'finance']);
  });
});

describe('toV2Status', () => {
  it('maps the v1 assignment status: blocked is a suspension, revoked is a hard block', () => {
    expect(toV2Status('active')).toBe('active');
    expect(toV2Status('blocked')).toBe('suspended');
    expect(toV2Status('revoked')).toBe('deleted');
  });

  it('a soft-deleted profile is deleted whatever its status says', () => {
    expect(toV2Status('active', new Date())).toBe('deleted');
    expect(toV2Status('active', '2026-12-01T00:00:00Z')).toBe('deleted');
    expect(toV2Status('active', null)).toBe('active');
  });

  it('passes a v2 value through', () => {
    for (const status of V2_STATUSES) expect(toV2Status(status), status).toBe(status);
  });

  it('a missing status is active (a profile row always has one; test doubles may not), an unknown one is suspended', () => {
    expect(toV2Status(undefined)).toBe('active');
    expect(toV2Status(null)).toBe('active');
    expect(toV2Status('something_new')).toBe('suspended');
  });
});
