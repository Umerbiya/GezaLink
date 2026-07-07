'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';

// Reusable function to check super admin
async function ensureSuperAdmin() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  if (profile.role !== 'super_admin') throw new Error('Forbidden: Super Admin only');
  return profile;
}

// Reusable function to check if actor can manage subcities of a city
async function ensureCanManageCity(cityId: string) {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) throw new Error('Unauthorized');
  
  if (profile.role === 'super_admin') return profile;
  
  if (profile.role === 'city_admin') {
    const admin = await (prisma as any).cityAdminProfile.findUnique({ where: { id: profile.id } });
    if (admin && admin.assigned_city_id === cityId) {
      return profile;
    }
  }
  
  throw new Error('Forbidden: Not authorized for this city');
}

// Reusable audit log wrapper
async function logAudit(tx: any, entityType: string, entityId: string, actorId: string, oldVal: any, newVal: any, note: string) {
  await tx.auditLog.create({
    data: {
      action: 'admin_override',
      entity_type: entityType,
      entity_id: entityId,
      actor_id: actorId,
      old_value: oldVal ? JSON.parse(JSON.stringify(oldVal)) : null,
      new_value: newVal ? JSON.parse(JSON.stringify(newVal)) : null,
      note,
    }
  });
}

// ----------------------------------------------------------------------------
// CITIES
// ----------------------------------------------------------------------------

export async function listCities() {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const cities = await prisma.city.findMany({
      include: {
        _count: {
          select: { sub_cities: true }
        }
      },
      orderBy: { name: 'asc' }
    });
    return { data: cities, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function createCity(name: string) {
  try {
    const profile = await ensureSuperAdmin();

    // Check globally unique
    const existing = await prisma.city.findUnique({ where: { name } });
    if (existing) {
      return { data: null, error: appError('CONFLICT', 'City name already exists.') };
    }

    const city = await prisma.$transaction(async (tx) => {
      const newCity = await tx.city.create({ data: { name } });
      await logAudit(tx, 'city', newCity.id, profile.id, null, newCity, `Created city: ${name}`);
      return newCity;
    });

    revalidatePath('/dashboard/geography');
    return { data: city, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function updateCity(id: string, name: string) {
  try {
    const profile = await ensureSuperAdmin();

    const existingName = await prisma.city.findUnique({ where: { name } });
    if (existingName && existingName.id !== id) {
      return { data: null, error: appError('CONFLICT', 'City name already exists.') };
    }

    const city = await prisma.$transaction(async (tx) => {
      const oldCity = await tx.city.findUniqueOrThrow({ where: { id } });
      const updatedCity = await tx.city.update({
        where: { id },
        data: { name }
      });
      await logAudit(tx, 'city', id, profile.id, oldCity, updatedCity, `Updated city name to: ${name}`);
      return updatedCity;
    });

    revalidatePath('/dashboard/geography');
    return { data: city, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function deleteCity(id: string) {
  try {
    const profile = await ensureSuperAdmin();

    await prisma.$transaction(async (tx) => {
      const oldCity = await tx.city.findUniqueOrThrow({ where: { id } });
      await tx.city.delete({ where: { id } });
      await logAudit(tx, 'city', id, profile.id, oldCity, null, `Deleted city`);
    });

    revalidatePath('/dashboard/geography');
    return { data: true, error: null };
  } catch (e: any) {
    if (e.code === 'P2003') {
      return { data: null, error: appError('CONFLICT', 'Cannot delete this city because it contains active sub-cities or dependencies.') };
    }
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}

// ----------------------------------------------------------------------------
// SUB-CITIES
// ----------------------------------------------------------------------------

export async function listSubCitiesByCity(cityId: string) {
  const { data: profile, error } = await getMyProfile();
  if (error || !profile) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

  try {
    const subCities = await prisma.subCity.findMany({
      where: { city_id: cityId },
      include: {
        _count: {
          select: {
            listings: true,
            subcity_admins: true,
            local_brokers: true
          }
        }
      },
      orderBy: { name: 'asc' }
    });
    return { data: subCities, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function createSubCity(cityId: string, name: string) {
  try {
    const profile = await ensureCanManageCity(cityId);

    const existing = await prisma.subCity.findUnique({
      where: { city_id_name: { city_id: cityId, name } }
    });
    if (existing) {
      return { data: null, error: appError('CONFLICT', 'SubCity name already exists in this city.') };
    }

    const subCity = await prisma.$transaction(async (tx) => {
      const newSub = await tx.subCity.create({
        data: { city_id: cityId, name }
      });
      await logAudit(tx, 'sub_city', newSub.id, profile.id, null, newSub, `Created sub-city: ${name}`);
      return newSub;
    });

    revalidatePath(`/dashboard/geography/${cityId}`);
    return { data: subCity, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function updateSubCity(id: string, name: string) {
  try {
    const oldSub = await prisma.subCity.findUniqueOrThrow({ where: { id } });
    const profile = await ensureCanManageCity(oldSub.city_id);

    const existing = await prisma.subCity.findUnique({
      where: { city_id_name: { city_id: oldSub.city_id, name } }
    });
    if (existing && existing.id !== id) {
      return { data: null, error: appError('CONFLICT', 'SubCity name already exists in this city.') };
    }

    const subCity = await prisma.$transaction(async (tx) => {
      const updatedSub = await tx.subCity.update({
        where: { id },
        data: { name }
      });
      await logAudit(tx, 'sub_city', id, profile.id, oldSub, updatedSub, `Updated sub-city name to: ${name}`);
      return updatedSub;
    });

    revalidatePath(`/dashboard/geography/${oldSub.city_id}`);
    return { data: subCity, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function deleteSubCity(id: string) {
  try {
    const oldSub = await prisma.subCity.findUniqueOrThrow({ where: { id } });
    const profile = await ensureCanManageCity(oldSub.city_id);

    const result = await prisma.$transaction(async (tx) => {
      await tx.subCity.delete({ where: { id } });
      await logAudit(tx, 'sub_city', id, profile.id, oldSub, null, `Deleted sub-city`);
      return oldSub;
    });

    revalidatePath(`/dashboard/geography/${result.city_id}`);
    return { data: true, error: null };
  } catch (e: any) {
    if (e.code === 'P2003') {
      return { data: null, error: appError('CONFLICT', 'Cannot delete this sub-city because it has active listings or users associated with it.') };
    }
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}
