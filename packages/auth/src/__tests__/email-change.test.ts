/**
 * R2.5: `verifiedEmailChange` reads what a `/verify-email` request moved from the link's own token, and only when the path, the user id and
 * the new address all agree with the row that was written. Everything else (a name update, a sign-in stamp, a token for somebody else)
 * is null, which is what keeps those updates away from `profiles.email`.
 */
import { describe, expect, it } from 'vitest';

import { isProfileEmailTaken, verifiedEmailChange } from '../index';

const token = (claims: Record<string, unknown>) =>
  `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const ctx = (claims: Record<string, unknown>, path = '/verify-email') => ({ path, query: { token: token(claims) } });
const user = { id: 'u1', email: 'new@example.test' };
const claims = { email: 'old@example.test', updateTo: 'new@example.test', userId: 'u1', requestType: 'change-email-verification' };

describe('verifiedEmailChange', () => {
  it('returns the old and the new address for the verified change of this user', () => {
    expect(verifiedEmailChange(ctx(claims), user)).toEqual({ from: 'old@example.test', to: 'new@example.test' });
  });
  it('is case-insensitive on the addresses', () => {
    expect(verifiedEmailChange(ctx({ ...claims, email: 'OLD@example.test', updateTo: 'New@Example.test' }), user)).toEqual({ from: 'old@example.test', to: 'new@example.test' });
  });
  it.each([
    ['another endpoint', ctx(claims, '/update-user')],
    ['no context (an internal caller)', null],
    ['a token for another user', ctx({ ...claims, userId: 'u2' })],
    ['a token for another new address', ctx({ ...claims, updateTo: 'else@example.test' })],
    ['a plain email verification (no updateTo)', ctx({ email: 'new@example.test', userId: 'u1' })],
    ['a token that is not a token', { path: '/verify-email', query: { token: 'nonsense' } }],
    ['no token', { path: '/verify-email', query: {} }],
  ])('is null for %s', (_name, c) => {
    expect(verifiedEmailChange(c, user)).toBeNull();
  });
});

describe('isProfileEmailTaken', () => {
  it('is true for a unique violation on the email column only', () => {
    expect(isProfileEmailTaken({ code: 'P2002', message: 'Unique constraint failed on the fields: (`email`)', meta: {} })).toBe(true);
    expect(isProfileEmailTaken({ code: 'P2002', message: 'x', meta: { driverAdapterError: { cause: { constraint: { fields: ['email'] } } } } })).toBe(true);
    expect(isProfileEmailTaken({ code: 'P2002', message: 'Unique constraint failed on the fields: (`phone_number`)', meta: {} })).toBe(false);
    expect(isProfileEmailTaken({ code: 'P2003', message: '(`email`)' })).toBe(false);
    expect(isProfileEmailTaken(null)).toBe(false);
  });
});
