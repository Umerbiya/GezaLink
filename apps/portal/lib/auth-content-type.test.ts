import { describe, expect, it } from 'vitest';
import { authContentTypeAllowed } from '@Gezalink/api/auth-limits';

/** The limiter reads JSON only, so a body it cannot read must not reach Better Auth (audit 2026-12-22). */
describe('auth POST content types', () => {
  it('refuses a form body, which would skip the per-account limit', () => {
    for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain', null]) {
      expect(authContentTypeAllowed('/sign-in/email', type, true)).toBe(false);
    }
    expect(authContentTypeAllowed('/sign-in/email', 'text/plain; application/json', true)).toBe(false);
  });

  it('allows JSON, a POST with no body, and the provider callback', () => {
    expect(authContentTypeAllowed('/sign-in/email', 'application/json; charset=utf-8', true)).toBe(true);
    expect(authContentTypeAllowed('/sign-out', null, false)).toBe(true);
    expect(authContentTypeAllowed('/callback/google', 'application/x-www-form-urlencoded', true)).toBe(true);
  });
});
