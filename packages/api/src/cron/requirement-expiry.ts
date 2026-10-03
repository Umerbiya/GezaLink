import 'server-only';
import { prisma } from '@Gezalink/database';
import { logger } from '../logger';

// ============================================================================
// REQUIREMENT EXPIRY CRON  (workflow rewrite, Phase 2.9)
// ============================================================================
//
// Schedule: hourly. Advisory lock 2013 (recorded in the lock registry comment in
// `apps/api/src/routes/internal/index.ts`).
//
//   active / paused   last_activity_at older than requirement_expiry_days (default 60)
//                     and no open offer or showing                     -> expired
//   new / qualifying  untouched for intake_abandon_days (default 14)  -> expired
//   active / paused   inside the last REQUIREMENT_EXPIRY_WARN_DAYS before that cutoff
//                     -> the advisor gets one `requirement_expiring` notice per
//                        stretch of inactivity (`_warn_expiring_requirements`)
//
// The rule, the in-flight guard and the notification live in the SQL function
// `_expire_stale_requirements`, which moves each row through
// `_transition_requirement` (so the terminal cascade and the audit row are the
// sanctioned ones) in its own sub-transaction: one failing row is reported, never
// fatal to the batch.
// ============================================================================

export const DEFAULT_REQUIREMENT_EXPIRY_DAYS = 60;
export const DEFAULT_INTAKE_ABANDON_DAYS = 14;
export const REQUIREMENT_EXPIRY_WARN_DAYS = 7;

export interface RequirementExpiryResult {
  expired: number;
  expiredActive: number;
  expiredIntake: number;
  errors: number;
  warned: number;
}

export async function runRequirementExpiryCron(): Promise<RequirementExpiryResult> {
  const cfg = await prisma.systemConfiguration.findFirst({
    orderBy: { created_at: 'desc' },
    select: { requirement_expiry_days: true, intake_abandon_days: true },
  });
  const activeDays = cfg?.requirement_expiry_days ?? DEFAULT_REQUIREMENT_EXPIRY_DAYS;
  const abandonDays = cfg?.intake_abandon_days ?? DEFAULT_INTAKE_ABANDON_DAYS;

  const rows = await prisma.$queryRaw<Array<{ requirement_id: string; stage: string; ok: boolean; error: string | null }>>`
    SELECT * FROM public._expire_stale_requirements(${activeDays}::int, ${abandonDays}::int)`;

  const result: RequirementExpiryResult = { expired: 0, expiredActive: 0, expiredIntake: 0, errors: 0, warned: 0 };
  for (const row of rows) {
    if (!row.ok) {
      result.errors += 1;
      logger.error({ action: 'requirementExpiryCron', requirement_id: row.requirement_id, error: row.error });
      continue;
    }
    result.expired += 1;
    if (row.stage === 'active') result.expiredActive += 1;
    else result.expiredIntake += 1;
  }

  // The warning is best-effort: failing to send one must not fail the expiry sweep.
  try {
    const warned = await prisma.$queryRaw<Array<{ requirement_id: string }>>`
      SELECT requirement_id FROM public._warn_expiring_requirements(${activeDays}::int, ${REQUIREMENT_EXPIRY_WARN_DAYS}::int)`;
    result.warned = warned.length;
  } catch (error) {
    result.errors += 1;
    logger.error({ action: 'requirementExpiryCron.warn', error: error instanceof Error ? error.message : String(error) });
  }
  logger.info({ action: 'requirementExpiryCron', ...result });
  return result;
}
