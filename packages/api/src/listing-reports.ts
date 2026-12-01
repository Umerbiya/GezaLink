'use server';
import { err, appError } from './errors';

import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';
import { toV2Role } from './core/permissions';

/** The v2 roles that triage reports (matrix `report.resolve`). v2 has no geographic scope, so they see every report. */
const REVIEW_ROLES = ['admin', 'moderator'];
const VALID_STATUSES = ['pending', 'reviewed', 'action_taken', 'dismissed'];

export interface ListingReportRow {
  id: string;
  listingId: string;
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
 * List user-filed listing reports for triage, newest first. Admins and moderators see every report: the v2
 * roles carry no geographic scope (R8). A read, so a suspended moderator keeps it (`report.resolve` is the
 * write key).
 */
export async function getListingReports(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !REVIEW_ROLES.includes(toV2Role(actor.role))) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const where: Prisma.ListingReportWhereInput = {};
    if (filters?.status && filters.status !== '__all__') {
      where.status = filters.status as Prisma.EnumListingReportStatusFilter['equals'];
    }

    const reports = await prisma.listingReport.findMany({
      where,
      include: {
        listing: { select: { id: true, title: true, sub_city: { select: { name: true } } } },
      },
      // Pending first (alphabetically 'action_taken' < 'dismissed' < 'pending' < 'reviewed'
      // is NOT the desired order), so sort by created_at and let the UI badge convey status.
      orderBy: { created_at: 'desc' },
    });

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

    return { data: serialized, error: null };
  } catch (e: unknown) {
    console.error('[getListingReports]', e);
    return err('INTERNAL', 'An unexpected error occurred');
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
    if (!VALID_STATUSES.includes(status)) {
      return { data: null, error: appError('VALIDATION_ERROR', `Invalid status '${status}'`) };
    }

    const report = await prisma.listingReport.findUnique({
      where: { id: reportId },
    });
    if (!report) return { data: null, error: appError('NOT_FOUND', 'Report not found') };

    const reviewed = status !== 'pending';
    await prisma.listingReport.update({
      where: { id: reportId },
      data: {
        status: status as Prisma.ListingReportUpdateInput['status'],
        review_note: note?.trim() || null,
        reviewed_by_id: reviewed ? actor.id : null,
        reviewed_at: reviewed ? new Date() : null,
        updated_at: new Date(),
      },
    });

    await prisma.auditLog.create({
      data: {
        // Reuse the generic status_change action (no dedicated enum value needed);
        // entity_type scopes it to listing reports.
        action: 'status_change',
        entity_type: 'listing_report',
        entity_id: reportId,
        actor_id: actor.id,
        note: `Report set to ${status}${note?.trim() ? `. Note: ${note.trim()}` : ''}`,
        new_value: { status, note: note?.trim() || null } as Prisma.InputJsonValue,
      },
    });

    revalidatePath('/admin/listing-reports');
    return { data: { success: true }, error: null };
  } catch (e: unknown) {
    console.error('[updateListingReportStatus]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
