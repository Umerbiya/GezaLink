'use server';
import { err, appError, getErrorCode } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import Decimal from 'decimal.js';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';
import { logger } from './logger';

// Reusable function to check super admin
/** `geography.manage_city` (Super Admin). Throws, as the callers' catch blocks expect. */
async function authorizeCityAdmin() {
  const auth = await authorizeFor('geography.manage_city');
  if (auth.error) throw new Error(auth.error.code === 'UNAUTHORIZED' ? 'Unauthorized' : 'Forbidden: Super Admin only');
  return auth.data;
}

/** `geography.manage_subcity`: Super Admin, or a City Admin inside their own city (a `scope` cell). */
async function authorizeSubCityAdmin(cityId: string) {
  const auth = await authorizeFor('geography.manage_subcity', { cityId });
  if (auth.error) throw new Error(auth.error.code === 'UNAUTHORIZED' ? 'Unauthorized' : 'Forbidden: Not authorized for this city');
  return auth.data;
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
// Validation helpers
// ----------------------------------------------------------------------------

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Normalize an optional threshold string to a Decimal string, or null. */
function normalizeThreshold(input?: string | null): { value: string | null } | { error: string } {
  if (input === undefined || input === null || input.trim() === '') return { value: null };
  let d: Decimal;
  try {
    d = new Decimal(input.trim());
  } catch {
    return { error: 'Anti-leakage threshold must be a valid number.' };
  }
  if (d.isNegative()) return { error: 'Anti-leakage threshold cannot be negative.' };
  return { value: d.toFixed(2) };
}

function normalizeSlug(input?: string | null): { value: string | null } | { error: string } {
  if (input === undefined || input === null || input.trim() === '') return { value: null };
  const slug = input.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return { error: 'Slug must be lowercase letters, numbers, and single hyphens (e.g. "bole").' };
  }
  return { value: slug };
}

/** Serialize a City row for the client (Decimal → string). */
function serializeCity<T extends { anti_leakage_threshold_etb: Decimal | null }>(c: T) {
  return { ...c, anti_leakage_threshold_etb: c.anti_leakage_threshold_etb?.toString() ?? null };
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
    return { data: cities.map(serializeCity), error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export interface CityInput {
  name: string;
  country?: string;
  timezone?: string;
  anti_leakage_threshold_etb?: string | null;
}

export async function createCity(input: CityInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const profile = await authorizeCityAdmin();

    const name = input.name?.trim();
    if (!name) return { data: null, error: appError('VALIDATION_ERROR', 'City name is required.') };

    const threshold = normalizeThreshold(input.anti_leakage_threshold_etb);
    if ('error' in threshold) return { data: null, error: appError('VALIDATION_ERROR', threshold.error) };

    const existing = await prisma.city.findUnique({ where: { name } });
    if (existing) {
      return { data: null, error: appError('CONFLICT', 'City name already exists.') };
    }

    const city = await prisma.$transaction(async (tx) => {
      const newCity = await tx.city.create({
        data: {
          name,
          country: input.country?.trim() || undefined,
          timezone: input.timezone?.trim() || undefined,
          anti_leakage_threshold_etb: threshold.value,
        },
      });
      await logAudit(tx, 'city', newCity.id, profile.id, null, newCity, `Created city: ${name}`);
      return newCity;
    });

    revalidatePath('/admin/geography');
    return { data: serializeCity(city), error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function updateCity(id: string, input: CityInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const profile = await authorizeCityAdmin();

    const name = input.name?.trim();
    if (!name) return { data: null, error: appError('VALIDATION_ERROR', 'City name is required.') };

    const threshold = normalizeThreshold(input.anti_leakage_threshold_etb);
    if ('error' in threshold) return { data: null, error: appError('VALIDATION_ERROR', threshold.error) };

    const existingName = await prisma.city.findUnique({ where: { name } });
    if (existingName && existingName.id !== id) {
      return { data: null, error: appError('CONFLICT', 'City name already exists.') };
    }

    const city = await prisma.$transaction(async (tx) => {
      const oldCity = await tx.city.findUniqueOrThrow({ where: { id } });
      const updatedCity = await tx.city.update({
        where: { id },
        data: {
          name,
          country: input.country?.trim() || undefined,
          timezone: input.timezone?.trim() || undefined,
          anti_leakage_threshold_etb: threshold.value,
        },
      });
      await logAudit(tx, 'city', id, profile.id, oldCity, updatedCity, `Updated city: ${name}`);
      return updatedCity;
    });

    revalidatePath('/admin/geography');
    return { data: serializeCity(city), error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/**
 * Activate/deactivate a city (§1.2). INACTIVE hides the city from the public app
 * and blocks new listing publication while keeping history queryable. This is the
 * only way to "remove" a city that already has listings — hard delete is refused.
 */
export async function setCityActive(id: string, isActive: boolean) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const profile = await authorizeCityAdmin();
    const city = await prisma.$transaction(async (tx) => {
      const oldCity = await tx.city.findUniqueOrThrow({ where: { id } });
      const updated = await tx.city.update({ where: { id }, data: { is_active: isActive } });
      await logAudit(
        tx, 'city', id, profile.id, oldCity, updated,
        isActive ? 'Reactivated city' : 'Deactivated city',
      );
      return updated;
    });
    revalidatePath('/admin/geography');
    return { data: serializeCity(city), error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function deleteCity(id: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const profile = await authorizeCityAdmin();

    // A city that has ever held a listing can never be deleted — only deactivated.
    const listingCount = await prisma.listing.count({ where: { sub_city: { city_id: id } } });
    if (listingCount > 0) {
      return {
        data: null,
        error: appError('CONFLICT', 'This city has listings and cannot be deleted. Mark it inactive instead.'),
      };
    }

    await prisma.$transaction(async (tx) => {
      const oldCity = await tx.city.findUniqueOrThrow({ where: { id } });
      await tx.city.delete({ where: { id } });
      await logAudit(tx, 'city', id, profile.id, oldCity, null, `Deleted city`);
    });

    revalidatePath('/admin/geography');
    return { data: true, error: null };
  } catch (e: unknown) {
    if (getErrorCode(e) !== 'P2003') logger.error({ err: e }, '[geography.deleteCity] failed');
    if (getErrorCode(e) === 'P2003') {
      return { data: null, error: appError('CONFLICT', 'Cannot delete this city because it contains sub-cities or other dependencies. Mark it inactive instead.') };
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
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export interface SubCityInput {
  name: string;
  slug?: string | null;
  polygon?: unknown;
}

export async function createSubCity(cityId: string, input: SubCityInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const profile = await authorizeSubCityAdmin(cityId);

    const name = input.name?.trim();
    if (!name) return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city name is required.') };

    const slug = normalizeSlug(input.slug);
    if ('error' in slug) return { data: null, error: appError('VALIDATION_ERROR', slug.error) };

    const existing = await prisma.subCity.findUnique({
      where: { city_id_name: { city_id: cityId, name } }
    });
    if (existing) {
      return { data: null, error: appError('CONFLICT', 'SubCity name already exists in this city.') };
    }

    const subCity = await prisma.$transaction(async (tx) => {
      const newSub = await tx.subCity.create({
        data: {
          city_id: cityId,
          name,
          slug: slug.value,
          polygon: input.polygon !== undefined ? (input.polygon as any) : undefined,
        },
      });
      await logAudit(tx, 'sub_city', newSub.id, profile.id, null, newSub, `Created sub-city: ${name}`);
      return newSub;
    });

    revalidatePath(`/admin/geography/${cityId}`);
    return { data: subCity, error: null };
  } catch (e: unknown) {
    if (getErrorCode(e) === 'P2002') {
      return { data: null, error: appError('CONFLICT', 'That slug is already used in this city.') };
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function updateSubCity(id: string, input: SubCityInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const oldSub = await prisma.subCity.findUniqueOrThrow({ where: { id } });
    const profile = await authorizeSubCityAdmin(oldSub.city_id);

    const name = input.name?.trim();
    if (!name) return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city name is required.') };

    const slug = normalizeSlug(input.slug);
    if ('error' in slug) return { data: null, error: appError('VALIDATION_ERROR', slug.error) };

    const existing = await prisma.subCity.findUnique({
      where: { city_id_name: { city_id: oldSub.city_id, name } }
    });
    if (existing && existing.id !== id) {
      return { data: null, error: appError('CONFLICT', 'SubCity name already exists in this city.') };
    }

    const subCity = await prisma.$transaction(async (tx) => {
      const updatedSub = await tx.subCity.update({
        where: { id },
        data: {
          name,
          slug: slug.value,
          ...(input.polygon !== undefined ? { polygon: input.polygon as any } : {}),
        },
      });
      await logAudit(tx, 'sub_city', id, profile.id, oldSub, updatedSub, `Updated sub-city: ${name}`);
      return updatedSub;
    });

    revalidatePath(`/admin/geography/${oldSub.city_id}`);
    return { data: subCity, error: null };
  } catch (e: unknown) {
    if (getErrorCode(e) === 'P2002') {
      return { data: null, error: appError('CONFLICT', 'That slug is already used in this city.') };
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/** Activate/deactivate a sub-city (§1.2). INACTIVE hides it from the public app. */
export async function setSubCityActive(id: string, isActive: boolean) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const oldSub = await prisma.subCity.findUniqueOrThrow({ where: { id } });
    const profile = await authorizeSubCityAdmin(oldSub.city_id);
    const subCity = await prisma.$transaction(async (tx) => {
      const updated = await tx.subCity.update({ where: { id }, data: { is_active: isActive } });
      await logAudit(
        tx, 'sub_city', id, profile.id, oldSub, updated,
        isActive ? 'Reactivated sub-city' : 'Deactivated sub-city',
      );
      return updated;
    });
    revalidatePath(`/admin/geography/${oldSub.city_id}`);
    return { data: subCity, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function deleteSubCity(id: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const oldSub = await prisma.subCity.findUniqueOrThrow({ where: { id } });
    const profile = await authorizeSubCityAdmin(oldSub.city_id);

    // Sub-cities referenced by listings can never be deleted — only deactivated,
    // so historical rows keep their reference (§1.2).
    const listingCount = await prisma.listing.count({ where: { sub_city_id: id } });
    if (listingCount > 0) {
      return {
        data: null,
        error: appError('CONFLICT', 'This sub-city has listings and cannot be deleted. Mark it inactive instead.'),
      };
    }

    const result = await prisma.$transaction(async (tx) => {
      await tx.subCity.delete({ where: { id } });
      await logAudit(tx, 'sub_city', id, profile.id, oldSub, null, `Deleted sub-city`);
      return oldSub;
    });

    revalidatePath(`/admin/geography/${result.city_id}`);
    return { data: true, error: null };
  } catch (e: unknown) {
    if (getErrorCode(e) !== 'P2003') logger.error({ err: e }, '[geography.deleteSubCity] failed');
    if (getErrorCode(e) === 'P2003') {
      return { data: null, error: appError('CONFLICT', 'Cannot delete this sub-city because it has associated users. Mark it inactive instead.') };
    }
    return { data: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}
