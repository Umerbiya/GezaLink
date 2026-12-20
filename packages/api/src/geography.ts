'use server';
import { err, appError, getErrorCode } from './errors';
import { normalizePlaceAlternates, type PlaceAlternatesInput } from '@Gezalink/core-sdk/search';

import { prisma, type Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';
import { logger } from './logger';

// Reusable function to check super admin
/** `location.manage` (Admin). Throws, as the callers' catch blocks expect. */
async function authorizeCityAdmin() {
  const auth = await authorizeFor('location.manage');
  if (auth.error) throw new Error(auth.error.code === 'UNAUTHORIZED' ? 'Unauthorized' : 'Forbidden: Super Admin only');
  return auth.data;
}

/** `location.manage` (Admin). v2 has no per-city scope, so sub-cities are gated like cities. */
async function authorizeSubCityAdmin() {
  const auth = await authorizeFor('location.manage');
  if (auth.error) throw new Error(auth.error.code === 'UNAUTHORIZED' ? 'Unauthorized' : 'Forbidden: Admin only');
  return auth.data;
}

// Reusable audit log wrapper
async function logAudit(tx: Prisma.TransactionClient, entityType: string, entityId: string, actorId: string, oldVal: unknown, newVal: unknown, note: string) {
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

function normalizeSlug(input?: string | null): { value: string | null } | { error: string } {
  if (input === undefined || input === null || input.trim() === '') return { value: null };
  const slug = input.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return { error: 'Slug must be lowercase letters, numbers, and single hyphens (e.g. "bole").' };
  }
  return { value: slug };
}

/**
 * The smart search's other names (`name_am`, `aliases`), cleaned by `normalizePlaceAlternates`. Left out of the write when the caller
 * sent neither, so a form that does not know them cannot reset them. A change rebuilds the place's search documents (a trigger).
 */
function alternatesData(name: string, input: PlaceAlternatesInput): { data: Partial<{ name_am: string | null; aliases: string[] }> } | { error: string } {
  if (input.name_am === undefined && input.aliases === undefined) return { data: {} };
  const r = normalizePlaceAlternates(name, input);
  if ('error' in r) return r;
  return { data: { ...(input.name_am !== undefined ? { name_am: r.name_am } : {}), ...(input.aliases !== undefined ? { aliases: r.aliases } : {}) } };
}

/** A City row is already client-safe (no Decimal columns since S2.3 dropped the anti-leakage threshold). */
const serializeCity = <T,>(c: T): T => c;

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

export interface CityInput extends PlaceAlternatesInput {
  name: string;
  country?: string;
  timezone?: string;
}

export async function createCity(input: CityInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const profile = await authorizeCityAdmin();

    const name = input.name?.trim();
    if (!name) return { data: null, error: appError('VALIDATION_ERROR', 'City name is required.') };

    const alt = alternatesData(name, input);
    if ('error' in alt) return { data: null, error: appError('VALIDATION_ERROR', alt.error) };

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
          ...alt.data,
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

    const alt = alternatesData(name, input);
    if ('error' in alt) return { data: null, error: appError('VALIDATION_ERROR', alt.error) };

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
          ...alt.data,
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
            listings: true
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

export interface SubCityInput extends PlaceAlternatesInput {
  name: string;
  slug?: string | null;
  polygon?: unknown;
}

export async function createSubCity(cityId: string, input: SubCityInput) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const profile = await authorizeSubCityAdmin();

    const name = input.name?.trim();
    if (!name) return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city name is required.') };

    const slug = normalizeSlug(input.slug);
    if ('error' in slug) return { data: null, error: appError('VALIDATION_ERROR', slug.error) };
    const alt = alternatesData(name, input);
    if ('error' in alt) return { data: null, error: appError('VALIDATION_ERROR', alt.error) };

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
          polygon: input.polygon !== undefined ? (input.polygon as Prisma.InputJsonValue) : undefined,
          ...alt.data,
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
    const profile = await authorizeSubCityAdmin();

    const name = input.name?.trim();
    if (!name) return { data: null, error: appError('VALIDATION_ERROR', 'Sub-city name is required.') };

    const slug = normalizeSlug(input.slug);
    if ('error' in slug) return { data: null, error: appError('VALIDATION_ERROR', slug.error) };
    const alt = alternatesData(name, input);
    if ('error' in alt) return { data: null, error: appError('VALIDATION_ERROR', alt.error) };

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
          ...(input.polygon !== undefined ? { polygon: input.polygon as Prisma.InputJsonValue } : {}),
          ...alt.data,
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
    const profile = await authorizeSubCityAdmin();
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
    const profile = await authorizeSubCityAdmin();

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
