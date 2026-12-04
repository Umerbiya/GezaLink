'use server';

import { LISTING_EVENT_LIMITS } from '@Gezalink/core-sdk/contact';

import { getServerSession } from '../auth';
import { domainFailure } from '../core/errors';
import { appError, type ServerActionResult } from '../errors';
import { recordListingEvents as recordEvents, type ListingEventInput } from '../modules/engagement/analytics';
import { withUser } from '../rpc-core';
import { checkRateLimit, getListingEventsLimit } from './rate-limit';

/**
 * The portal's impression and detail-view beacon (S5.4, spec engagement §6): a guest or a member reports up to 50 events at a time. The
 * Expo app reports the same events through `POST /v1/listing-events`. The SQL function behind it ignores the lister's own events, a listing
 * nobody can see and a forged `premium` / `featured` source, so this has nothing to authorize beyond a rate limit.
 */
// permissions: n/a — appends anonymous counters for the public marketplace (guests included); the SQL function filters, and a per-identity rate limit bounds it.
export async function recordListingEvents(events: ListingEventInput[]): Promise<ServerActionResult<{ recorded: number }>> {
  if (!Array.isArray(events) || events.length === 0 || events.length > LISTING_EVENT_LIMITS.maxBatch) {
    return { data: null, error: appError('VALIDATION_ERROR', 'Send between 1 and 50 events.') };
  }
  try {
    const {
      data: { user },
    } = await getServerSession();
    try {
      await checkRateLimit(getListingEventsLimit(), user?.id);
    } catch {
      return { data: null, error: appError('RATE_LIMITED', 'Too many requests.') };
    }
    const data = await withUser(user ? { id: user.id, email: user.email } : null, (tx) => recordEvents(tx, events));
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, 'recordListingEvents');
  }
}
