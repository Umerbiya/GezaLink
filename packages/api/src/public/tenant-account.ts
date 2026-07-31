'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { resolveMediaUrl } from '../media-url';
import { revalidatePath } from 'next/cache';

export type Result<T = void> = { data?: T; error?: string };

async function assertTenantSession() {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { user: null, error: 'UNAUTHENTICATED' as const };

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });
  if (!profile || profile.role !== 'tenant') {
    return { user: null, error: 'UNAUTHORIZED' as const };
  }

  return { user, profile, error: null };
}

export async function getTenantProfile(): Promise<Result<any>> {
  const { profile, error } = await assertTenantSession();
  if (error || !profile) return { error };
  return { data: profile };
}

export async function updateTenantProfile(id: string, fullName: string): Promise<Result> {
  const { user, profile, error } = await assertTenantSession();
  if (error || !user) return { error };
  if (user.id !== id) return { error: 'UNAUTHORIZED' };

  try {
    await prisma.profile.update({
      where: { id },
      data: { full_name: fullName.trim() }
    });

    revalidatePath('/account/settings');
    revalidatePath('/account');
    return { data: undefined };
  } catch (err) {
    console.error('updateTenantProfile error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function getTenantLeads(tenantId: string): Promise<Result<any[]>> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };
  if (user.id !== tenantId) return { error: 'UNAUTHORIZED' };

  try {
    const leads = await prisma.lead.findMany({
      where: { authenticated_prospect_id: tenantId },
      include: {
        listing: {
          select: {
            title: true,
            price: true,
            property_type: true,
            sub_city_id: true,
            media: {
              where: { media_type: 'image' }, // cover thumbnail — never a video row
              select: { watermarked_url: true },
              orderBy: { created_at: 'asc' },
              take: 1
            }
          }
        },
        assigned_subcity_admin: {
          select: { subcity_phone_number: true, profile: { select: { phone_number: true } } }
        }
      },
      orderBy: { created_at: 'desc' }
    });

    // Resolve bare object keys to display URLs at the API boundary.
    const resolved = leads.map((lead) => ({
      ...lead,
      listing: {
        ...lead.listing,
        media: lead.listing.media.map((m) => ({
          ...m,
          watermarked_url: resolveMediaUrl(m.watermarked_url),
        })),
      },
    }));

    return { data: resolved };
  } catch (err) {
    console.error('getTenantLeads error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}

export async function requestAccountDeletion(tenantId: string): Promise<Result> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };
  if (user.id !== tenantId) return { error: 'UNAUTHORIZED' };

  try {
    // Soft delete: scramble PII since fields are non-nullable
    await prisma.profile.update({
      where: { id: tenantId },
      data: {
        deleted_at: new Date(),
        full_name: 'Deleted User',
        phone_number: `deleted_${tenantId}_${Date.now()}`
      }
    });

    // We don't delete auth user here directly; we could call Supabase Admin API 
    // but the requirement asks for "soft-delete (deleted_at = now(), PII anonymised)"
    // We will assume auth.users isn't fully managed here, or we'd need service_role key.

    return { data: undefined };
  } catch (err) {
    console.error('requestAccountDeletion error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
