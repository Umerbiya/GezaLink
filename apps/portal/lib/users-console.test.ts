import { describe, expect, it } from 'vitest';

import {
  auditDetail,
  auditLabel,
  firstParam,
  hasFilters,
  inviteState,
  usersErrorText,
  usersHref,
} from './users-console';

describe('usersHref', () => {
  it('keeps only the filters that hold a value, and the page past the first', () => {
    expect(usersHref({})).toBe('/admin/users');
    expect(usersHref({ q: 'abel', role: '', status: 'suspended' })).toBe('/admin/users?q=abel&status=suspended');
    expect(usersHref({ role: 'staff' }, 3)).toBe('/admin/users?role=staff&page=3');
    expect(usersHref({ q: 'a b&c' })).toBe('/admin/users?q=a+b%26c');
  });
  it('says whether any filter is set', () => {
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ q: '' })).toBe(false);
    expect(hasFilters({ plan: 'none' })).toBe(true);
  });
  it('takes the first of a repeated param', () => {
    expect(firstParam(['a', 'b'])).toBe('a');
    expect(firstParam('a')).toBe('a');
    expect(firstParam(undefined)).toBeUndefined();
  });
});

describe('the audit trail words', () => {
  it('names the actions the doors write, and makes a readable label of any other', () => {
    expect(auditLabel('user_suspended')).toBe('Account suspended');
    expect(auditLabel('staff_role_revoked')).toBe('Staff role revoked');
    expect(auditLabel('something_new_happened')).toBe('Something new happened');
  });
  it('prefers the note, then the reason, the role or the status of the new value', () => {
    expect(auditDetail({ note: 'Account suspended: scam', new_value: { reason: 'x' } })).toBe('Account suspended: scam');
    expect(auditDetail({ note: null, new_value: { reason: 'scam' } })).toBe('scam');
    expect(auditDetail({ note: null, new_value: { role: 'finance' } })).toBe('Role: finance');
    expect(auditDetail({ note: null, new_value: { status: 'active' } })).toBe('Status: active');
    expect(auditDetail({ note: null, new_value: null })).toBe('');
  });
});

describe('usersErrorText', () => {
  it('answers every refusal of the doors in a sentence, by the message first and the code second', () => {
    for (const message of [
      'reason_required', 'invalid_status', 'non_staff_target', 'cannot_change_own_access', 'user_not_found', 'staff_owns_listings',
      'last_admin', 'no_change', 'email_in_use', 'phone_in_use', 'invalid_email', 'invalid_name', 'invalid_phone', 'invalid_role',
    ]) {
      const text = usersErrorText({ code: 'CONFLICT', message });
      expect(text, message).not.toBe('The change could not be saved. Try again.');
      expect(text).not.toMatch(/_/);
    }
    expect(usersErrorText({ code: 'FORBIDDEN', message: 'forbidden' })).toBe('Your role cannot do this.');
    expect(usersErrorText({ code: 'REAUTH_REQUIRED', message: 'Please re-enter your password to continue.' })).toBe('Confirm your password to continue.');
    expect(usersErrorText({ code: 'INTERNAL', message: 'x' })).toBe('The change could not be saved. Try again.');
    expect(usersErrorText(null)).toBe('The change could not be saved. Try again.');
  });
});

describe('inviteState', () => {
  it('is pending until the first sign-in, and a suspended account is not shown as pending', () => {
    expect(inviteState({ invited: true, status: 'active' })).toBe('pending');
    expect(inviteState({ invited: false, status: 'active' })).toBe('active');
    expect(inviteState({ invited: true, status: 'suspended' })).toBe('suspended');
  });
});
