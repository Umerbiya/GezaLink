'use server';

/**
 * SubCity Admin — Field Operations (pr-subcity-mobileapp).
 *
 * Field-context server actions for a SubCity Admin (and City Admin oversight):
 * the showing calendar, showing execution (start → verify → outcome), reschedule,
 * and read helpers for the application/listing review screens. These are kept
 * separate from the office-context `showings.ts` flow (which is tied to the
 * requested→dispatched→confirmed web pipeline) so neither regresses the other.
 *
 * All actions return the portal `{ data, error }` convention and are gated to
 * `subcity_admin` / `city_admin`.
 */

import { prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, err } from './errors';
import { getMyProfile } from './profile';
import { assertActiveAssignment } from './session-security';
import { resolveActor } from './domain/actor';
import { toAppError } from './domain/errors';
import {
  blockMySlot,
  completeShowing as completeShowingDomain,
  isShowingOutcome,
  rescheduleShowing as rescheduleShowingDomain,
  startShowing as startShowingDomain,
  unblockMySlot,
  verifyShowingCode as verifyShowingCodeDomain,
} from './domain/showings';
import { encodeSlotKey, slotIndexOf, type SlotIndex } from './calendar-slots';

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

/**
 * The execution screens' wording for the bare codes the SQL raises. The code is
 * API and is never rewritten for a client that reads it (CLAUDE.md); this is the
 * portal's own copy for a screen that shows `error.message` as-is.
 */
const FIELD_MESSAGES: Record<string, string> = {
  not_executor: 'This showing is not assigned to you',
  showing_not_found: 'Showing not found',
  already_finished: 'This showing is already finished',
  not_started: 'Start the showing before continuing',
  code_mismatch: 'Incorrect code. Ask the tenant to check their SMS or Notification.',
  no_code: 'No code was issued for this showing',
  code_required: 'Verify the showing code before completing',
  reason_required: 'A reason is required to mark a no-show',
  slot_taken: 'That slot is already taken',
  already_started: 'The showing has already started — it can no longer be rescheduled.',
  invalid_input: 'That input is not valid',
};

function fieldFailure(e: unknown, context: string) {
  const error = toAppError(e, context);
  return { data: null, error: { ...error, message: FIELD_MESSAGES[error.message] ?? error.message } };
}

// ============================================================================
// CONTEXT
// ============================================================================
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
      blocked = p?.blocked_from_showings ?? false;
    }

    return {
      data: {
        id: actor.id,
        role: actor.role,
        full_name: actor.full_name,
        subcity_name: subcityName,
        blocked_from_showings: blocked,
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
 * on `showing_request.assigned_rep_id`, so a single read (getFieldSchedule) renders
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
              blocked_from_showings: true,
              assigned_sub_city: { select: { name: true } },
              profile: { select: { full_name: true } },
            },
            orderBy: { assigned_sub_city: { name: 'asc' } },
          }),
      subCityId
        ? Promise.resolve([])
        : prisma.localBrokerProfile.findMany({
            where: { tier: 'premium', is_active: true, ...(cityId ? { primary_sub_city: { city_id: cityId } } : {}) },
            select: {
              id: true,
              assignment_status: true,
              primary_sub_city: { select: { name: true } },
              profile: { select: { full_name: true } },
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
          assignment_status: true,
          assigned_sub_city: { select: { name: true } },
          profile: { select: { full_name: true } },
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
        blocked: a.blocked_from_showings,
      })),
      ...brokers.map((b) => ({
        id: b.id,
        name: b.profile.full_name,
        role: 'premium_broker' as const,
        subcity_name: b.primary_sub_city.name,
        blocked: b.assignment_status !== 'active',
      })),
      ...advisors.map((a) => ({
        id: a.id,
        name: a.profile.full_name,
        role: 'advisor' as const,
        subcity_name: a.assigned_sub_city.name,
        blocked: a.assignment_status !== 'active',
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
  role: 'subcity_admin' | 'premium_broker' | 'city_admin';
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

    // Reps in scope: SubCity Admins + Premium Brokers (+ the acting City Admin).
    const [subcityAdmins, brokers] = await Promise.all([
      prisma.subCityAdminProfile.findMany({
        where: { is_active: true, ...(cityId ? { assigned_sub_city: { city_id: cityId } } : {}) },
        select: {
          id: true,
          blocked_from_showings: true,
          assigned_sub_city: { select: { name: true } },
          profile: { select: { full_name: true } },
        },
        orderBy: { assigned_sub_city: { name: 'asc' } },
      }),
      prisma.localBrokerProfile.findMany({
        where: { tier: 'premium', is_active: true, ...(cityId ? { primary_sub_city: { city_id: cityId } } : {}) },
        select: {
          id: true,
          assignment_status: true,
          primary_sub_city: { select: { name: true } },
          profile: { select: { full_name: true } },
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
        blocked: a.blocked_from_showings,
      })),
      ...brokers.map((b) => ({
        id: b.id,
        name: b.profile.full_name,
        role: 'premium_broker' as const,
        subcity_name: b.primary_sub_city.name,
        blocked: b.assignment_status !== 'active',
      })),
    ];

    // Include the acting City Admin's own calendar row (they are a cascade fallback).
    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assignment_status: true, profile: { select: { full_name: true } } },
      });
      baseReps.unshift({
        id: actor.id,
        name: `${cityAdmin?.profile.full_name ?? actor.full_name} (You)`,
        role: 'city_admin',
        subcity_name: null,
        blocked: cityAdmin ? cityAdmin.assignment_status !== 'active' : false,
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
        assigned_rep: { select: { full_name: true, role: true } },
        client: { select: { full_name: true } },
        lead: { select: { prospect_name: true } },
      },
      orderBy: { scheduled_at: 'asc' },
      take: 500,
    });

    const showings: ScheduleReportShowing[] = rawShowings.map((s) => ({
      id: s.id,
      scheduled_at: s.scheduled_at ? s.scheduled_at.toISOString() : null,
      listing_title: s.listing.title,
      rep_name: s.assigned_rep?.full_name ?? null,
      rep_role: s.assigned_rep?.role ?? null,
      tenant_name: s.lead?.prospect_name ?? s.client.full_name ?? null,
      subcity_name: s.listing.sub_city?.name ?? null,
      status: s.status,
      outcome: s.outcome,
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

    // Showings assigned to the rep in range (source of Red / Grey slots). Keyed on
    // assigned_rep_id so a City-Admin fallback showing (no role FK) is included.
    const showings = await prisma.showingRequest.findMany({
      where: {
        assigned_rep_id: targetId,
        scheduled_at: { gte: from, lte: to },
      },
      include: {
        listing: { select: { id: true, title: true } },
        client: { select: { full_name: true, phone_number: true } },
        lead: { select: { id: true, created_at: true, prospect_name: true, prospect_contact: true } },
      },
    });

    const slots = [
      ...blocks.map((b) => ({
        id: b.id,
        date: b.start_at.toISOString().slice(0, 10),
        slot_index: slotIndexOf(b.start_at),
        slot_type: b.slot_type as string,
        showing_request_id: null as string | null,
        property_title: null as string | null,
        tenant_name: null as string | null,
        tenant_phone: null as string | null,
        lead_ref: null as string | null,
        outcome: null as string | null,
      })),
      ...showings
        .filter((s) => s.scheduled_at)
        .map((s) => {
          const done = s.status === 'completed' || s.status === 'cancelled';
          return {
            id: s.id,
            date: s.scheduled_at!.toISOString().slice(0, 10),
            slot_index: slotIndexOf(s.scheduled_at!),
            slot_type: done ? 'completed' : 'showing_scheduled',
            showing_request_id: s.id,
            property_title: s.listing.title,
            tenant_name: s.lead?.prospect_name ?? s.client.full_name,
            tenant_phone: s.lead?.prospect_contact ?? s.client.phone_number,
            lead_ref: s.lead ? refCode('LD', s.lead.id, s.lead.created_at) : null,
            outcome: s.outcome as string | null,
          };
        }),
    ].filter((s) => s.slot_index !== 0);

    return { data: slots, error: null };
  } catch (e) {
    console.error('[getFieldSchedule]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function blockScheduleSlot(date: string, slotIndex: number, type: 'personal_time' | 'company_activity') {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  try {
    await blockMySlot(date, slotIndex, type, actor);
    revalidatePath('/admin/schedule');
    return { data: { success: true }, error: null };
  } catch (e) {
    return fieldFailure(e, 'blockScheduleSlot');
  }
}

export async function unblockScheduleSlot(slotId: string) {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  try {
    await unblockMySlot(slotId, actor);
    revalidatePath('/admin/schedule');
    return { data: { success: true }, error: null };
  } catch (e) {
    return fieldFailure(e, 'unblockScheduleSlot');
  }
}


// ============================================================================
// 4. SHOWING EXECUTION — start → verify → complete (field flow)
// ============================================================================
// Execution is an assignment, not a role (D6): the actor must BE the showing's
// executor, whatever their role, and super_admin never is one implicitly. These
// three are thin wrappers over `domain/showings.ts`, which calls the SAME SQL
// functions partner-app calls (start_broker_showing, verify_broker_showing_code,
// complete_broker_showing) — one completion implementation.

export async function startFieldShowing(showingId: string, lat: number | null, lng: number | null) {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  try {
    const r = await startShowingDomain(showingId, lat, lng, actor);
    revalidatePath('/admin/schedule');
    revalidatePath(`/admin/schedule/showings/${showingId}`);
    return {
      data: { started_at: r.startedAt, located: r.located, location_verified: r.locationVerified ?? false },
      error: null,
    };
  } catch (e) {
    return fieldFailure(e, 'startFieldShowing');
  }
}

export async function verifyFieldShowingCode(showingId: string, code: string) {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  try {
    await verifyShowingCodeDomain(showingId, code, actor);
    revalidatePath(`/admin/schedule/showings/${showingId}`);
    return { data: { verified: true }, error: null };
  } catch (e) {
    return fieldFailure(e, 'verifyFieldShowingCode');
  }
}

export async function completeFieldShowing(showingId: string, outcome: string, note?: string) {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!isShowingOutcome(outcome)) return { data: null, error: appError('VALIDATION_ERROR', 'Invalid outcome') };
  try {
    await completeShowingDomain(showingId, outcome, note, actor);
    revalidatePath('/admin/schedule');
    revalidatePath(`/admin/schedule/showings/${showingId}`);
    return { data: { success: true, outcome }, error: null };
  } catch (e) {
    return fieldFailure(e, 'completeFieldShowing');
  }
}


export async function getFieldShowing(showingId: string) {
  try {
    const { actor, error } = await requireCalendarActor();
    if (!actor) return { data: null, error };

    const s = await prisma.showingRequest.findUnique({
      where: { id: showingId },
      include: {
        listing: { select: { id: true, title: true } },
        client: { select: { full_name: true, phone_number: true } },
        lead: { select: { id: true, created_at: true, prospect_name: true, prospect_contact: true } },
      },
    });
    if (!s) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    return {
      data: {
        id: s.id,
        status: s.status,
        outcome: s.outcome,
        started_at: s.started_at?.toISOString() ?? null,
        code_verified: s.code_verified_at !== null,
        suspicious_location: s.is_suspicious_location,
        scheduled_at: s.scheduled_at?.toISOString() ?? null,
        property_title: s.listing.title,
        listing_id: s.listing.id,
        lead_id: s.lead?.id ?? null,
        lead_ref: s.lead ? refCode('LD', s.lead.id, s.lead.created_at) : null,
        tenant_name: s.lead?.prospect_name ?? s.client.full_name,
        tenant_phone: s.lead?.prospect_contact ?? s.client.phone_number,
      },
      error: null,
    };
  } catch (e) {
    console.error('[getFieldShowing]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// 5. RESCHEDULE
// ============================================================================
export async function rescheduleFieldShowing(showingId: string, date: string, slotIndex: number) {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (![1, 2, 3, 4].includes(slotIndex)) return { data: null, error: appError('VALIDATION_ERROR', 'Invalid slot') };
  try {
    await rescheduleShowingDomain(showingId, encodeSlotKey(date, slotIndex as SlotIndex), actor);
    revalidatePath('/admin/schedule');
    return { data: { success: true }, error: null };
  } catch (e) {
    return fieldFailure(e, 'rescheduleFieldShowing');
  }
}


// ── util ─────────────────────────────────────────────────────────────────────
function refCode(prefix: string, id: string, when: Date): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  const n = (Math.abs(h) % 100000).toString().padStart(5, '0');
  return `${prefix}-${when.getUTCFullYear()}-${n}`;
}
