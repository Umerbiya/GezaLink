import { parseRejection as service } from '@Gezalink/api/modules/listings';
import { describe, expect, it } from 'vitest';

import { parseRejection } from './rejection';

describe('parseRejection', () => {
  it.each([null, undefined, '', 'poor_photos', 'poor_photos: blurry: very', 'other: see the note'])('agrees with the service on %j', (v) => {
    expect(parseRejection(v)).toEqual(service(v));
  });
});
