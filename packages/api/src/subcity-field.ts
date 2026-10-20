'use server';

/**
 * SubCity Admin — Field Operations (pr-subcity-mobileapp).
 *
 * Field-context reads for the people who work in the field — any showing executor
 * (advisor, SubCity Admin, City Admin), with City / SubCity oversight of the reps
 * under them: the calendar month and day reads, the report, and the read helpers
 * for the application/listing review screens.
 *
 * Showing *writes* — block/unblock a slot, start, OTP, complete, no-show,
 * reschedule — are `actions/showings.ts`, authorized by the permission matrix and
 * the SQL's `_require_showing_executor`. This file used to carry a second copy of
 * the execution actions; Phase 3.5 removed it, so there is one path.
 */

import { prisma } from '@Gezalink/database';

import { appError, err } from './errors';
import { getMyProfile } from './profile';
import { slotIndexOf } from './calendar-slots';

// Roles that may look at a calendar screen. Whether someone may MANAGE a calendar
// is the matrix's `calendar.manage_own` (domain/showings.ts#blockMySlot); the
// advisor joined in Phase 2.6, because an advisor can now be an executor.
const CALENDAR_VIEW_ROLES = ['advisor', 'subcity_admin', 'city_admin', 'super_admin'];

// ── Actor helpers ────────────────────────────────────────────────────────────
async function requirePortalActor() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['subcity_admin', 'city_admin', 'super_admin'].includes(actor.role)) {
    return { actor: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  }
  return { actor, error: null };
}

/** `requirePortalActor` for the calendar screens, which advisors now use too. */
async function requireCalendarActor() {
  const { data: actor } = await getMyProfile();
  if (!actor || !CALENDAR_VIEW_ROLES.includes(actor.role)) {
    return { actor: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  }
  return { actor, error: null };
}

// ============================================================================
// CONTEXT
// ============================================================================
/** Whether the staff member's `staff_assignments` row for `role` is anything but `active` (P2.4). */
async function isStaffInactive(profileId: string, role: 'subcity_admin' | 'advisor' | 'city_admin'): Promise<boolean> {
  const row = await prisma.staffAssignment.findUnique({
    where: { profile_id_role: { profile_id: profileId, role } },
    select: { status: true },
  });
  return !!row && row.status !== 'active';
}

export async function getFieldContext() {
  try {
    const { actor, error } = await requireCalendarActor();
    if (!actor) return { data: null, error };

    let subcityName: string | null = null;
    let blocked = false;
    if (actor.role === 'subcity_admin') {
      const p = await prisma.subCityAdminProfile.findUnique({
        where: { id: actor.id },
        include: { assigned_sub_city: { select: { name: true } } },
      });
      subcityName = p?.assigned_sub_city.name ?? null;
      blocked = await isStaffInactive(actor.id, 'subcity_admin');
    } else if (actor.role === 'advisor') {
      const p = await prisma.advisorProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_sub_city: { select: { name: true } } },
      });
      subcityName = p?.assigned_sub_city.name ?? null;
      blocked = p ? await isStaffInactive(actor.id, 'advisor') : false;
    }

    return {
      data: {
        id: actor.id,
        role: actor.role,
        full_name: actor.full_name,
        subcity_name: subcityName,
        blocked,
      },
      error: null,
    };
  } catch (e) {
    console.error('[getFieldContext]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// 1. BROKER APPLICATION REVIEW — reads (approve/reject reuse broker-applications.ts)
// ============================================================================
export async function getFieldApplications(status?: string) {
  try {
    const { actor, error } = await requirePortalActor();
    if (!actor) return { data: null, error };

    const where: Record<string, unknown> = {};
    if (status && status !== 'all') where.status = status;

    if (actor.role === 'subcity_admin') {
      const p = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (p) where.sub_city_id = p.assigned_sub_city_id;
    } else if (actor.role === 'city_admin') {
      const p = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      });
      if (p) where.sub_city = { city_id: p.assigned_city_id };
    }

    const apps = await prisma.brokerApplication.findMany({
      where,
      include: { sub_city: { select: { name: true } } },
      orderBy: { created_at: 'desc' },
    });

    return {
      data: apps.map((a) => ({
        id: a.id,
        full_name: a.full_name ?? '—',
        phone: a.phone,
        email: a.email,
        subcity_name: a.sub_city.name,
        status: a.status,
        created_at: a.created_at.toISOString(),
        document_count:
          [a.national_id_url, a.profile_photo_url, a.business_license_url].filter(Boolean).length +
          (Array.isArray(a.additional_docs) ? (a.additional_docs as unknown[]).length : 0),
      })),
      error: null,
    };
  } catch (e) {
    console.error('[getFieldApplications]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getFieldApplication(id: string) {
  try {
    const { actor, error } = await requirePortalActor();
    if (!actor) return { data: null, error };

    const a = await prisma.brokerApplication.findUnique({
      where: { id },
      include: { sub_city: { select: { name: true } } },
    });
    if (!a) return { data: null, error: appError('NOT_FOUND', 'Application not found') };

    return {
      data: {
        id: a.id,
        full_name: a.full_name ?? '—',
        phone: a.phone,
        email: a.email,
        subcity_name: a.sub_city.name,
        company_name: a.company_name,
        years_experience: a.years_experience,
        national_id_number: a.national_id_number,
        business_license_no: a.business_license_no,
        status: a.status,
        rejection_reason: a.rejection_reason,
        created_at: a.created_at.toISOString(),
        documents: {
          national_id: a.national_id_url,
          profile_photo: a.profile_photo_url,
          business_license: a.business_license_url,
          additional: Array.isArray(a.additional_docs) ? (a.additional_docs as string[]) : [],
        },
      },
      error: null,
    };
  } catch (e) {
    console.error('[getFieldApplication]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// 2. LISTING REVIEW — reads (approve/reject reuse listings.ts)
// ============================================================================
export async function getFieldReviewListings(status?: string) {
  try {
    const { actor, error } = await requirePortalActor();
    if (!actor) return { data: null, error };

    const where: Record<string, unknown> = { deleted_at: null };
    // Status filter → listing status. "rejected" = draft + rejection_reason.
    if (status === 'pending' || !status || status === 'all') {
      if (status === 'pending') where.status = 'pending_verification';
    } else if (status === 'approved') {
      where.status = 'active';
    } else if (status === 'rejected') {
      where.status = 'draft';
      where.rejection_reason = { not: null };
    }

    if (actor.role === 'subcity_admin') {
      const p = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (p) where.sub_city_id = p.assigned_sub_city_id;
    } else if (actor.role === 'city_admin') {
      const p = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      });
      if (p) where.sub_city = { city_id: p.assigned_city_id };
    }

    const listings = await prisma.listing.findMany({
      where,
      include: {
        sub_city: { select: { name: true } },
        local_broker: { select: { profile: { select: { full_name: true } } } },
        media: { where: { media_type: 'image' }, orderBy: [{ is_primary: 'desc' }, { sort_order: 'asc' }], take: 1, select: { storage_url: true } },
      },
      orderBy: { updated_at: 'desc' },
    });

    return {
      data: listings.map((l) => ({
        id: l.id,
        title: l.title,
        price: l.price.toString(),
        purpose: l.purpose,
        status: l.status === 'draft' && l.rejection_reason ? 'rejected' : l.status,
        subcity_name: l.sub_city.name,
        broker_name: l.local_broker?.profile.full_name ?? 'Owner',
        cover_url: l.media[0]?.storage_url ?? null,
        is_resubmission: Boolean(l.rejection_reason) && l.status === 'pending_verification',
        rejection_reason: l.rejection_reason,
        created_at: l.created_at.toISOString(),
      })),
      error: null,
    };
  } catch (e) {
    console.error('[getFieldReviewListings]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getFieldReviewListing(id: string) {
  try {
    const { actor, error } = await requirePortalActor();
    if (!actor) return { data: null, error };

    const l = await prisma.listing.findUnique({
      where: { id },
      include: {
        sub_city: { select: { name: true, city: { select: { name: true } } } },
        property_metadata: true,
        local_broker: { select: { profile: { select: { full_name: true, phone_number: true } } } },
        media: { where: { media_type: 'image' }, orderBy: [{ is_primary: 'desc' }, { sort_order: 'asc' }], select: { storage_url: true } },
      },
    });
    if (!l) return { data: null, error: appError('NOT_FOUND', 'Listing not found') };

    return {
      data: {
        id: l.id,
        title: l.title,
        description: l.description,
        price: l.price.toString(),
        purpose: l.purpose,
        property_type: l.property_type,
        status: l.status === 'draft' && l.rejection_reason ? 'rejected' : l.status,
        subcity_name: l.sub_city.name,
        city_name: l.sub_city.city.name,
        woreda: l.property_metadata?.woreda ?? null,
        bedrooms: l.property_metadata?.bedrooms ?? 0,
        bathrooms: l.property_metadata?.bathrooms ?? 0,
        area_sqm: l.property_metadata?.area_sqm?.toString() ?? null,
        broker_name: l.local_broker?.profile.full_name ?? 'Owner',
        broker_phone: l.local_broker?.profile.phone_number ?? null,
        rejection_reason: l.rejection_reason,
        is_resubmission: Boolean(l.rejection_reason) && l.status === 'pending_verification',
        images: l.media.map((m) => m.storage_url),
      },
      error: null,
    };
  } catch (e) {
    console.error('[getFieldReviewListing]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// 3. SCHEDULE — read + block/unblock
// ============================================================================

/**
 * A rep a City/Super Admin may oversee (view the calendar of). Same shape whether
 * the rep is a SubCity Admin or a Premium Broker — both keep their availability in
 * the shared `calendar_slots` table keyed on their profiles.id, and their showings
 * on `showing_request.executor_id`, so a single read (getFieldSchedule) renders
 * either one.
 */
export interface ScheduleRep {
  id: string; // profiles.id — the calendar owner_id
  name: string;
  role: 'subcity_admin' | 'premium_broker' | 'advisor';
  subcity_name: string | null;
  blocked: boolean;
}

/**
 * The reps a viewer can pick from to see a schedule. A City Admin sees their
 * city's SubCity Admins, Premium Brokers and advisors; a SubCity Admin sees the
 * advisors of their own sub-city (the people they provision); Super Admin sees
 * everyone. An advisor has no oversight → their own calendar only.
 */
export async function getScheduleReps() {
  try {
    const { actor, error } = await requireCalendarActor();
    if (!actor) return { data: null, error };
    if (!['city_admin', 'subcity_admin', 'super_admin'].includes(actor.role)) return { data: [] as ScheduleRep[], error: null };

    // City Admins are scoped to their assigned city; a SubCity Admin to their
    // sub-city; Super Admin sees everyone.
    let cityId: string | null = null;
    let subCityId: string | null = null;
    if (actor.role === 'city_admin') {
      const cp = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
      if (!cp) return { data: [], error: null };
      cityId = cp.assigned_city_id;
    } else if (actor.role === 'subcity_admin') {
      const sp = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_sub_city_id: true } });
      if (!sp) return { data: [], error: null };
      subCityId = sp.assigned_sub_city_id;
    }

    const [subcityAdmins, brokers, advisors] = await Promise.all([
      subCityId
        ? Promise.resolve([])
        : prisma.subCityAdminProfile.findMany({
            where: { is_active: true, ...(cityId ? { assigned_sub_city: { city_id: cityId } } : {}) },
            select: {
              id: true,
              assigned_sub_city: { select: { name: true } },
              profile: { select: { full_name: true, staff_assignments: { where: { role: 'subcity_admin' }, select: { status: true } } } },
            },
            orderBy: { assigned_sub_city: { name: 'asc' } },
          }),
      subCityId
        ? Promise.resolve([])
        : prisma.localBrokerProfile.findMany({
            where: { tier: 'premium', is_active: true, ...(cityId ? { primary_sub_city: { city_id: cityId } } : {}) },
            select: {
              id: true,
              primary_sub_city: { select: { name: true } },
              profile: { select: { full_name: true, staff_assignments: { where: { role: 'local_broker' }, select: { status: true } } } },
            },
            orderBy: { profile: { full_name: 'asc' } },
          }),
      prisma.advisorProfile.findMany({
        where: {
          ...(subCityId ? { assigned_sub_city_id: subCityId } : {}),
          ...(cityId ? { assigned_sub_city: { city_id: cityId } } : {}),
        },
        select: {
          id: true,
          assigned_sub_city: { select: { name: true } },
          profile: { select: { full_name: true, staff_assignments: { where: { role: 'advisor' }, select: { status: true } } } },
        },
        orderBy: { profile: { full_name: 'asc' } },
      }),
    ]);

    const reps: ScheduleRep[] = [
      ...subcityAdmins.map((a) => ({
        id: a.id,
        name: a.profile.full_name,
        role: 'subcity_admin' as const,
        subcity_name: a.assigned_sub_city.name,
        blocked: a.profile.staff_assignments[0]?.status !== 'active',
      })),
      ...brokers.map((b) => ({
        id: b.id,
        name: b.profile.full_name,
        role: 'premium_broker' as const,
        subcity_name: b.primary_sub_city.name,
        blocked: b.profile.staff_assignments[0]?.status !== 'active',
      })),
      ...advisors.map((a) => ({
        id: a.id,
        name: a.profile.full_name,
        role: 'advisor' as const,
        subcity_name: a.assigned_sub_city.name,
        blocked: a.profile.staff_assignments[0]?.status !== 'active',
      })),
    ];

    return { data: reps, error: null };
  } catch (e) {
    console.error('[getScheduleReps]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/**
 * May `actor` view `targetId`'s calendar? Self is always allowed; oversight of
 * another rep requires super_admin, a city_admin whose city contains that rep
 * (SubCity Admin, Premium Broker or advisor), or a subcity_admin whose sub-city
 * contains that advisor. Prevents peeking outside one's own territory.
 */
async function canOversee(actor: { id: string; role: string }, targetId: string): Promise<boolean> {
  if (targetId === actor.id) return true;
  if (actor.role === 'super_admin') return true;

  if (actor.role === 'subcity_admin') {
    // The advisors of their own sub-city — the people they provision.
    const sp = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_sub_city_id: true } });
    if (!sp) return false;
    return (await prisma.advisorProfile.count({ where: { id: targetId, assigned_sub_city_id: sp.assigned_sub_city_id } })) > 0;
  }
  if (actor.role !== 'city_admin') return false;

  const cp = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
  if (!cp) return false;

  const [asSubcity, asBroker, asAdvisor] = await Promise.all([
    prisma.subCityAdminProfile.count({ where: { id: targetId, assigned_sub_city: { city_id: cp.assigned_city_id } } }),
    prisma.localBrokerProfile.count({ where: { id: targetId, primary_sub_city: { city_id: cp.assigned_city_id } } }),
    prisma.advisorProfile.count({ where: { id: targetId, assigned_sub_city: { city_id: cp.assigned_city_id } } }),
  ]);
  return asSubcity > 0 || asBroker > 0 || asAdvisor > 0;
}

// ============================================================================
// SCHEDULE REPORT (City Admin / Super Admin oversight)
// Per-rep utilization (booked / available / blocked slot counts) over a date
// range, plus the flat list of showings in that window. City Admins are scoped
// to their city (their own row is included so they can see their own load);
// Super Admin sees every city.
// ============================================================================
export interface ScheduleReportRep {
  id: string;
  name: string;
  role: 'subcity_admin' | 'premium_broker' | 'city_admin' | 'advisor';
  subcity_name: string | null;
  blocked: boolean;
  booked: number;
  blocked_slots: number;
  available: number;
  total: number;
}
export interface ScheduleReportShowing {
  id: string;
  scheduled_at: string | null;
  listing_title: string;
  rep_name: string | null;
  rep_role: string | null;
  /** Who actually ran it (D6) — set when the showing started, whoever the assignee later became. */
  executed_by_name: string | null;
  tenant_name: string | null;
  subcity_name: string | null;
  status: string;
  outcome: string | null;
}
export interface ScheduleReport {
  from: string;
  to: string;
  reps: ScheduleReportRep[];
  showings: ScheduleReportShowing[];
}

export async function getScheduleReport(fromDate: string, toDate: string) {
  try {
    const { actor, error } = await requirePortalActor();
    if (!actor) return { data: null, error };
    if (!['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('FORBIDDEN', 'Only City Admins can view the schedule report') };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Invalid date range') };
    }

    // City scope.
    let cityId: string | null = null;
    if (actor.role === 'city_admin') {
      const cp = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      });
      if (!cp) return { data: null, error: appError('FORBIDDEN', 'No city assignment') };
      cityId = cp.assigned_city_id;
    }

    const from = new Date(`${fromDate}T00:00:00Z`);
    const to = new Date(`${toDate}T23:59:59Z`);
    const days = Math.max(1, Math.round((new Date(`${toDate}T00:00:00Z`).getTime() - new Date(`${fromDate}T00:00:00Z`).getTime()) / 86_400_000) + 1);
    const SLOTS_PER_DAY = 4;

    // Reps in scope: every profile that can be a showing executor (D6) — SubCity
    // Admins, Premium Brokers and advisors — plus the acting City Admin below.
    const [subcityAdmins, brokers, advisors] = await Promise.all([
      prisma.subCityAdminProfile.findMany({
        where: { is_active: true, ...(cityId ? { assigned_sub_city: { city_id: cityId } } : {}) },
        select: {
          id: true,
          assigned_sub_city: { select: { name: true } },
          profile: { select: { full_name: true, staff_assignments: { where: { role: 'subcity_admin' }, select: { status: true } } } },
        },
        orderBy: { assigned_sub_city: { name: 'asc' } },
      }),
      prisma.localBrokerProfile.findMany({
        where: { tier: 'premium', is_active: true, ...(cityId ? { primary_sub_city: { city_id: cityId } } : {}) },
        select: {
          id: true,
          primary_sub_city: { select: { name: true } },
          profile: { select: { full_name: true, staff_assignments: { where: { role: 'local_broker' }, select: { status: true } } } },
        },
        orderBy: { profile: { full_name: 'asc' } },
      }),
      prisma.advisorProfile.findMany({
        where: cityId ? { assigned_sub_city: { city_id: cityId } } : {},
        select: {
          id: true,
          assigned_sub_city: { select: { name: true } },
          profile: { select: { full_name: true, staff_assignments: { where: { role: 'advisor' }, select: { status: true } } } },
        },
        orderBy: { profile: { full_name: 'asc' } },
      }),
    ]);

    const baseReps: Omit<ScheduleReportRep, 'booked' | 'blocked_slots' | 'available' | 'total'>[] = [
      ...subcityAdmins.map((a) => ({
        id: a.id,
        name: a.profile.full_name,
        role: 'subcity_admin' as const,
        subcity_name: a.assigned_sub_city.name,
        blocked: a.profile.staff_assignments[0]?.status !== 'active',
      })),
      ...brokers.map((b) => ({
        id: b.id,
        name: b.profile.full_name,
        role: 'premium_broker' as const,
        subcity_name: b.primary_sub_city.name,
        blocked: b.profile.staff_assignments[0]?.status !== 'active',
      })),
      ...advisors.map((a) => ({
        id: a.id,
        name: a.profile.full_name,
        role: 'advisor' as const,
        subcity_name: a.assigned_sub_city.name,
        blocked: a.profile.staff_assignments[0]?.status !== 'active',
      })),
    ];

    // Include the acting City Admin's own calendar row (they are a cascade fallback).
    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { profile: { select: { full_name: true } } },
      });
      const cityAdminInactive = await isStaffInactive(actor.id, 'city_admin');
      baseReps.unshift({
        id: actor.id,
        name: `${cityAdmin?.profile.full_name ?? actor.full_name} (You)`,
        role: 'city_admin',
        subcity_name: null,
        blocked: cityAdmin ? cityAdminInactive : false,
      });
    }

    const repIds = baseReps.map((r) => r.id);

    // Slot utilization: tally calendar_slots per owner over the window.
    const slotRows = repIds.length
      ? await prisma.calendarSlot.findMany({
        where: { owner_id: { in: repIds }, start_at: { gte: from, lte: to } },
        select: { owner_id: true, slot_type: true },
      })
      : [];
    const tally = new Map<string, { booked: number; blocked_slots: number }>();
    for (const s of slotRows) {
      const t = tally.get(s.owner_id) ?? { booked: 0, blocked_slots: 0 };
      if (s.slot_type === 'showing_scheduled') t.booked += 1;
      else if (s.slot_type === 'personal_time' || s.slot_type === 'company_activity') t.blocked_slots += 1;
      tally.set(s.owner_id, t);
    }

    const total = days * SLOTS_PER_DAY;
    const reps: ScheduleReportRep[] = baseReps.map((r) => {
      const t = tally.get(r.id) ?? { booked: 0, blocked_slots: 0 };
      return {
        ...r,
        booked: t.booked,
        blocked_slots: t.blocked_slots,
        available: Math.max(0, total - t.booked - t.blocked_slots),
        total,
      };
    });

    // Showings in the window (scoped to city).
    const rawShowings = await prisma.showingRequest.findMany({
      where: {
        scheduled_at: { gte: from, lte: to },
        ...(cityId ? { city_id: cityId } : {}),
      },
      select: {
        id: true,
        scheduled_at: true,
        status: true,
        outcome: true,
        listing: { select: { title: true, sub_city: { select: { name: true } } } },
        executor: { select: { full_name: true, role: true } },
        executed_by: { select: { full_name: true } },
        customer: { select: { full_name: true } },
      },
      orderBy: { scheduled_at: 'asc' },
      take: 500,
    });

    const showings: ScheduleReportShowing[] = rawShowings.map((s) => ({
      id: s.id,
      scheduled_at: s.scheduled_at ? s.scheduled_at.toISOString() : null,
      listing_title: s.listing.title,
      rep_name: s.executor?.full_name ?? null,
      rep_role: s.executor?.role ?? null,
      executed_by_name: s.executed_by?.full_name ?? null,
      tenant_name: s.customer?.full_name ?? null,
      subcity_name: s.listing.sub_city?.name ?? null,
      status: s.status ?? 'requested',
      outcome: s.status === 'no_show' ? 'tenant_did_not_attend' : s.outcome,
    }));

    return { data: { from: fromDate, to: toDate, reps, showings } as ScheduleReport, error: null };
  } catch (e) {
    console.error('[getScheduleReport]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getFieldSchedule(fromDate: string, toDate: string, userId?: string) {
  try {
    const { actor, error } = await requireCalendarActor();
    if (!actor) return { data: null, error };

    // Non-self access requires an oversight role AND the target being in scope.
    const targetId = userId ?? actor.id;
    if (!(await canOversee(actor, targetId))) {
      return { data: null, error: appError('FORBIDDEN', 'Not authorized') };
    }

    const from = new Date(`${fromDate}T00:00:00Z`);
    const to = new Date(`${toDate}T23:59:59Z`);

    // Personal / company blocks (calendar_slots owned by the rep).
    const blocks = await prisma.calendarSlot.findMany({
      where: {
        owner_id: targetId,
        slot_type: { in: ['personal_time', 'company_activity'] },
        start_at: { gte: from, lte: to },
      },
    });

    // Showings the rep is the assigned executor of, in range (the source of the
    // red / grey slots). Keyed on `executor_id` — the executor, whatever their
    // role. Cancelled showings freed their slot and are not shown.
    const showings = await prisma.showingRequest.findMany({
      where: {
        executor_id: targetId,
        scheduled_at: { gte: from, lte: to },
        status: { in: ['requested', 'confirmed', 'in_progress', 'completed', 'no_show'] },
      },
      select: {
        id: true,
        scheduled_at: true,
        status: true,
        outcome: true,
        listing: { select: { title: true } },
        customer: { select: { full_name: true } },
        requirement_id: true,
      },
    });

    // The executor sees a first name and no phone: the number is released after
    // the OTP handshake on the showing's own screen (get_broker_showing), exactly
    // as it is to partner-app. Coordination goes through the requirement's advisor.
    const slots = [
      ...blocks.map((b) => ({
        id: b.id,
        date: b.start_at.toISOString().slice(0, 10),
        slot_index: slotIndexOf(b.start_at),
        slot_type: b.slot_type as string,
        showing_request_id: null as string | null,
        property_title: null as string | null,
        customer_name: null as string | null,
        requirement_id: null as string | null,
        status: null as string | null,
        outcome: null as string | null,
      })),
      ...showings
        .filter((s) => s.scheduled_at)
        .map((s) => {
          const done = s.status === 'completed' || s.status === 'no_show';
          return {
            id: s.id,
            date: s.scheduled_at!.toISOString().slice(0, 10),
            slot_index: slotIndexOf(s.scheduled_at!),
            slot_type: done ? 'completed' : 'showing_scheduled',
            showing_request_id: s.id,
            property_title: s.listing.title,
            customer_name: s.customer?.full_name?.split(' ')[0] ?? null,
            requirement_id: s.requirement_id,
            status: s.status as string | null,
            outcome: (s.status === 'no_show' ? 'tenant_did_not_attend' : s.outcome) as string | null,
          };
        }),
    ].filter((s) => s.slot_index !== 0);

    return { data: slots, error: null };
  } catch (e) {
    console.error('[getFieldSchedule]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
