'use server';

/**
 * "Report this listing" from the web (Oct-19 plan P3.7, audit §2.2).
 *
 * The button used to record intent in component state and claim success. This is the real
 * endpoint: it calls the same `report_listing` RPC marketplace-app uses, so a web report lands in
 * the same `listing_reports` queue (`/admin/moderation/reports`) with the same reason keys.
 *
 * - Guests may report (the RPC stores `reporter_id = NULL`); they are rate-limited by IP, a
 *   signed-in reporter by user id: 5 per hour either way.
 * - Idempotent for a signed-in reporter: a second report on a listing they already have a
 *   PENDING report on returns the existing one instead of stacking duplicates for the moderators.
 *   A guest has no identity to dedupe on; the rate limit is their bound.
 */
import { z } from 'zod';
import { prisma } from '@Gezalink/database';
import { hasOversizedArray } from '@Gezalink/core-sdk/input-size';

import { getServerSession } from '../auth';
import { err, ok, type ServerActionResult } from '../errors';
import { callRpc } from '../rpc';
import { checkRateLimit, getListingReportLimit } from './rate-limit';

/** The mobile report sheet's keys (`marketplace-app/src/components/report-sheet.tsx`). Keep in step. */
// Not exported: a 'use server' module may only export async functions.
const LISTING_REPORT_REASONS = [
  'inaccurate_details',
  'already_unavailable',
  'suspected_fraud',
  'wrong_price',
  'wrong_location',
  'duplicate',
  'offensive_content',
  'other',
] as const;

const InputSchema = z.object({
  listingId: z.string().uuid(),
  reasons: z.array(z.enum(LISTING_REPORT_REASONS)).max(LISTING_REPORT_REASONS.length),
  note: z.string().trim().max(1000).optional(),
});
// permissions: n/a — open to guests by design (anyone may report a listing); rate limited and de-duplicated per reporter, and written through the report_listing RPC
export async function reportListing(input: {
  listingId: string;
  reasons: string[];
  note?: string;
}): Promise<ServerActionResult<{ id: string; duplicate: boolean }>> {
  if (hasOversizedArray(input)) return err('VALIDATION_ERROR', 'Choose what is wrong with this listing.');
  const parsed = InputSchema.safeParse({ ...input, reasons: [...new Set(input.reasons)] });
  if (!parsed.success) return err('VALIDATION_ERROR', 'Choose what is wrong with this listing.');
  const { listingId, reasons, note } = parsed.data;
  if (reasons.length === 0 && !note) return err('VALIDATION_ERROR', 'Choose what is wrong with this listing.');

  try {
    const { data: session } = await getServerSession();
    const userId = session?.user?.id ?? null;

    try {
      await checkRateLimit(getListingReportLimit(), userId ?? undefined);
    } catch {
      return err('RATE_LIMITED', 'You have sent a lot of reports. Please try again later.');
    }

    if (userId) {
      const existing = await prisma.listingReport.findFirst({
        where: { listing_id: listingId, reporter_id: userId, status: 'pending' },
        select: { id: true },
      });
      if (existing) return ok({ id: existing.id, duplicate: true });
    }

    const { data, error } = await callRpc<string>(
      'report_listing',
      [
        { value: listingId, cast: 'uuid' },
        { value: reasons, cast: 'text[]' },
        { value: note ?? null, cast: 'text' },
      ],
      { allowAnonymous: true },
    );
    if (error || !data) {
      if (error?.message === 'not_found') return err('NOT_FOUND', 'This listing is no longer available.');
      if (error?.message === 'empty_report') return err('VALIDATION_ERROR', 'Choose what is wrong with this listing.');
      // S7.1: the RPC refuses the listing's own lister and staff (the seeker cell of listing.report) and a suspended account
      if (error?.message === 'forbidden') return err('FORBIDDEN', 'You cannot report this listing.');
      if (error?.message === 'account_suspended') return err('FORBIDDEN', 'Your account is suspended.');
      console.error('[reportListing] report_listing failed:', error);
      return err('INTERNAL', 'Could not send your report. Please try again.');
    }
    return ok({ id: data, duplicate: false });
  } catch (e) {
    console.error('[reportListing]', e);
    return err('INTERNAL', 'Could not send your report. Please try again.');
  }
}
