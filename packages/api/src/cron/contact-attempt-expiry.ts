import 'server-only';
import { prisma } from '@Gezalink/database';

// ============================================================================
// CONTACT ATTEMPT EXPIRY CRON  (pr.web-portal §4.1)
// ============================================================================
//
// Schedule: run every 5 minutes.
//
// Sweeps PENDING ContactAttempts whose expires_at has passed and marks them
// `expired`, so the Call Center queue only ever shows live requests. Attempts
// are retained (not deleted) so the leakage-analytics reports can still see them.
// ============================================================================

export interface ContactAttemptExpiryResult {
  expired: number;
}

export async function runContactAttemptExpiryCron(): Promise<ContactAttemptExpiryResult> {
  const res = await prisma.contactAttempt.updateMany({
    where: { status: 'pending', expires_at: { lte: new Date() } },
    data: { status: 'expired' },
  });
  return { expired: res.count };
}
