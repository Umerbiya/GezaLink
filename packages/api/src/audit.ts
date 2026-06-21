'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';

export async function getAuditLogs(filters?: { action?: string; entity_type?: string; actor_id?: string; limit?: number }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    let whereClause: any = {};
    if (filters?.action && filters.action !== '__all__') whereClause.action = filters.action;
    if (filters?.entity_type && filters.entity_type !== '__all__') whereClause.entity_type = filters.entity_type;
    if (filters?.actor_id) whereClause.actor_id = filters.actor_id;

    // Technically City Admin should only see audit logs relevant to their city.
    // For simplicity, if City Admin, we filter actor_id by profiles under their jurisdiction, 
    // or we fetch global if the schema doesn't tightly couple generic logs to geography.
    // A robust way is to join the actual entity, but audit logs are polymorphic.
    // For Phase 20, City Admins can see logs where they are the actor or the actor is in their city.
    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (cityAdmin) {
        const subcities = await prisma.subCity.findMany({ where: { city_id: cityAdmin.assigned_city_id } });
        const subcityIds = subcities.map(sc => sc.id);
        
        const subcityAdmins = await prisma.subCityAdminProfile.findMany({
          where: { assigned_sub_city_id: { in: subcityIds } }
        });
        const subcityAdminIds = subcityAdmins.map(sa => sa.id);
        
        whereClause.actor_id = { in: [actor.id, ...subcityAdminIds] };
      }
    }

    const logs = await prisma.auditLog.findMany({
      where: whereClause,
      orderBy: { created_at: 'desc' },
      take: filters?.limit || 100
    });

    const actorIds = Array.from(new Set(logs.map(l => l.actor_id).filter(Boolean))) as string[];
    const actors = await prisma.profile.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, full_name: true, role: true }
    });
    const actorMap = Object.fromEntries(actors.map(a => [a.id, a]));

    const serializedLogs = logs.map(log => ({
      ...log,
      actor: log.actor_id ? actorMap[log.actor_id] : { full_name: 'System', role: 'system' }
    }));

    return { data: serializedLogs, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
