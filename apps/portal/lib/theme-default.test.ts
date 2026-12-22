import { describe, expect, it } from 'vitest';
import { defaultThemeFor } from './theme-default';

describe('defaultThemeFor', () => {
  it('is light on the public marketplace', () => {
    for (const path of ['/en', '/am', '/en/listings/abc', '/en/administrator-apartments', '/', null]) {
      expect(defaultThemeFor(path)).toBe('light');
    }
  });

  it('follows the system on the staff console and staff sign-in', () => {
    for (const path of ['/en/admin', '/am/admin/users', '/en/auth/login', '/admin']) {
      expect(defaultThemeFor(path)).toBe('system');
    }
  });
});
