import { describe, expect, it, jest } from '@jest/globals';

jest.mock('better-auth/react', () => ({ createAuthClient: () => ({}) }));
jest.mock('better-auth/client/plugins', () => ({ emailOTPClient: () => ({}), phoneNumberClient: () => ({}) }));
jest.mock('@better-auth/expo/client', () => ({ expoClient: () => ({}) }));
jest.mock('expo-secure-store', () => ({}));


process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:4000';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { sessionTokenFromCookie } = require('@/lib/auth-client') as typeof import('@/lib/auth-client');

describe('sessionTokenFromCookie', () => {
  it('reads the session token and decodes it', () => {
    expect(sessionTokenFromCookie('gezalink.session_data=x; gezalink.session_token=abc.def%2Bghi%3D')).toBe('abc.def+ghi=');
  });
  it('accepts the secure prefix', () => {
    expect(sessionTokenFromCookie('__Secure-gezalink.session_token=t.s')).toBe('t.s');
  });
  it('is null for no cookie or no session token', () => {
    expect(sessionTokenFromCookie('')).toBeNull();
    expect(sessionTokenFromCookie(null)).toBeNull();
    expect(sessionTokenFromCookie('other=1')).toBeNull();
  });
});
