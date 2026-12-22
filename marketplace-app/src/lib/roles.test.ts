import { describe, expect, it } from '@jest/globals';
import { isStaffRole } from './roles';

describe('isStaffRole', () => {
  it('is true for the three staff roles', () => {
    for (const role of ['admin', 'moderator', 'finance']) expect(isStaffRole(role)).toBe(true);
  });

  it('is false for a member, an unresolved role and a retired v1 value', () => {
    for (const role of ['user', null, undefined, '', 'local_broker', 'super_admin', 'Admin']) expect(isStaffRole(role)).toBe(false);
  });
});
