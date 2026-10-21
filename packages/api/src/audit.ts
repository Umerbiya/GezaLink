'use server';
import { appError } from './errors';

import { prisma, type UserRole } from '@Gezalink/database';
import { getMyProfile } from './profile';

export interface AuditLogFilters {
  action?: string;
  entity_type?: string;
  entity_id?: string;
  actor_id?: string;
  actor_role?: string;
  city_id?: string;
  date_from?: string; // ISO date
  date_to?: string; // ISO date
  cursor?: string; // id of the last row from the previous page
  pageSize?: number;
}

/** Intersect an accumulating allow-list of actor ids (null = unconstrained). */
function intersectIds(current: string[] | null, next: string[]): string[] {
  if (current === null) return next;
  const set = new Set(next);
  return current.filter((id) => set.has(id));
}

/** Resolve the profile ids that belong to a city (city admins + subcity admins + brokers). */
async function actorIdsInCity(cityId: string): Promise<string[]> {
  const [cityAdmins, subCities] = await Promise.all([
    prisma.cityAdminProfile.findMany({ where: { assigned_city_id: cityId }, select: { id: true } }),
    prisma.subCity.findMany({ where: { city_id: cityId }, select: { id: true } }),
  ]);
  const subCityIds = subCities.map((s) => s.id);
  const [subCityAdmins, brokers] = await Promise.all([
    prisma.subCityAdminProfile.findMany({ where: { assigned_sub_city_id: { in: subCityIds } }, select: { id: true } }),
    prisma.localBrokerProfile.findMany({ where: { primary_sub_city_id: { in: subCityIds } }, select: { id: true } }),
  ]);
  return [...cityAdmins.map((a) => a.id), ...subCityAdmins.map((a) => a.id), ...brokers.map((b) => b.id)];
}

/**
 * Audit Log Explorer (pr.web-portal §1.8). Cursor-paginated, filterable by action,
 * entity type/id, actor, actor role, city, and date range. Super Admin sees the
 * global log; City Admin is scoped to actors within their city (existing rule).
 */
export async function getAuditLogs(filters?: AuditLogFilters) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, nextCursor: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const pageSize = Math.min(Math.max(filters?.pageSize ?? 50, 1), 200);

    const whereClause: Record<string, unknown> = {};
    if (filters?.action && filters.action !== '__all__') whereClause.action = filters.action;
    if (filters?.entity_type && filters.entity_type !== '__all__') whereClause.entity_type = filters.entity_type;
    if (filters?.entity_id) whereClause.entity_id = filters.entity_id;

    // Date range on created_at.
    if (filters?.date_from || filters?.date_to) {
      const range: Record<string, Date> = {};
      if (filters.date_from) range.gte = new Date(filters.date_from);
      if (filters.date_to) {
        // inclusive end-of-day
        const to = new Date(filters.date_to);
        to.setHours(23, 59, 59, 999);
        range.lte = to;
      }
      whereClause.created_at = range;
    }

    // Build the actor-id allow-list from scoping + filters (all intersected).
    let allowedActorIds: string[] | null = null;

    // City Admin is always scoped to actors within their city.
    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (cityAdmin) {
        allowedActorIds = intersectIds(allowedActorIds, [actor.id, ...(await actorIdsInCity(cityAdmin.assigned_city_id))]);
      } else {
        allowedActorIds = []; // no city → see nothing
      }
    }

    // City filter — Super Admin only (City Admin is already city-scoped above).
    if (filters?.city_id && actor.role === 'super_admin') {
      allowedActorIds = intersectIds(allowedActorIds, await actorIdsInCity(filters.city_id));
    }

    if (filters?.actor_role && filters.actor_role !== '__all__') {
      const roleProfiles = await prisma.profile.findMany({
        where: { role: filters.actor_role as UserRole },
        select: { id: true },
      });
      allowedActorIds = intersectIds(allowedActorIds, roleProfiles.map((p) => p.id));
    }

    if (filters?.actor_id) {
      allowedActorIds = intersectIds(allowedActorIds, [filters.actor_id]);
    }

    if (allowedActorIds !== null) {
      whereClause.actor_id = { in: allowedActorIds };
    }

    const logs = await prisma.auditLog.findMany({
      where: whereClause,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: pageSize,
      ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    });

    const actorIds = Array.from(new Set(logs.map((l) => l.actor_id).filter(Boolean))) as string[];
    const actors = await prisma.profile.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, full_name: true, role: true },
    });
    const actorMap = Object.fromEntries(actors.map((a) => [a.id, a]));

    const serializedLogs = logs.map((log) => ({
      ...log,
      actor: log.actor_id ? actorMap[log.actor_id] : { full_name: 'System', role: 'system' },
    }));

    const nextCursor = logs.length === pageSize ? logs[logs.length - 1].id : null;

    return { data: serializedLogs, nextCursor, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return { data: null, nextCursor: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}
