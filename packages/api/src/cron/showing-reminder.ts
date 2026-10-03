import 'server-only';
import { prisma } from '@Gezalink/database';
import { notifyInApp } from '../notifications';
import { logger } from '../logger';

// ============================================================================
// SHOWING REMINDER CRON  (pr-broker Part 12 — Showing Events)
// ============================================================================
//
// "Showing reminder — 1 hour before slot (push)."
//
// Schedule: run every 15 minutes ("*/15 * * * *").
//
// Finds upcoming showings whose scheduled_at falls inside the next hour and that
// haven't been reminded yet, then notifies the assigned rep (in-app + Expo push,
// gated by their 'showings' notification preference). reminder_sent_at is stamped
// so a re-run never double-fires. Best-effort per row: one failure doesn't block
// the rest of the batch.
// ============================================================================

export interface ShowingReminderResult {
  reminded: number;
  errors: number;
}

// Workflow rewrite (Phase 2.9): reads the v2 lifecycle (`status_v2`), where the only
// still-upcoming, actionable state is `confirmed` (a `requested` showing has no time
// yet; `in_progress` has started). The recipient is the showing's EXECUTOR
// (`assigned_rep_id`), who may be a local rep, an advisor or a Premium broker.

export async function runShowingReminderCron(): Promise<ShowingReminderResult> {
  const now = new Date();
  const inOneHour = new Date(now.getTime() + 60 * 60 * 1000);

  let reminded = 0;
  let errors = 0;

  const due = await prisma.showingRequest.findMany({
    where: {
      status_v2: 'confirmed',
      reminder_sent_at: null,
      assigned_rep_id: { not: null },
      scheduled_at: { gt: now, lte: inOneHour },
    },
    select: {
      id: true,
      assigned_rep_id: true,
      scheduled_at: true,
      listing: { select: { title: true } },
    },
  });

  for (const s of due) {
    try {
      const when = s.scheduled_at
        ? s.scheduled_at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
        : 'soon';
      await notifyInApp({
        recipientId: s.assigned_rep_id!,
        template: 'showing_reminder',
        title: 'Showing in 1 Hour',
        body: `Reminder: your showing for "${s.listing?.title ?? 'a property'}" starts at ${when}. Head to the property and Start Showing on arrival.`,
        deepLink: `/showing/${s.id}`,
        entityType: 'showing_request',
        entityId: s.id,
        payload: { showing_id: s.id },
      });
      await prisma.showingRequest.update({
        where: { id: s.id },
        data: { reminder_sent_at: now },
      });
      reminded += 1;
    } catch (e) {
      errors += 1;
      logger.error({ action: 'showingReminderCron', showing_id: s.id, error: String(e) });
    }
  }

  logger.info({ action: 'showingReminderCron', reminded, errors });
  return { reminded, errors };
}
