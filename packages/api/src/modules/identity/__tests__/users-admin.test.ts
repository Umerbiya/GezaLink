/**
 * S6.2: the pure rules of the users and staff consoles, and the matrix cells they stand on (an allow and a deny per role). The database
 * behaviour is `users-admin.db.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { actorFromProfile, can, couldAct, type Action, type ActorRole } from '../../../core/permissions';
import { cleanStaffInvite } from '../staff';
import { cleanUserSearch } from '../users-admin';

const as = (role: ActorRole, status = 'active') => actorFromProfile({ id: `id-${role}`, role, status });

describe('cleanUserSearch', () => {
  it('keeps known filter values and drops the rest, so a stale link never errors', () => {
    expect(cleanUserSearch({ q: '  abel ', role: 'moderator', account_type: 'agency', status: 'suspended', badge: 'verified_owner', plan: 'pro', page: '3' })).toEqual({
      q: 'abel', role: 'moderator', account_type: 'agency', status: 'suspended', badge: 'verified_owner', plan: 'pro', page: 3,
    });
    expect(cleanUserSearch({ role: 'superuser', status: 'banned', account_type: 'x', badge: 'blue', plan: 'Not A Code!', page: '-2' })).toEqual({
      q: null, role: null, account_type: null, status: null, badge: null, plan: null, page: 1,
    });
  });
  it('caps the search text and the page number', () => {
    expect(cleanUserSearch({ q: 'x'.repeat(300) }).q).toHaveLength(100);
    expect(cleanUserSearch({ page: '99999999' }).page).toBe(1);
    expect(cleanUserSearch({ page: 'abc' }).page).toBe(1);
  });
});

describe('cleanStaffInvite', () => {
  const ok = { full_name: ' Abel   Tesfaye ', email: ' Abel@Example.COM ', phone: '0911 000 111', role: 'finance' as const };
  it('trims, lowercases the email and stores the phone in the normalised form', () => {
    expect(cleanStaffInvite(ok)).toEqual({ full_name: 'Abel Tesfaye', email: 'abel@example.com', phone: '+251911000111', role: 'finance' });
    expect(cleanStaffInvite({ ...ok, phone: '' }).phone).toBeNull();
    expect(cleanStaffInvite({ ...ok, phone: null }).phone).toBeNull();
  });
  it.each([
    [{ full_name: 'A' }, 'invalid_name'],
    [{ full_name: 'x'.repeat(121) }, 'invalid_name'],
    [{ email: 'abel' }, 'invalid_email'],
    [{ email: 'a@b' }, 'invalid_email'],
    [{ phone: '123' }, 'invalid_phone'],
    [{ role: 'user' as never }, 'invalid_role'],
    [{ role: 'owner' as never }, 'invalid_role'],
  ])('refuses %j with %s', (patch, code) => {
    expect(() => cleanStaffInvite({ ...ok, ...patch })).toThrow(expect.objectContaining({ code }));
  });
});

describe('the keys the consoles stand on', () => {
  it('audit.read (the staff test of the list and a person’s page): the three staff roles, never a member', () => {
    for (const role of ['admin', 'moderator', 'finance'] as const) expect(couldAct(as(role), 'audit.read'), role).toBe(true);
    expect(couldAct(as('user'), 'audit.read')).toBe(false);
  });
  it('staff.manage (the staff console and removing access): Admin only', () => {
    expect(can(as('admin'), 'staff.manage', { ownerId: 'someone' })).toBe(true);
    for (const role of ['moderator', 'finance', 'user'] as const) expect(can(as(role), 'staff.manage', { ownerId: 'someone' }), role).toBe(false);
    expect(can(as('admin', 'suspended'), 'staff.manage', { ownerId: 'someone' })).toBe(false);
    expect(can(as('admin'), 'staff.manage', { ownerId: 'id-admin' })).toBe(false);
  });
  it.each(['user.suspend', 'user.reinstate'] as Action[])('%s: a Moderator on a plain member, an Admin on anyone, Finance and members never, nobody on themselves', (action) => {
    expect(can(as('moderator'), action, { ownerId: 'x', targetRole: 'user' })).toBe(true);
    expect(can(as('moderator'), action, { ownerId: 'x', targetRole: 'finance' })).toBe(false);
    expect(can(as('admin'), action, { ownerId: 'x', targetRole: 'admin' })).toBe(true);
    expect(can(as('finance'), action, { ownerId: 'x', targetRole: 'user' })).toBe(false);
    expect(can(as('user'), action, { ownerId: 'x', targetRole: 'user' })).toBe(false);
    expect(can(as('moderator'), action, { ownerId: 'id-moderator', targetRole: 'user' })).toBe(false);
    expect(can(as('moderator', 'suspended'), action, { ownerId: 'x', targetRole: 'user' })).toBe(false);
  });
  it('entitlement.grant (the grant on a person’s page): Admin and Finance', () => {
    for (const role of ['admin', 'finance'] as const) expect(can(as(role), 'entitlement.grant', { ownerId: 'x' }), role).toBe(true);
    for (const role of ['moderator', 'user'] as const) expect(can(as(role), 'entitlement.grant', { ownerId: 'x' }), role).toBe(false);
  });
});
