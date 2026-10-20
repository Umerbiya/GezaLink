/**
 * Requirements waiting for an advisor (Oct-19 plan P3.5, audit B1).
 *
 * `qualifyRequirement` can leave a brief `qualifying` with no advisor (`no_advisor_available`).
 * SQL `_assign_waiting_requirements` is what clears that backlog: oldest first, through the same
 * assign + activate doors a manual qualify uses. This module is the TypeScript door to it and is
 * deliberately NOT a `'use server'` file.
 *
 * Call it when an advisor becomes available (provisioned, unblocked) and from the hourly
 * `advisor-backfill` cron as the safety net. It never throws: a backfill must not fail the
 * provisioning or unblock that triggered it, so a failure is logged and reported as empty.
 */
import { prisma } from '@Gezalink/database';

import type { Db } from './customers';

export interface AssignWaitingResult {
  /** Requirements that were waiting in scope. */
  waiting: number;
  /** Of those, the ones given an advisor and activated. */
  assigned: number;
  /** Rows skipped with the SQL reason (a missing customer name or purpose, say). */
  skipped: { requirement_id: string; reason: string }[];
}

const NOTHING: AssignWaitingResult = { waiting: 0, assigned: 0, skipped: [] };

/** `subCityId` null/absent = every waiting requirement. */
export async function assignWaitingRequirements(
  subCityId?: string | null,
  db: Db = prisma,
): Promise<AssignWaitingResult> {
  try {
    const rows = await db.$queryRaw<{ r: AssignWaitingResult }[]>`
      SELECT public._assign_waiting_requirements(${subCityId ?? null}::uuid) AS r`;
    return rows[0]?.r ?? NOTHING;
  } catch (e) {
    console.error('[assignWaitingRequirements]', e);
    return NOTHING;
  }
}
