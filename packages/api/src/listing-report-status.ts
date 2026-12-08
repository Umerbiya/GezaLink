/**
 * The write behind `updateListingReportStatus` (dec-8 M5, BUG-005), and the tab tally behind `getListingReports`.
 *
 * Not a `'use server'` module: it takes the client as an argument so a test can run it against a scratch database, and its exports are
 * not Server Actions. The status change and its audit row are one interactive transaction, so a failed audit insert rolls the status
 * back and the caller is told the truth (before M5 the status stayed changed and the caller was told it failed).
 */
import { Prisma, type prisma as PrismaClientInstance } from '@Gezalink/database';

export const REPORT_STATUSES = ['pending', 'reviewed', 'action_taken', 'dismissed'] as const;

export interface ReportStatusChange {
  reportId: string;
  status: string;
  note?: string;
  actorId: string;
}

/** `true` when the report was changed, `false` when there is no such report. Throws (and changes nothing) when the audit row cannot be written. */
export async function applyListingReportStatus(db: Pick<typeof PrismaClientInstance, '$transaction'>, input: ReportStatusChange): Promise<boolean> {
  const { reportId, status, actorId } = input;
  const note = input.note?.trim() || null;
  const reviewed = status !== 'pending';

  return db.$transaction(async (tx) => {
    const report = await tx.listingReport.findUnique({ where: { id: reportId }, select: { id: true } });
    if (!report) return false;

    const now = new Date();
    await tx.listingReport.update({
      where: { id: reportId },
      data: {
        status: status as Prisma.ListingReportUpdateInput['status'],
        review_note: note,
        reviewed_by_id: reviewed ? actorId : null,
        reviewed_at: reviewed ? now : null,
        updated_at: now,
      },
    });

    await tx.auditLog.create({
      data: {
        // Reuse the generic status_change action (no dedicated enum value needed);
        // entity_type scopes it to listing reports.
        action: 'status_change',
        entity_type: 'listing_report',
        entity_id: reportId,
        actor_id: actorId,
        note: `Report set to ${status}${note ? `. Note: ${note}` : ''}`,
        new_value: { status, note } as Prisma.InputJsonValue,
      },
    });
    return true;
  });
}

/** `groupBy status` rows -> the tab counts (`all` is every report), in the shape the portal's `countReports` reads. */
export function tallyReportStatuses(groups: readonly { status: string; count: number }[]): Record<string, number> {
  const out: Record<string, number> = { pending: 0, reviewed: 0, action_taken: 0, dismissed: 0, all: 0 };
  for (const g of groups) {
    if (g.status in out && g.status !== 'all') out[g.status] += g.count;
    out.all += g.count;
  }
  return out;
}
