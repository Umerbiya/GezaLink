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
import { notifyInApp } from './notifications';
import { slotBounds, slotIndexOf, type SlotIndex } from './calendar-slots';

const OUTCOMES = ['interested', 'not_interested', 'needs_follow_up', 'owner_cancelled', 'tenant_did_not_attend'] as const;
type Outcome = (typeof OUTCOMES)[number];

// Roles that maintain a field availability calendar and can conduct showings /
// block their own time (a City Admin does both when they are the cascade fallback).
const CALENDAR_ROLES = ['subcity_admin', 'city_admin'];

// ── Actor helpers ────────────────────────────────────────────────────────────
async function requirePortalActor() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['subcity_admin', 'city_admin', 'super_admin'].includes(actor.role)) {
    return { actor: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  }
  return { actor, error: null };
}

// ============================================================================
// CONTEXT
// ============================================================================
export async function getFieldContext() {
  try {
    const { actor, error } = await requirePortalActor();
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
  role: 'subcity_admin' | 'premium_broker';
  subcity_name: string | null;
  blocked: boolean;
}

/**
 * The reps a City Admin (their city) or Super Admin (all) can pick from to view a
 * schedule. SubCity Admins have no oversight → empty list (their own calendar only).
 */
export async function getScheduleReps() {
  try {
    const { actor, error } = await requirePortalActor();
    if (!actor) return { data: null, error };
    if (!['city_admin', 'super_admin'].includes(actor.role)) return { data: [] as ScheduleRep[], error: null };

    // City Admins are scoped to their assigned city; Super Admin sees everyone.
    let cityId: string | null = null;
    if (actor.role === 'city_admin') {
      const cp = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
      if (!cp) return { data: [], error: null };
      cityId = cp.assigned_city_id;
    }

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
    ];

    return { data: reps, error: null };
  } catch (e) {
    console.error('[getScheduleReps]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/**
 * May `actor` view `targetId`'s calendar? Self is always allowed; oversight of
 * another rep requires super_admin, or a city_admin whose city contains that rep
 * (SubCity Admin or Premium Broker). Prevents a City Admin peeking outside their city.
 */
async function canOversee(actor: { id: string; role: string }, targetId: string): Promise<boolean> {
  if (targetId === actor.id) return true;
  if (actor.role === 'super_admin') return true;
  if (actor.role !== 'city_admin') return false;

  const cp = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
  if (!cp) return false;

  const [asSubcity, asBroker] = await Promise.all([
    prisma.subCityAdminProfile.count({ where: { id: targetId, assigned_sub_city: { city_id: cp.assigned_city_id } } }),
    prisma.localBrokerProfile.count({ where: { id: targetId, primary_sub_city: { city_id: cp.assigned_city_id } } }),
  ]);
  return asSubcity > 0 || asBroker > 0;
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
    const { actor, error } = await requirePortalActor();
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
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !CALENDAR_ROLES.includes(actor.role)) {
      return { data: null, error: appError('FORBIDDEN', 'Only SubCity/City Admins can block their calendar') };
    }
    if (![1, 2, 3, 4].includes(slotIndex)) return { data: null, error: appError('VALIDATION_ERROR', 'Invalid slot') };
    if (!['personal_time', 'company_activity'].includes(type)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Invalid block type') };
    }

    const { start, end } = slotBounds(date, slotIndex as SlotIndex);

    // A slot already holding a live showing cannot be self-blocked.
    const clash = await prisma.showingRequest.findFirst({
      where: {
        assigned_rep_id: actor.id,
        scheduled_at: start,
        status: { notIn: ['completed', 'cancelled', 'bypassed'] },
      },
      select: { id: true },
    });
    if (clash) return { data: null, error: appError('CONFLICT', 'A showing is already scheduled in this slot') };

    // Replace any existing block on the same slot, then insert.
    await prisma.$transaction(async (tx) => {
      await tx.calendarSlot.deleteMany({
        where: { owner_id: actor.id, start_at: start, slot_type: { in: ['personal_time', 'company_activity'] } },
      });
      const created = await tx.calendarSlot.create({
        data: { owner_id: actor.id, slot_type: type, start_at: start, end_at: end },
      });
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'calendar_slot',
          entity_id: created.id,
          actor_id: actor.id,
          new_value: { slot_type: type, date, slot_index: slotIndex } as object,
          note: `Slot blocked as ${type}`,
        },
      });
    });

    revalidatePath('/admin/schedule');
    return { data: { success: true }, error: null };
  } catch (e) {
    console.error('[blockScheduleSlot]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function unblockScheduleSlot(slotId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !CALENDAR_ROLES.includes(actor.role)) {
      return { data: null, error: appError('FORBIDDEN', 'Only SubCity/City Admins can unblock their calendar') };
    }

    const slot = await prisma.calendarSlot.findFirst({
      where: { id: slotId, owner_id: actor.id, slot_type: { in: ['personal_time', 'company_activity'] } },
    });
    if (!slot) return { data: null, error: appError('NOT_FOUND', 'Block not found') };

    await prisma.calendarSlot.delete({ where: { id: slotId } });
    revalidatePath('/admin/schedule');
    return { data: { success: true }, error: null };
  } catch (e) {
    console.error('[unblockScheduleSlot]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// 4. SHOWING EXECUTION — start → verify → complete (field flow)
// ============================================================================

// Soft-geofence radius for Start Showing (Stage 7 §7.1). A start whose GPS is
// missing or farther than this from the listing is allowed but flagged.
const GEOFENCE_RADIUS_M = 300;

/** Great-circle distance in metres between two lat/lng points (haversine). */
function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

async function loadOwnedShowing(showingId: string, actorId: string, role: string) {
  const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
  if (!showing) return { showing: null, denied: false };
  // Only the conductor (assigned_rep) may run/mutate a showing; super_admin oversees.
  // A blanket city_admin allowance is deliberately dropped so a City Admin can act
  // only on showings that actually cascaded to them (assigned_rep_id === their id).
  const owns = showing.assigned_rep_id === actorId || role === 'super_admin';
  return { showing, denied: !owns };
}

export async function startFieldShowing(showingId: string, lat: number | null, lng: number | null) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const { showing, denied } = await loadOwnedShowing(showingId, actor.id, actor.role);
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (denied) return { data: null, error: appError('FORBIDDEN', 'This showing is not assigned to you') };
    if (['completed', 'cancelled'].includes(showing.status)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'This showing is already finished') };
    }
    // Idempotent: a second Start tap must not overwrite the recorded start time /
    // GPS (that's the tamper-resistant "start" evidence). Return what we captured.
    if (showing.status === 'in_progress') {
      return { data: { started_at: showing.started_at?.toISOString() ?? null, located: showing.start_lat !== null }, error: null };
    }

    // Soft geofence (§7.1): compare the start GPS to the listing location. A
    // missing fix or one beyond the radius is allowed but flagged for review.
    const listing = await prisma.listing.findUnique({
      where: { id: showing.listing_id },
      select: { lat: true, lng: true },
    });
    let distance: number | null = null;
    let suspiciousLocation = true;
    if (lat !== null && lng !== null && listing?.lat != null && listing?.lng != null) {
      distance = Math.round(distanceMeters(lat, lng, Number(listing.lat), Number(listing.lng)));
      suspiciousLocation = distance > GEOFENCE_RADIUS_M;
    }

    const startedAt = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: {
          status: 'in_progress',
          started_at: startedAt,
          start_lat: lat ?? undefined,
          start_lng: lng ?? undefined,
          is_suspicious_location: suspiciousLocation,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'showing_started',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status } as object,
          new_value: {
            status: 'in_progress',
            started_at: startedAt,
            lat,
            lng,
            distance_m: distance,
            location_verified: !suspiciousLocation,
          } as object,
        },
      });
    });

    revalidatePath('/admin/schedule');
    revalidatePath(`/admin/schedule/showings/${showingId}`);
    return {
      data: { started_at: startedAt.toISOString(), located: lat !== null, location_verified: !suspiciousLocation },
      error: null,
    };
  } catch (e) {
    console.error('[startFieldShowing]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function verifyFieldShowingCode(showingId: string, code: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const entered = (code ?? '').trim();
    if (!/^\d{6}$/.test(entered)) return { data: null, error: appError('VALIDATION_ERROR', 'Enter the 6-digit code') };

    const { showing, denied } = await loadOwnedShowing(showingId, actor.id, actor.role);
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (denied) return { data: null, error: appError('FORBIDDEN', 'This showing is not assigned to you') };
    if (showing.status !== 'in_progress') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Start the showing before verifying the code') };
    }
    if (showing.code_verified_at) return { data: { verified: true }, error: null };
    if (!showing.verification_code) {
      return { data: null, error: appError('VALIDATION_ERROR', 'No code was issued for this showing') };
    }
    if (entered !== showing.verification_code) {
      // Log each mis-entry for the audit trail.
      await prisma.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          note: 'Incorrect showing code entered',
        },
      });
      return { data: null, error: appError('VALIDATION_ERROR', 'Incorrect code. Ask the tenant to check their SMS or Notification.') };
    }

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { client_confirmed: true, code_verified_at: new Date(), last_client_interaction_at: new Date() },
      });
      await tx.auditLog.create({
        data: {
          action: 'showing_verified',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          new_value: { code_verified: true } as object,
        },
      });
    });

    revalidatePath(`/admin/schedule/showings/${showingId}`);
    return { data: { verified: true }, error: null };
  } catch (e) {
    console.error('[verifyFieldShowingCode]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function completeFieldShowing(showingId: string, outcome: string, note?: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!OUTCOMES.includes(outcome as Outcome)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Invalid outcome') };
    }

    const { showing, denied } = await loadOwnedShowing(showingId, actor.id, actor.role);
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (denied) return { data: null, error: appError('FORBIDDEN', 'This showing is not assigned to you') };
    if (showing.status !== 'in_progress') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Start the showing before completing it') };
    }

    // Attendance enforcement (§4): no-show only when code was never verified;
    // every other outcome requires a verified code.
    if (outcome === 'tenant_did_not_attend' && showing.code_verified_at) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Code was verified — cannot mark as no-show') };
    }
    if (outcome !== 'tenant_did_not_attend' && !showing.code_verified_at) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Verify the showing code before completing') };
    }
    // A no-show must record why the tenant is marked absent (§7.3).
    if (outcome === 'tenant_did_not_attend' && !(note ?? '').trim()) {
      return { data: null, error: appError('VALIDATION_ERROR', 'A reason is required to mark a no-show') };
    }

    const finalStatus = outcome === 'owner_cancelled' ? 'cancelled' : 'completed';

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { status: finalStatus, outcome: outcome as never, ...(note ? { tenant_note: note } : {}) },
      });

      // Lead transitions. A `not_interested` outcome ARCHIVES the lead, so from
      // Phase 5 it also stamps why: `not_interested` is system-stamped (the
      // showing happened and the tenant said no) and is never offered in an
      // operator close form, which is for customer-side reasons instead. The
      // rep's own note is kept in closure_note — it is usually the only record of
      // what the tenant actually objected to.
      if (showing.lead_id) {
        const leadStatus =
          outcome === 'interested' ? 'negotiating' : outcome === 'not_interested' ? 'archived' : undefined;
        if (leadStatus) {
          await tx.lead.update({
            where: { id: showing.lead_id },
            data: {
              status: leadStatus,
              ...(leadStatus === 'archived'
                ? {
                    closure_reason: 'not_interested' as const,
                    closure_note: note?.trim() || null,
                    closed_at: new Date(),
                    closed_by_id: actor.id,
                  }
                : {}),
            },
          });
        }
        if (leadStatus === 'archived') {
          await tx.auditLog.create({
            data: {
              action: 'lead_closed',
              entity_type: 'lead',
              entity_id: showing.lead_id,
              actor_id: actor.id,
              new_value: { closure_reason: 'not_interested', closure_note: note?.trim() || null } as object,
              note: 'Lead closed — tenant not interested after the showing',
            },
          });
        }
      }

      // Owner cancellation → free the calendar slot (the visit won't happen) and
      // flag the listing for an availability re-check. A completed showing keeps
      // its slot as a 🔵/grey historical record.
      if (outcome === 'owner_cancelled') {
        await tx.calendarSlot.deleteMany({ where: { showing_request_id: showingId } });
        await tx.listing.update({ where: { id: showing.listing_id }, data: { last_verified_at: null } });
      }

      await tx.auditLog.create({
        data: {
          action: 'showing_completed',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status } as object,
          new_value: { status: finalStatus, outcome } as object,
          note: note ?? null,
        },
      });
    });

    // §6.1 / pr-broker §12 — notify Call Center to re-engage on non-closing
    // outcomes. Uses the denormalized showing.city_id (P0) to find the agents
    // assigned to that city. push:false — portal staff are web, not mobile.
    const NOTIFY_OUTCOMES = ['not_interested', 'needs_follow_up', 'owner_cancelled', 'tenant_did_not_attend'];
    if (NOTIFY_OUTCOMES.includes(outcome) && showing.city_id) {
      const agents = await prisma.callCenterAssignment.findMany({
        where: { city_id: showing.city_id },
        select: { profile_id: true },
      });
      const label = outcome.replace(/_/g, ' ');
      await Promise.all(
        agents.map((a) =>
          notifyInApp({
            recipientId: a.profile_id,
            template: 'showing_outcome',
            title: 'Showing outcome recorded',
            body: `A showing was marked "${label}". Re-engagement may be needed.`,
            entityType: 'showing_request',
            entityId: showingId,
            deepLink: '/dashboard/call-center',
            push: false,
          }),
        ),
      );
    }

    revalidatePath('/admin/schedule');
    revalidatePath(`/admin/schedule/showings/${showingId}`);
    return { data: { success: true, outcome }, error: null };
  } catch (e) {
    console.error('[completeFieldShowing]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getFieldShowing(showingId: string) {
  try {
    const { actor, error } = await requirePortalActor();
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
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (![1, 2, 3, 4].includes(slotIndex)) return { data: null, error: appError('VALIDATION_ERROR', 'Invalid slot') };

    const { showing, denied } = await loadOwnedShowing(showingId, actor.id, actor.role);
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (denied) return { data: null, error: appError('FORBIDDEN', 'This showing is not assigned to you') };
    if (['completed', 'cancelled'].includes(showing.status)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Cannot reschedule a finished showing') };
    }

    const { start, end } = slotBounds(date, slotIndex as SlotIndex);
    const ownerId = showing.assigned_rep_id ?? actor.id;

    // Target slot must be free: exactly one calendar row can exist per (owner, start),
    // so anything sitting there that isn't THIS showing's own slot is a conflict.
    const existing = await prisma.calendarSlot.findFirst({
      where: { owner_id: ownerId, start_at: start },
      select: { id: true, slot_type: true, showing_request_id: true },
    });
    if (existing && existing.showing_request_id !== showingId) {
      const msg = existing.slot_type === 'showing_scheduled' ? 'That slot already has a showing' : 'That slot is blocked';
      return { data: null, error: appError('CONFLICT', msg) };
    }

    const listing = await prisma.listing.findUnique({ where: { id: showing.listing_id }, select: { title: true } });

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({ where: { id: showingId }, data: { scheduled_at: start } });
      // Move the booked calendar slot with the showing (create one if legacy/missing).
      const moved = await tx.calendarSlot.updateMany({
        where: { showing_request_id: showingId },
        data: { start_at: start, end_at: end },
      });
      if (moved.count === 0) {
        await tx.calendarSlot.create({
          data: { owner_id: ownerId, slot_type: 'showing_scheduled', start_at: start, end_at: end, showing_request_id: showingId },
        });
      }
      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { scheduled_at: showing.scheduled_at } as object,
          new_value: { scheduled_at: start } as object,
          note: `Rescheduled by SubCity Admin ${actor.full_name} ${new Date().toISOString()}`,
        },
      });
    });

    // Notify the tenant (in-app + Expo push; best-effort, never throws).
    // NOTE: SMS/WhatsApp dispatch would require registering a `showing_rescheduled`
    // template in the notifications TEMPLATE_REGISTRY — see the completion report.
    if (showing.client_id) {
      const when = start.toISOString().replace('T', ' ').slice(0, 16);
      await notifyInApp({
        recipientId: showing.client_id,
        template: 'showing_rescheduled',
        title: 'Showing rescheduled',
        body: `Your showing for ${listing?.title ?? 'the property'} has been rescheduled to ${when}.`,
        entityType: 'showing_request',
        entityId: showingId,
      });
    }

    revalidatePath('/admin/schedule');
    return { data: { success: true }, error: null };
  } catch (e) {
    console.error('[rescheduleFieldShowing]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ── util ─────────────────────────────────────────────────────────────────────
function refCode(prefix: string, id: string, when: Date): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  const n = (Math.abs(h) % 100000).toString().padStart(5, '0');
  return `${prefix}-${when.getUTCFullYear()}-${n}`;
}
