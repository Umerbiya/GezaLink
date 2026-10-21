'use server';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { appError, err } from './errors';
import { resolveMediaUrl } from './media-url';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';

// A `createServiceClient()` helper used to sit here. It was never called by
// anything in this file — grep confirms zero call sites — so Phase 2 deletes it
// rather than porting it. It was the only reason this module imported
// `@supabase/ssr`.

async function ensureCanReviewApplications() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  if (!['super_admin', 'city_admin', 'subcity_admin'].includes(profile.role)) {
    throw new Error('Forbidden');
  }
  return profile;
}

export interface BrokerApplicationItem {
  id: string;
  applicant_id: string;
  applicant_name: string | null;
  phone: string;
  email: string | null;
  company_name: string | null;
  years_experience: string | null;
  national_id_number: string | null;
  business_license_no: string | null;
  sub_city: { id: string; name: string; city: { name: string } };
  note: string | null;
  property_count: number;
  status: string;
  // Resolved, browser-openable URLs for the applicant's uploaded documents.
  national_id_url: string | null;
  business_license_url: string | null;
  profile_photo_url: string | null;
  rejection_reason: string | null;
  reviewed_by_id: string | null;
  reviewed_at: Date | null;
  created_at: Date;
}

export async function listBrokerApplications(filters?: {
  status?: string;
  sub_city_id?: string;
  page?: number;
  pageSize?: number;
}) {
  const actor = await ensureCanReviewApplications().catch(() => null);
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized'), total: 0 };

  const page = filters?.page ?? 1;
  const pageSize = filters?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  try {
    let subCityScope: string | undefined;
    let cityScope: string | undefined;

    if (actor.role === 'subcity_admin') {
      const ap = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      subCityScope = ap?.assigned_sub_city_id;
    } else if (actor.role === 'city_admin') {
      const ap = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      cityScope = ap?.assigned_city_id;
    }

    const where: any = {
      ...(filters?.status && filters.status !== 'all' && { status: filters.status }),
      // SubCity Admins are hard-scoped to their sub-city; City/Super Admins may
      // narrow to a specific sub-city via the filter dropdown.
      ...(subCityScope
        ? { sub_city_id: subCityScope }
        : filters?.sub_city_id && { sub_city_id: filters.sub_city_id }),
      ...(cityScope && { sub_city: { city_id: cityScope } }),
    };

    const [applications, total] = await Promise.all([
      prisma.brokerApplication.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { created_at: 'desc' },
        include: {
          sub_city: { select: { id: true, name: true, city: { select: { name: true } } } },
        },
      }),
      prisma.brokerApplication.count({ where }),
    ]);

    // Try to fetch applicant names from profiles
    const applicantIds = applications.map((a: any) => a.applicant_id);
    const profiles = applicantIds.length > 0
      ? await prisma.profile.findMany({
          where: { id: { in: applicantIds } },
          select: { id: true, full_name: true },
        })
      : [];
    const profileMap = Object.fromEntries(profiles.map((p) => [p.id, p.full_name]));

    const serialized: BrokerApplicationItem[] = applications.map((a: any) => ({
      id: a.id,
      applicant_id: a.applicant_id,
      applicant_name: a.full_name ?? profileMap[a.applicant_id] ?? null,
      phone: a.phone,
      email: a.email ?? null,
      company_name: a.company_name ?? null,
      years_experience: a.years_experience ?? null,
      national_id_number: a.national_id_number ?? null,
      business_license_no: a.business_license_no ?? null,
      sub_city: a.sub_city,
      note: a.note ?? null,
      property_count: a.property_count ?? 0,
      status: a.status,
      national_id_url: resolveMediaUrl(a.national_id_url),
      business_license_url: resolveMediaUrl(a.business_license_url),
      profile_photo_url: resolveMediaUrl(a.profile_photo_url),
      rejection_reason: a.rejection_reason ?? null,
      reviewed_by_id: a.reviewed_by_id ?? null,
      reviewed_at: a.reviewed_at ?? null,
      created_at: a.created_at,
    }));

    return { data: serialized, error: null, total };
  } catch (e: any) {
    console.error('[listBrokerApplications]', e);
    return { data: null, error: appError('INTERNAL', 'Failed to load applications'), total: 0 };
  }
}

export async function approveBrokerApplication(applicationId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('broker_application.review');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const app = await prisma.brokerApplication.findUnique({
      where: { id: applicationId },
      include: { sub_city: { select: { id: true, name: true } } },
    });
    if (!app) return { data: null, error: appError('NOT_FOUND', 'Application not found') };
    if (app.status !== 'pending') return { data: null, error: appError('VALIDATION_ERROR', 'Application is not pending') };

    // Check if a profile already exists for this applicant
    const existingProfile = await prisma.profile.findUnique({ where: { id: app.applicant_id } });
    if (!existingProfile) return { data: null, error: appError('NOT_FOUND', 'Applicant profile not found. They may need to complete registration first.') };

    // Check if already a broker
    const existingBroker = await prisma.localBrokerProfile.findUnique({ where: { id: app.applicant_id } });
    if (existingBroker) {
      // Just mark application approved even if broker profile already exists
      await prisma.brokerApplication.update({
        where: { id: applicationId },
        data: { status: 'approved', reviewed_by_id: actor.id, reviewed_at: new Date() },
      });
      return { data: { id: app.applicant_id }, error: null };
    }

    // Find the subcity admin to manage this broker
    const managingAdmin = await prisma.subCityAdminProfile.findFirst({
      where: { assigned_sub_city_id: app.sub_city_id, is_active: true },
    });
    if (!managingAdmin) return { data: null, error: appError('VALIDATION_ERROR', 'No active SubCity Admin found for this sub-city.') };

    // Update profile role + create broker profile
    await prisma.$transaction(async (tx) => {
      await tx.profile.update({
        where: { id: app.applicant_id },
        data: { role: 'local_broker' },
      });

      await (tx as any).localBrokerProfile.create({
        data: {
          id: app.applicant_id,
          primary_sub_city_id: app.sub_city_id,
          managed_by_subcity_admin_id: managingAdmin.id,
          tier: 'standard',
          note: app.note,
        },
      });

      await (tx as any).brokerApplication.update({
        where: { id: applicationId },
        data: { status: 'approved', reviewed_by_id: actor.id, reviewed_at: new Date() },
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'local_broker',
          entity_id: app.applicant_id,
          actor_id: actor.id,
          note: `Broker application approved. Sub-city: ${app.sub_city.name}`,
        },
      });
    });

    revalidatePath('/admin/brokers');
    revalidatePath('/admin/brokers/requests');
    return { data: { id: app.applicant_id }, error: null };
  } catch (e: any) {
    console.error('[approveBrokerApplication]', e);
    return err('INTERNAL', 'Failed to approve application');
  }
}

export async function rejectBrokerApplication(applicationId: string, reason: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('broker_application.review');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const app = await prisma.brokerApplication.findUnique({ where: { id: applicationId } });
    if (!app) return { data: null, error: appError('NOT_FOUND', 'Application not found') };
    if (app.status !== 'pending') return { data: null, error: appError('VALIDATION_ERROR', 'Application is not pending') };

    await prisma.$transaction(async (tx) => {
      await tx.brokerApplication.update({
        where: { id: applicationId },
        data: {
          status: 'rejected',
          rejection_reason: reason,
          reviewed_by_id: actor.id,
          reviewed_at: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'verification_rejected',
          entity_type: 'broker_application',
          entity_id: applicationId,
          actor_id: actor.id,
          new_value: { status: 'rejected', applicant_id: app.applicant_id, reason: reason ?? null } as any,
          note: 'Broker application rejected',
        },
      });
    });

    revalidatePath('/admin/brokers/requests');
    return { data: true, error: null };
  } catch (e: any) {
    console.error('[rejectBrokerApplication]', e);
    return err('INTERNAL', 'Failed to reject application');
  }
}
