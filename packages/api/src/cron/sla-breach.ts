import 'server-only';
import { prisma } from '@kiraylink/database';
import { logger } from '../logger';

// ============================================================================
// SLA BREACH CRON  (§2.6.4, §3 — Lead Capture Anti-Leak Protocol)
// ============================================================================
//
// Schedule: run every 5 minutes.
//
// Finds leads where:
//   - sla_due_at has passed
//   - sla_breached = false (not yet flagged)
//
// On each match:
//   - Sets sla_breached = true
//   - Sets escalated_at = NOW()
//
// These fields surface "SLA Breached" and escalation timestamps in:
//   - SubCity Admin dashboard (LeadsTable.tsx — isBreached flag)
//   - City Admin dashboard (scoped to their city's subcities)
//
// Failure is non-fatal per lead — errors are logged but processing continues
// for the remaining batch so one bad row doesn't block all escalations.
// ============================================================================

export interface SlaBreachResult {
  processed: number;
  errors: number;
}

export async function runSlaBreachCron(): Promise<SlaBreachResult> {
  const now = new Date();

  let processed = 0;
  let errors = 0;

  try {
    // Batch-update all overdue, un-breached leads atomically.
    // Using updateMany for efficiency — no row-by-row loop needed since
    // both fields are set to the same values for all matches.
    const result = await prisma.lead.updateMany({
      where: {
        sla_due_at: { lte: now },
        sla_breached: false,
        // Only target active (non-archived, non-converted) leads.
        // Converted/archived leads are closed pipeline — no point escalating.
        status: { notIn: ['converted', 'archived'] },
      },
      data: {
        sla_breached: true,
        escalated_at: now,
      },
    });

    processed = result.count;

    logger.info({
      action: 'slaBreachCron',
      breached_count: processed,
      run_at: now.toISOString(),
    });
  } catch (err: any) {
    errors++;
    logger.error({
      action: 'slaBreachCron',
      error_type: err.name,
      stack_truncated: err.stack?.slice(0, 500),
    });
  }

  return { processed, errors };
}
