import { prisma } from '@Gezalink/database';

import { EVIDENCE_RETENTION_DAYS } from '../modules/identity/rules';
import { isDocsBucketConfigured, removeR2Objects } from '../storage/r2';

/** Everything the job touches, injectable so a test can run it inside a rolled-back transaction with a fake bucket. */
export interface VerificationExpiryDeps {
  db: Pick<typeof prisma, '$queryRaw' | 'verification'>;
  docsConfigured: () => boolean;
  /** Deletes objects from the private bucket; throws when it cannot. */
  removeObjects: (keys: string[]) => Promise<void>;
}

const defaultDeps: VerificationExpiryDeps = {
  db: prisma,
  docsConfigured: isDocsBucketConfigured,
  removeObjects: (keys) => removeR2Objects(keys, 'docs'),
};

// ============================================================================
// VERIFICATION EXPIRY CRON  (v2 S3.4, spec listing-lifecycle §3)
// ============================================================================
//
// Four jobs on `verifications`, each one a statement the database does atomically:
//
//   1. remind    An approved identity check or business licence whose end date is 30 or 7 days away tells its owner once
//                (`verification.expiring`), T-30d and T-7d. `reminded_30d_at` / `reminded_7d_at` make each fire once, and a row
//                first seen inside the last week gets only the T-7d notice.
//   2. expire    An approved row whose end date has passed is revoked with reason `expired` (`_expire_verifications`), audited
//                and told to its owner (`verification.expired`). The badge itself stopped counting on the end date, because
//                `_profile_trust_badges` ignores an expired row, so this only makes the history say so.
//   3. purge     The private-bucket evidence of a row rejected or revoked more than `EVIDENCE_RETENTION_DAYS` (90) ago is deleted
//                from R2 and `evidence_keys` is cleared. Approved evidence is kept while the account exists (spec §3). Deletion
//                is checked: a row is cleared only after the objects are gone, so a failed delete is retried tomorrow and
//                a missing private bucket changes nothing.
//
// The reminders and the expiry run before the purge so a row revoked today is not purged today.
//
// Postgres lock id: 2016
// Schedule: daily at 03:00 UTC  ("0 3 * * *")

export interface VerificationExpiryResult {
  remindedThirtyDays: number;
  remindedSevenDays: number;
  expired: number;
  purged: number;
  purgeSkipped: string | null;
  timestamp: string;
}

const PURGE_BATCH = 200;

export async function processVerificationExpiryCron(
  now: Date = new Date(),
  { db, docsConfigured, removeObjects }: VerificationExpiryDeps = defaultDeps,
): Promise<VerificationExpiryResult> {
  const reminded = await db.$queryRaw<{ r: { t30: number; t7: number } }[]>`SELECT public._remind_verification_expiry() AS r`;
  const expired = await db.$queryRaw<{ n: number }[]>`SELECT public._expire_verifications() AS n`;

  let purged = 0;
  let purgeSkipped: string | null = null;
  if (!docsConfigured()) {
    purgeSkipped = 'private bucket not configured';
  } else {
    const cutoff = new Date(now.getTime() - EVIDENCE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    // The decision date: when a moderator rejected or revoked it, when the system revoked it, or the last touch as a floor.
    const due = await db.verification.findMany({
      where: {
        status: { in: ['rejected', 'revoked'] },
        evidence_purged_at: null,
        NOT: { evidence_keys: { isEmpty: true } },
        OR: [
          { status: 'revoked', revoked_at: { lt: cutoff } },
          { status: 'revoked', revoked_at: null, updated_at: { lt: cutoff } },
          { status: 'rejected', reviewed_at: { lt: cutoff } },
          { status: 'rejected', reviewed_at: null, updated_at: { lt: cutoff } },
        ],
      },
      select: { id: true, evidence_keys: true },
      orderBy: { updated_at: 'asc' },
      take: PURGE_BATCH,
    });
    for (const row of due) {
      try {
        await removeObjects(row.evidence_keys);
      } catch (e) {
        console.error('[verification-expiry] could not delete evidence', row.id, e);
        continue;
      }
      await db.verification.update({ where: { id: row.id }, data: { evidence_keys: [], evidence_purged_at: now } });
      purged += 1;
    }
  }

  return {
    remindedThirtyDays: reminded[0]?.r.t30 ?? 0,
    remindedSevenDays: reminded[0]?.r.t7 ?? 0,
    expired: Number(expired[0]?.n ?? 0),
    purged,
    purgeSkipped,
    timestamp: now.toISOString(),
  };
}
