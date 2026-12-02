import { prisma } from '@Gezalink/database';

// ============================================================================
// BADGE REFRESH CRON  (v2 S3.4, decision D17, spec roles-and-permissions §5)
// ============================================================================
//
// Trust badges are derived on read from `verifications` (revoking one removes the badge in the same transaction), so this job
// has nothing to refresh for them. What it keeps is the one badge that is a measurement: "Responds quickly", cached per lister in
// `profile_activity_stats` and recomputed here from the two thresholds in `system_configuration`
// (`badge_fast_reply_hours`, `badge_fast_reply_min_threads`, D17 rule 4). "Member since" needs nothing (`profiles.created_at`).
//
// A placeholder until messaging lands (S5.1): nothing measures a first-reply time yet, so every lister has zero threads and nobody
// has the badge. `_refresh_profile_activity_stats` already holds the rule, so S5.1 only fills `median_first_reply_minutes` and
// `threads_30d` at its SEAM and this job and the view follow with no other change.
//
// Postgres lock id: 2015
// Schedule: daily at 04:00 UTC  ("0 4 * * *")

export interface BadgeRefreshResult {
  rowsRefreshed: number;
  respondsQuickly: number;
  timestamp: string;
}

export async function processBadgeRefreshCron(
  now: Date = new Date(),
  db: Pick<typeof prisma, '$queryRaw' | 'profileActivityStats'> = prisma,
): Promise<BadgeRefreshResult> {
  const refreshed = await db.$queryRaw<{ n: number }[]>`SELECT public._refresh_profile_activity_stats() AS n`;
  const quick = await db.profileActivityStats.count({ where: { responds_quickly: true } });
  return { rowsRefreshed: Number(refreshed[0]?.n ?? 0), respondsQuickly: quick, timestamp: now.toISOString() };
}
