'use server';
import { err, appError } from './errors';

import { prisma, Prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';
import { blockedWriteError } from './write-guard';
import { authorizeCould, authorizeFor } from './domain/authorize';
import { applyListingReportStatus, REPORT_STATUSES, tallyReportStatuses } from './listing-report-status';

const LISTING_REPORTS_PAGE_SIZE = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ListingReportRow {
  id: string;
  listingId: string;
  listingReference: string;
  listingTitle: string;
  subcityName: string;
  reporterName: string;
  reasons: string[];
  note: string | null;
  status: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

/**
 * List user-filed listing reports for triage, newest first, one cursor page at a time (50 a page). Admins and
 * moderators see every report: the v2 roles carry no geographic scope (R8). The tab counts are a grouped count over the whole table,
 * not a tally of the loaded page.
 *
 * Authorization is the matrix. `report.resolve` is a write key, which a suspended moderator loses, but this is a read and a suspended
 * moderator keeps reads, so it asks `conversation.read_reported`: the one `read` key whose audience is exactly Admin and Moderator
 * (Finance and every user column are denied). No new key; see `docs/dec_8/deviations.md` (M5).
 */
export async function getListingReports(filters?: { status?: string; cursor?: string; pageSize?: number }) {
  try {
    const auth = await authorizeCould('conversation.read_reported');
    if (auth.error) return { data: null, nextCursor: null, counts: null, error: auth.error };

    const pageSize = Math.min(Math.max(filters?.pageSize ?? LISTING_REPORTS_PAGE_SIZE, 1), 200);
    const where: Prisma.ListingReportWhereInput = {};
    if (filters?.status && filters.status !== '__all__' && filters.status !== 'all') {
      if (!(REPORT_STATUSES as readonly string[]).includes(filters.status)) {
        return { data: null, nextCursor: null, counts: null, error: appError('VALIDATION_ERROR', `Invalid status '${filters.status}'`) };
      }
      where.status = filters.status as Prisma.EnumListingReportStatusFilter['equals'];
    }
    if (filters?.cursor && !UUID.test(filters.cursor)) {
      return { data: null, nextCursor: null, counts: null, error: appError('VALIDATION_ERROR', 'Invalid cursor') };
    }

    const [page, groups] = await Promise.all([
      prisma.listingReport.findMany({
        where,
        include: {
          listing: { select: { id: true, reference_number: true, title: true, sub_city: { select: { name: true } } } },
        },
        // One more than a page, to know whether there is a next one without a trailing empty page.
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take: pageSize + 1,
        ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
      }),
      prisma.listingReport.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const reports = page.slice(0, pageSize);
    const nextCursor = page.length > pageSize ? reports[reports.length - 1].id : null;

    // reporter_id is a bare uuid (no relation), so resolve names in one batch.
    const reporterIds = Array.from(
      new Set(reports.map((r) => r.reporter_id).filter(Boolean)),
    ) as string[];
    const reporters = reporterIds.length
      ? await prisma.profile.findMany({
          where: { id: { in: reporterIds } },
          select: { id: true, full_name: true },
        })
      : [];
    const reporterMap = Object.fromEntries(reporters.map((p) => [p.id, p.full_name]));

    const serialized: ListingReportRow[] = reports.map((r) => ({
      id: r.id,
      listingId: r.listing_id,
      listingReference: r.listing.reference_number,
      listingTitle: r.listing.title,
      subcityName: r.listing.sub_city?.name ?? '',
      reporterName: r.reporter_id ? reporterMap[r.reporter_id] ?? 'Unknown' : 'Anonymous',
      reasons: r.reasons,
      note: r.note,
      status: r.status,
      reviewNote: r.review_note,
      reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
      createdAt: r.created_at.toISOString(),
    }));

    const counts = tallyReportStatuses(groups.map((g) => ({ status: g.status, count: g._count._all })));
    return { data: serialized, nextCursor, counts, error: null };
  } catch (e: unknown) {
    console.error('[getListingReports]', e);
    return { nextCursor: null, counts: null, ...err('INTERNAL', 'An unexpected error occurred') };
  }
}

/** Triage a report: set its status (+ optional review note). `report.resolve`: moderator or admin. */
export async function updateListingReportStatus(reportId: string, status: string, note?: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('report.resolve');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;
    if (!(REPORT_STATUSES as readonly string[]).includes(status)) {
      return { data: null, error: appError('VALIDATION_ERROR', `Invalid status '${status}'`) };
    }

    const found = await applyListingReportStatus(prisma, { reportId, status, note, actorId: actor.id });
    if (!found) return { data: null, error: appError('NOT_FOUND', 'Report not found') };

    revalidatePath('/admin/moderation/reports');
    return { data: { success: true }, error: null };
  } catch (e: unknown) {
    console.error('[updateListingReportStatus]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
