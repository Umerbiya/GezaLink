import { AGENCY_LANGUAGES as SERVICE_LANGUAGES, isValidSlug as serviceValid, slugify as serviceSlugify } from '@Gezalink/api/modules/identity';
import { describe, expect, it } from 'vitest';

import { AGENCY_LANGUAGES, isValidSlug, slugify } from './agency';

describe('agency rules', () => {
  it('agree with the service', () => {
    expect([...AGENCY_LANGUAGES]).toEqual([...SERVICE_LANGUAGES]);
    for (const name of ['Habesha Homes & Real Estate PLC', '  Café Bole  ', 'ሀበሻ ቤቶች', 'a', 'x'.repeat(100), '--A--B--']) {
      expect(slugify(name), name).toBe(serviceSlugify(name));
    }
    for (const slug of ['ab', 'abc', 'a-b-c', 'A-b', 'a--b', '-a', 'x'.repeat(61)]) expect(isValidSlug(slug), slug).toBe(serviceValid(slug));
  });
});
