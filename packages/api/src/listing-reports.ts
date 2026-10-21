'use server';
import { err, appError } from './errors';

import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';

const REVIEW_ROLES = ['super_admin', 'city_admin', 'subcity_admin'];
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
 * List tenant-filed listing reports for triage. Scoped by geography: city admins
 * see their city's sub-cities, sub-city admins see their own sub-city, super
 * admins see everything. Pending reports sort first.
 */
export async function getListingReports(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !REVIEW_ROLES.includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const where: Prisma.ListingReportWhereInput = {};
    if (filters?.status && filters.status !== '__all__') {
      where.status = filters.status as Prisma.EnumListingReportStatusFilter['equals'];
    }

    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      const subcities = cityAdmin
        ? await prisma.subCity.findMany({
            where: { city_id: cityAdmin.assigned_city_id },
            select: { id: true },
          })
        : [];
      where.listing = { sub_city_id: { in: subcities.map((s) => s.id) } };
    } else if (actor.role === 'subcity_admin') {
      const subcityAdmin = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      where.listing = {
        sub_city_id: subcityAdmin?.assigned_sub_city_id ?? '00000000-0000-0000-0000-000000000000',
      };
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

/** Triage a report: set its status (+ optional review note), scoped by geography. */
export async function updateListingReportStatus(reportId: string, status: string, note?: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('listing_report.review');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;
    if (!VALID_STATUSES.includes(status)) {
      return { data: null, error: appError('VALIDATION_ERROR', `Invalid status '${status}'`) };
    }

    const report = await prisma.listingReport.findUnique({
      where: { id: reportId },
      include: { listing: { select: { sub_city_id: true } } },
    });
    if (!report) return { data: null, error: appError('NOT_FOUND', 'Report not found') };

    if (actor.role === 'subcity_admin') {
      const sa = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (!sa || report.listing.sub_city_id !== sa.assigned_sub_city_id) {
        return { data: null, error: appError('FORBIDDEN', 'Report is outside your sub-city') };
      }
    } else if (actor.role === 'city_admin') {
      const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      const sc = ca
        ? await prisma.subCity.findUnique({
            where: { id: report.listing.sub_city_id },
            select: { city_id: true },
          })
        : null;
      if (!ca || !sc || sc.city_id !== ca.assigned_city_id) {
        return { data: null, error: appError('FORBIDDEN', 'Report is outside your city') };
      }
    }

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
