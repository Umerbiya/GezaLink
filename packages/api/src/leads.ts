'use server';
import { err, appError } from './errors';
import { MAX_INTAKE_SLA_MINUTES, MIN_INTAKE_SLA_MINUTES } from './intake-settings';

import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { getCurrentSystemConfig } from './system-config-core';
import { revalidatePath } from 'next/cache';
import { revalidatePublicCache } from './cache-revalidation';
import { PUBLIC_CACHE_TAGS } from './cache-tags';

export async function getLeads(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    let where: any = {};
    if (actor.role === 'subcity_admin') {
      where.assigned_subcity_admin_id = actor.id;
    } else if (actor.role === 'city_admin') {
      // §2.6 — city admin only sees leads in their city (denormalized city_id, P0).
      const ca = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      });
      // No assigned city → match nothing (empty `in`) rather than casting a
      // non-UUID sentinel into the UUID city_id column, which Postgres rejects.
      where.city_id = ca?.assigned_city_id ?? { in: [] as string[] };
    } else if (actor.role === 'intake_agent') {
      const assignments = await prisma.intakeCityAssignment.findMany({
        where: { profile_id: actor.id },
        select: { city_id: true },
      });
      const cityIds = assignments.map(a => a.city_id);
      if (cityIds.length === 0) {
        where.city_id = { in: [] as string[] };
      } else {
        where.city_id = { in: cityIds };
      }
    } else if (actor.role === 'advisor') {
      // Phase 3b — an advisor's scope is the set of cases they OWN, not a
      // geography. `owning_advisor_id` is stamped at qualification (Path A) or
      // copied off the accepted offer (Path B); until a lead has an owner it is
      // an unworked queue item belonging to the call center, not to any advisor.
      where.owning_advisor_id = actor.id;
    } else if (actor.role !== 'super_admin') {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    if (filters?.status && filters.status !== '__all__') {
      where.status = filters.status;
    }

    const leads = await prisma.lead.findMany({
      where,
      include: {
        listing: { select: { title: true, price: true, sub_city: { select: { name: true } } } },
        assigned_subcity_admin: { select: { subcity_phone_number: true, profile: { select: { full_name: true } } } },
        // Phase 3b — the case owner, distinct from the showing rep above.
        owning_advisor: { select: { full_name: true, advisor: { select: { assigned_sub_city: { select: { name: true } } } } } }
      },
      orderBy: { created_at: 'desc' }
    });

    // §3 lead priority (Phase 6, extended Phase 4). A Path-B (`offer`) lead is warm
    // — a number is already agreed and both qualification + availability are implied
    // by acceptance — so it must surface ahead of a cold Path-A (`contact`) lead in
    // the scheduling queue. Mirrors the advisor-queue bucket-rank pattern
    // (offers.ts): a source rank dominates, recency (the DB order) is the
    // within-rank tiebreak. Not a parallel priority system — the same idea.
    //
    // `find_me` (Path C) sits between the two: the customer stated a requirement up
    // front and an agent hand-picked this listing for them, which is materially
    // warmer than a cold contact tap — but no price is agreed, so it cannot outrank
    // an accepted offer.
    const SOURCE_RANK: Record<string, number> = { offer: 0, find_me: 1, contact: 2 };
    // Unknown sources sort last, so a future LeadSource value added without touching
    // this map degrades to "coldest" rather than silently jumping the queue.
    const ranked = [...leads].sort(
      (a, b) => (SOURCE_RANK[a.source] ?? 2) - (SOURCE_RANK[b.source] ?? 2),
    );

    // Returning-customer signal (Phase 2). ONE grouped query for the whole page,
    // not a count per row: group this page's identities and see which have more
    // than one lead. Anything >1 means the customer has another case on a
    // DIFFERENT listing, because same-listing re-contact is deduped onto the
    // existing lead upstream rather than forking a second one.
    const identityIds = [...new Set(ranked.map((l) => l.customer_identity_id).filter((v): v is string => !!v))];
    const caseCounts = identityIds.length
      ? await prisma.lead.groupBy({
          by: ['customer_identity_id'],
          where: { customer_identity_id: { in: identityIds } },
          _count: { _all: true },
        })
      : [];
    const casesByIdentity = new Map(
      caseCounts.map((c) => [c.customer_identity_id as string, c._count._all]),
    );

    // Serialize Decimal -> string to safely cross the server->client boundary
    const serialized = ranked.map((l) => ({
      ...l,
      // Total cases for this customer across all listings; 1 (or 0 when unlinked)
      // means nothing to flag. NULL identity reads as "not linked", never as
      // "new customer" — every pre-Phase-2 lead is unlinked.
      customer_case_count: l.customer_identity_id
        ? casesByIdentity.get(l.customer_identity_id) ?? 1
        : 0,
      listing: {
        ...l.listing,
        price: l.listing.price.toString(),
      }
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getLeadDetail(leadId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
      include: {
        listing: { select: { title: true, price: true, sub_city: { select: { name: true } } } },
        assigned_subcity_admin: { select: { subcity_phone_number: true, profile: { select: { full_name: true } } } },
        // Phase 3b — the case owner, distinct from the showing rep above.
        owning_advisor: { select: { full_name: true, advisor: { select: { assigned_sub_city: { select: { name: true } } } } } },
        // Phase 2 — which earlier case seeded this lead's qualification, if any.
        qualification_source_lead: { select: { id: true, listing: { select: { title: true } } } },
        // Phase 5 — who closed the case, shown beside the recorded reason. A
        // closed lead whose reason has no author reads as a system stamp, which is
        // exactly what the pre-Phase-5 rows (no reason at all) must NOT look like.
        closed_by: { select: { full_name: true } }
      }
    });

    if (!lead) return { data: null, error: appError('NOT_FOUND', 'Lead not found.') };

    if (actor.role === 'subcity_admin' && lead.assigned_subcity_admin_id !== actor.id) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    } else if (actor.role === 'city_admin') {
      const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (lead.city_id !== ca?.assigned_city_id) {
        return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
      }
    } else if (actor.role === 'intake_agent') {
      const assignments = await prisma.intakeCityAssignment.findMany({
        where: { profile_id: actor.id },
      });
      if (!assignments.some(a => a.city_id === lead.city_id)) {
        return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
      }
    } else if (actor.role === 'advisor') {
      // Same rule as getLeads: an advisor reaches exactly the cases they own.
      if (lead.owning_advisor_id !== actor.id) {
        return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
      }
    } else if (actor.role !== 'super_admin') {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    // This customer's other cases, across listings (Phase 2). Counted rather than
    // listed: the detail page only needs to know whether to offer the customer-360
    // link, and the 360 view itself is the place that enumerates them.
    const customerCaseCount = lead.customer_identity_id
      ? await prisma.lead.count({ where: { customer_identity_id: lead.customer_identity_id } })
      : 0;

    const serialized = {
      ...lead,
      customer_case_count: customerCaseCount,
      // Carried-over qualification is unconfirmed until this lead is qualified in
      // its own right — that is exactly what this pair of fields encodes.
      qualification_carried_over: lead.qualification_source_lead_id != null && lead.qualified_at == null,
      listing: {
        ...lead.listing,
        price: lead.listing.price.toString(),
      }
    };

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// Phase 8.2 — the legacy pre-qualification status-move action (updateLeadStatus:
// Unlock/Contacted/Convert/Archive from the leads desk) was removed here. Its
// caller, LeadDetail.tsx, is now read-only oversight; every write this action
// used to make (unlock, contact, convert, archive-with-reason) is superseded by
// the call-center workflow cockpit (qualifyLead moves new/unlocked/contacted
// straight to qualified in one step, and closeLead in availability.ts covers
// archiving with a reason at any pipeline stage via the same validateClosure()
// rules). Re-verified before deletion: LeadDetail.tsx was its only caller
// (third-order review §13's REMOVE verdict, deferred until the cockpit could do
// everything this path could).

export async function getSystemConfig() {
  try {
    const config = await getCurrentSystemConfig();
    // serialize decimal to string
    return {
      data: {
        ...config,
        company_commission_percentage: config.company_commission_percentage.toString(),
        anti_leakage_threshold_etb: config.anti_leakage_threshold_etb.toString()
      },
      error: null
    };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export interface CallCenterWorkingHours {
  timezone: string;
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  days: number[]; // 0=Sun..6=Sat
}

function isValidWorkingHours(v: unknown): v is CallCenterWorkingHours {
  if (!v || typeof v !== 'object') return false;
  const w = v as Record<string, unknown>;
  const hhmm = /^([01]\d|2[0-3]):([0-5]\d)$/;
  return (
    typeof w.timezone === 'string' && w.timezone.trim() !== '' &&
    typeof w.start === 'string' && hhmm.test(w.start) &&
    typeof w.end === 'string' && hhmm.test(w.end) &&
    Array.isArray(w.days) && w.days.length > 0 && w.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  );
}

export async function updateSystemConfig(input: {
  anti_leakage_threshold_etb?: string;
  company_commission_percentage?: string;
  boost_cap_per_subcity?: number;
  call_center_phone?: string | null;
  company_whatsapp?: string | null;
  company_telegram?: string | null;
  /** Phase 7 (call center) — super_admin only, see canEditFinancials below. */
  call_center_working_hours?: CallCenterWorkingHours | null;
  /** Phase 3.2 — the intake SLA window in minutes; super_admin only. */
  intake_sla_minutes?: number;
}) {
  try {
    const { data: actor } = await getMyProfile();
    // Financial/global knobs stay super_admin-only; the call center number may
    // also be set by a City Admin (pr.md Stage 1–2).
    const canEditFinancials = actor?.role === 'super_admin';
    const canEditCallCenter = canEditFinancials || actor?.role === 'city_admin';
    if (!actor || !canEditCallCenter) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const data: {
      anti_leakage_threshold_etb?: string;
      company_commission_percentage?: string;
      boost_cap_per_subcity?: number;
      call_center_phone?: string | null;
      company_whatsapp?: string | null;
      company_telegram?: string | null;
      call_center_working_hours?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
      intake_sla_minutes?: number;
    } = {};

    if (input.call_center_phone !== undefined) {
      const phone = (input.call_center_phone ?? '').trim();
      if (phone !== '' && !/^\+?[0-9][0-9\s-]{6,17}$/.test(phone)) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Enter a valid call center phone number.') };
      }
      data.call_center_phone = phone === '' ? null : phone;
    }

    if (input.company_whatsapp !== undefined) {
      data.company_whatsapp = (input.company_whatsapp ?? '').trim() || null;
    }

    if (input.company_telegram !== undefined) {
      data.company_telegram = (input.company_telegram ?? '').trim() || null;
    }

    // Only a super_admin may change financial / global settings.
    if (canEditFinancials) {
      if (input.anti_leakage_threshold_etb !== undefined) {
        data.anti_leakage_threshold_etb = input.anti_leakage_threshold_etb;
      }
      if (input.company_commission_percentage !== undefined) {
        data.company_commission_percentage = input.company_commission_percentage;
      }
      if (input.boost_cap_per_subcity !== undefined) {
        if (!Number.isInteger(input.boost_cap_per_subcity) || input.boost_cap_per_subcity < 0) {
          return { data: null, error: appError('VALIDATION_ERROR', 'Boost cap must be a non-negative whole number.') };
        }
        data.boost_cap_per_subcity = input.boost_cap_per_subcity;
      }
      // The window `getIntakeSlaState` judges every inquiry and requirement
      // against (Phase 2.4). Bounded so a typo cannot make every row breached
      // (a few minutes) or none of them ever (years).
      if (input.intake_sla_minutes !== undefined) {
        if (
          !Number.isInteger(input.intake_sla_minutes) ||
          input.intake_sla_minutes < MIN_INTAKE_SLA_MINUTES ||
          input.intake_sla_minutes > MAX_INTAKE_SLA_MINUTES
        ) {
          return {
            data: null,
            error: appError(
              'VALIDATION_ERROR',
              `Intake SLA must be a whole number of minutes between ${MIN_INTAKE_SLA_MINUTES} and ${MAX_INTAKE_SLA_MINUTES}.`,
            ),
          };
        }
        data.intake_sla_minutes = input.intake_sla_minutes;
      }
      // Team-level shift hours (Phase 7, call center settings) — super_admin
      // only, same tier as the other global knobs above.
      if (input.call_center_working_hours !== undefined) {
        if (input.call_center_working_hours === null) {
          data.call_center_working_hours = Prisma.JsonNull;
        } else {
          if (!isValidWorkingHours(input.call_center_working_hours)) {
            return { data: null, error: appError('VALIDATION_ERROR', 'Enter valid working hours (timezone, HH:MM start/end, and at least one day).') };
          }
          data.call_center_working_hours = input.call_center_working_hours as unknown as Prisma.InputJsonValue;
        }
      }
    }

    // Append-only (§1.3): copy the current version's values and apply the
    // overrides as a NEW row, so the prior settings stay reproducible for any
    // historical calculation that referenced them. Audit-logged.
    const current = await getCurrentSystemConfig();
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.systemConfiguration.create({
        data: {
          company_commission_percentage: current.company_commission_percentage,
          anti_leakage_threshold_etb: current.anti_leakage_threshold_etb,
          fomo_duration_days: current.fomo_duration_days,
          boost_cap_per_subcity: current.boost_cap_per_subcity,
          call_center_phone: current.call_center_phone,
          company_whatsapp: current.company_whatsapp,
          company_telegram: current.company_telegram,
          contact_attempt_ttl_hours: current.contact_attempt_ttl_hours,
          // Phase 2.4. Carried forward like every other column: this table is
          // append-only, so a field left out of this list is silently reset to
          // its schema default on the next settings edit.
          intake_sla_minutes: current.intake_sla_minutes,
          // Phase 2.9: carried forward for the same reason.
          requirement_expiry_days: current.requirement_expiry_days,
          intake_abandon_days: current.intake_abandon_days,
          call_center_working_hours: (current.call_center_working_hours ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          ...data,
          created_by_id: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'system_configuration',
          entity_id: row.id,
          actor_id: actor.id,
          old_value: {
            anti_leakage_threshold_etb: current.anti_leakage_threshold_etb.toString(),
            company_commission_percentage: current.company_commission_percentage.toString(),
            boost_cap_per_subcity: current.boost_cap_per_subcity,
            call_center_phone: current.call_center_phone,
            company_whatsapp: current.company_whatsapp,
            company_telegram: current.company_telegram,
            intake_sla_minutes: current.intake_sla_minutes,
          },
          new_value: {
            anti_leakage_threshold_etb: row.anti_leakage_threshold_etb.toString(),
            company_commission_percentage: row.company_commission_percentage.toString(),
            boost_cap_per_subcity: row.boost_cap_per_subcity,
            call_center_phone: row.call_center_phone,
            company_whatsapp: row.company_whatsapp,
            company_telegram: row.company_telegram,
            intake_sla_minutes: row.intake_sla_minutes,
          },
          note: 'Updated system configuration (new version)',
        },
      });
      return row;
    });

    revalidatePath('/admin/system-config');
    revalidatePath('/admin/intake/settings');
    // §5.7 — anti-leakage threshold is read by public-web (getSystemConfig).
    await revalidatePublicCache([PUBLIC_CACHE_TAGS.config]);

    return {
      data: {
        ...updated,
        company_commission_percentage: updated.company_commission_percentage.toString(),
        anti_leakage_threshold_etb: updated.anti_leakage_threshold_etb.toString()
      },
      error: null
    };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
