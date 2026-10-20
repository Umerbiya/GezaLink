import { assignWaitingRequirements, type AssignWaitingResult } from '../domain/waiting-requirements';

// ============================================================================
// ADVISOR BACKFILL CRON (Oct-19 plan P3.5)
// ============================================================================
//
// Safety net for requirements qualified while no advisor was available. The primary triggers
// are provisioning and unblocking an advisor (role-assignment.ts, users.ts); this hourly pass
// catches everything else (an advisor whose sub-city assignment changed, a failed hook).
//
// Advisory lock ID: 2014   Schedule: hourly ("5 * * * *")

export interface AdvisorBackfillResult extends AssignWaitingResult {
  timestamp: string;
}

export async function processAdvisorBackfillCron(): Promise<AdvisorBackfillResult> {
  const result = await assignWaitingRequirements(null);
  console.log(`[cron/advisor-backfill] waiting=${result.waiting} assigned=${result.assigned} skipped=${result.skipped.length}`);
  return { ...result, timestamp: new Date().toISOString() };
}
