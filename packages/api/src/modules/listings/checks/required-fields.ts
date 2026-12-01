/**
 * Check `required_fields` (spec §2): title, price, type, purpose, sub-city, at least 3 photos, a description of at least 80
 * characters. `fail` blocks the submission on the server (the door raises `incomplete_listing` from the same rule) and the
 * wizard blocks it on the client.
 *
 * The rule itself is `missingForSubmit` in `../rules.ts`, which the door already runs before it moves the status; this file
 * adds the three fields that cannot be empty in the database (type, purpose, sub-city) so a revision overlay is covered too.
 */

import { missingForSubmit } from '../rules';
import type { CheckOutcome, ListingSnapshot, PhotoFact } from './types';

export function checkRequiredFields(listing: ListingSnapshot, photos: readonly PhotoFact[]): CheckOutcome {
  const missing: string[] = missingForSubmit({
    title: listing.title,
    price: listing.price,
    description: listing.description,
    photoCount: photos.length,
  });
  if (!listing.property_type) missing.push('property_type');
  if (!listing.purpose) missing.push('purpose');
  if (!listing.sub_city_id) missing.push('sub_city_id');
  return missing.length > 0 ? { status: 'fail', details: { missing } } : { status: 'pass', details: {} };
}
