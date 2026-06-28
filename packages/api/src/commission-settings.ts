'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import Decimal from 'decimal.js';

export async function getCommissionSettings() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || actor.role !== 'super_admin') return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const settings = await prisma.commissionSetting.findMany({
      orderBy: { listing_source: 'asc' }
    });

    const serialized = settings.map(s => ({
      ...s,
      broker_share_percentage: s.broker_share_percentage.toString(),
      subcity_admin_share_percentage: s.subcity_admin_share_percentage.toString(),
      city_admin_share_percentage: s.city_admin_share_percentage.toString(),
      company_share_percentage: s.company_share_percentage.toString(),
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function updateCommissionSetting(listingSource: any, newSetting: {
  broker_share_percentage: string;
  subcity_admin_share_percentage: string;
  city_admin_share_percentage: string;
  company_share_percentage: string;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || actor.role !== 'super_admin') return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const brokerShare = new Decimal(newSetting.broker_share_percentage);
    const subcityShare = new Decimal(newSetting.subcity_admin_share_percentage);
    const cityShare = new Decimal(newSetting.city_admin_share_percentage);
    const companyShare = new Decimal(newSetting.company_share_percentage);

    const totalShare = brokerShare.plus(subcityShare).plus(cityShare).plus(companyShare);

    if (!totalShare.equals(100)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Commission splits must sum up to exactly 100.00') };
    }

    await prisma.$transaction(async (tx) => {
      const existing = await tx.commissionSetting.findUnique({
        where: { listing_source: listingSource }
      });

      const updated = await tx.commissionSetting.upsert({
        where: { listing_source: listingSource },
        update: {
          broker_share_percentage: newSetting.broker_share_percentage,
          subcity_admin_share_percentage: newSetting.subcity_admin_share_percentage,
          city_admin_share_percentage: newSetting.city_admin_share_percentage,
          company_share_percentage: newSetting.company_share_percentage,
          updated_by_id: actor.id,
          updated_at: new Date(),
        },
        create: {
          listing_source: listingSource,
          broker_share_percentage: newSetting.broker_share_percentage,
          subcity_admin_share_percentage: newSetting.subcity_admin_share_percentage,
          city_admin_share_percentage: newSetting.city_admin_share_percentage,
          company_share_percentage: newSetting.company_share_percentage,
          updated_by_id: actor.id,
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'commission_setting',
          entity_id: updated.id,
          actor_id: actor.id,
          old_value: existing ? {
            broker_share_percentage: existing.broker_share_percentage.toString(),
            subcity_admin_share_percentage: existing.subcity_admin_share_percentage.toString(),
            city_admin_share_percentage: existing.city_admin_share_percentage.toString(),
            company_share_percentage: existing.company_share_percentage.toString(),
          } as any : null,
          new_value: {
            broker_share_percentage: updated.broker_share_percentage.toString(),
            subcity_admin_share_percentage: updated.subcity_admin_share_percentage.toString(),
            city_admin_share_percentage: updated.city_admin_share_percentage.toString(),
            company_share_percentage: updated.company_share_percentage.toString(),
          } as any,
          note: `Updated commission split for ${listingSource}`
        }
      });
    });

    revalidatePath('/dashboard/commission');
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getCommissionAuditLogs(listingSource: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || actor.role !== 'super_admin') return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    // We identify logs by entity_type = 'commission_setting'. We can filter them by JSON note/new_value if we want
    // But since the entity_id is the setting ID, let's just find the setting first
    const setting = await prisma.commissionSetting.findUnique({
      where: { listing_source: listingSource as any }
    });

    if (!setting) return { data: [], error: null };

    const logs = await prisma.auditLog.findMany({
      where: {
        entity_type: 'commission_setting',
        entity_id: setting.id,
      },
      orderBy: { created_at: 'desc' },
      take: 10,
    });

    const actorIds = Array.from(new Set(logs.map(l => l.actor_id).filter(Boolean))) as string[];
    const actors = await prisma.profile.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, full_name: true }
    });

    const actorMap = Object.fromEntries(actors.map(a => [a.id, a]));

    const serialized = logs.map(log => ({
      ...log,
      actor: log.actor_id ? actorMap[log.actor_id] : { full_name: 'System' }
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function logFailedCommissionAttempt(listingSource: any, attemptValues: any) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || actor.role !== 'super_admin') return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    // Record the failure to the audit log as an admin_override attempt that failed validation
    await prisma.auditLog.create({
      data: {
        action: 'admin_override',
        entity_type: 'commission_setting',
        entity_id: `failed_attempt_${listingSource}`,
        actor_id: actor.id,
        new_value: attemptValues as any,
        note: `Validation failed for commission split on ${listingSource}. Attempted values did not sum to 100.`
      }
    });

    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
