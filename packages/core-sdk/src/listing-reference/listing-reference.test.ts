import { describe, expect, it } from 'vitest';

import { parseListingReference } from './index';

describe('parseListingReference', () => {
  it.each([
    ['GZ-2026-000125', 'GZ-2026-000125'],
    ['  gz-2026-125 ', 'GZ-2026-000125'],
    ['GZ2026000125', 'GZ-2026-000125'],
    ['#GZ 2026 000125', 'GZ-2026-000125'],
    ['gz–2026–000125', 'GZ-2026-000125'],
    ['GZ-2027-1234567', 'GZ-2027-1234567'],
  ])('reads %j', (input, want) => expect(parseListingReference(input)).toBe(want));

  it.each(['', 'bole', '000125', 'GZ-2026', 'GZ-2026-0', 'GZ-INV-2026-000001', 'flat GZ-2026-000125', null, undefined])(
    'refuses %j',
    (input) => expect(parseListingReference(input)).toBeNull(),
  );
});
